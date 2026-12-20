import { parseVoicePlan, type VoicePlan } from '../../../../shared/voice-plan.ts';
import { useEffect, useRef, useState } from 'react';
import { Button } from 'open-design-ui/button';
import { useAppStore } from '../../store/useAppStore';
import { speechConstructor, startBrowserSpeech } from './browserSpeech';
import { VoiceDock, useDockPosition } from './VoiceDock';
import { VOICE_DRAFT_EVENT } from './voiceDraft';
import './voice-companion.css';
import './hosted-voice.css';

export function HostedVoiceCompanion() {
  const projectId = useAppStore(s => s.activeProjectId);
  const canvasId = useAppStore(s => s.activeCanvasId);
  const route = useAppStore(s => s.route);
  const position = useDockPosition();
  const [readAloud, setReadAloud] = useState(false);
  const [mode, setMode] = useState<'drive' | 'guide' | 'dry-run'>('dry-run');
  const [busy, setBusy] = useState(false);
  const [plan, setPlan] = useState<VoicePlan | null>(null);
  const plannedSnapshot = useRef('');
  const generation = useRef(0);
  const fingerprint = () => JSON.stringify(useAppStore.getState().getActiveCanvas());
  const [compact, setCompact] = useState(true);
  const [text, setText] = useState('');
  const [listening, setListening] = useState(false);
  const [message, setMessage] = useState('');
  const [lang, setLang] = useState('zh-CN');
  const speech = useRef<ReturnType<typeof startBrowserSpeech> | null>(null);
  const scope = `${projectId}/${canvasId}/${route}`;
  useEffect(() => {
    generation.current++; setPlan(null); setBusy(false); setText(''); setMessage(''); setListening(false);
    return () => { speech.current?.cancel(); speech.current = null; window.speechSynthesis?.cancel(); };
  }, [scope]);
  useEffect(() => {
    const stop = () => { generation.current++; setBusy(false); setPlan(null); window.speechSynthesis?.cancel(); speech.current?.cancel(); speech.current = null; setListening(false); };
    const visibility = () => { if (document.hidden) stop(); };
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pagehide', stop);
    return () => { stop(); document.removeEventListener('visibilitychange', visibility); window.removeEventListener('pagehide', stop); };
  }, []);
  function apply(next: VoicePlan, snapshot: string) {
    const state = useAppStore.getState();
    if (state.activeProjectId !== projectId || state.activeCanvasId !== canvasId || fingerprint() !== snapshot) { setPlan(null); setMessage('画布已变化，计划已作废，未应用操作。'); return; }
    const canvas = state.getActiveCanvas();
    const checked = parseVoicePlan(next, new Set(canvas?.nodes.map(n => n.id)));
    if (!checked.actions.length) { setPlan(null); setMessage(`${checked.summary}（未修改画布）`); return; }
    for (const action of checked.actions) {
      if (action.type === 'addNode') state.addNode(action.nodeType, { data: { label: action.label, prompt: action.prompt } });
      else state.updateNode(action.nodeId, { prompt: action.prompt });
    }
    setPlan(null); setMessage('画布编辑已应用；没有生成媒体。可用画布撤销恢复。');
  }
  async function understand() {
    speech.current?.cancel(); speech.current = null; setListening(false); setPlan(null); setBusy(true); setMessage('正在理解指令…');
    const turn = ++generation.current;
    const selectedMode = mode;
    try {
      await useAppStore.getState().saveActiveCanvas(true);
      if (turn !== generation.current) return;
      if (useAppStore.getState().activeProjectId !== projectId || useAppStore.getState().activeCanvasId !== canvasId) return;
      const snapshot = fingerprint();
      const canvas = useAppStore.getState().getActiveCanvas();
      if (!canvas?.revision) throw new Error('请等待画布保存完成后重试。');
      const response = await fetch('/api/dispike/voice/plan', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ projectId, canvasId, revision: canvas.revision, prompt: text, modelId: useAppStore.getState().lastAgentSelection?.modelId }) });
      const body = await response.json();
      if (turn !== generation.current) return;
      if (!response.ok) throw new Error(body.error ?? '请求未完成，请查看账单后再决定是否重试。');
      if (fingerprint() !== snapshot) throw new Error('理解期间画布已变化，未应用操作；本次文本调用可能已计费。');
      const next = parseVoicePlan(body.plan, new Set(canvas.nodes.map(n => n.id)));
      setMessage(next.summary);
      if (readAloud && window.speechSynthesis) { window.speechSynthesis.cancel(); const utterance = new SpeechSynthesisUtterance(next.summary); utterance.lang = lang; window.speechSynthesis.speak(utterance); }
      if (selectedMode === 'drive') apply(next, snapshot);
      else if (selectedMode === 'dry-run') { plannedSnapshot.current = snapshot; setPlan(next); }
    } catch (error) { if (turn === generation.current) setMessage(error instanceof Error ? error.message : '理解指令失败'); }
    finally { if (turn === generation.current) setBusy(false); }
  }
  function collapse() { if (busy) setMessage('已停止应用操作；已提交的文本调用可能已计费，请查看账单后再决定是否重试。'); window.speechSynthesis?.cancel(); generation.current++; setPlan(null); setBusy(false); speech.current?.cancel(); speech.current = null; setListening(false); setCompact(true); }
  function listen() {
    window.speechSynthesis?.cancel(); setPlan(null);
    speech.current?.cancel();
    const Constructor = speechConstructor(window);
    if (!Constructor) { setMessage('当前浏览器不支持语音识别，请直接输入文字。'); return; }
    setMessage(''); setListening(true);
    speech.current = startBrowserSpeech(Constructor, lang, setText, error => { setListening(false); if (error) setMessage(error); });
  }
  function transfer() {
    speech.current?.cancel(); speech.current = null; setListening(false);
    const state = useAppStore.getState();
    if (state.activeProjectId !== projectId || state.activeCanvasId !== canvasId || state.route !== 'workspace') return;
    window.dispatchEvent(new CustomEvent(VOICE_DRAFT_EVENT, { detail: { projectId, canvasId, text: text.trim() } }));
    setMessage('已填入导演创作要求。检查文字后，点击“生成分镜草稿”执行。');
  }
  if (route !== 'workspace' || !projectId || !canvasId) return null;
  return <VoiceDock position={position} compact={compact} orbClass={listening ? 'is-listening' : ''} onExpand={() => setCompact(false)}>
    {({ handlePillPointerDown }) => <section className="drama-voice-panel" aria-label="Dispike 语音助手">
      <div onPointerDown={handlePillPointerDown}><strong>Dispike 语音助手</strong></div>
      <p>说出创建节点或修改提示词的要求。Drive 直接编辑，Guide 只提供指导，Dry-run 先预览。</p>
      <label>操作模式 <select value={mode} disabled={busy} onChange={event => { setMode(event.target.value as typeof mode); setPlan(null); }}><option value="drive">Drive · 直接编辑</option><option value="guide">Guide · 仅指导</option><option value="dry-run">Dry-run · 预览后编辑</option></select></label>
      <label><input type="checkbox" checked={readAloud} onChange={event => { setReadAloud(event.target.checked); if (!event.target.checked) window.speechSynthesis?.cancel(); }} /> 朗读回复</label>
      <label>识别语言 <select value={lang} disabled={listening} onChange={event => setLang(event.target.value)}><option value="zh-CN">中文</option><option value="en-US">English</option></select></label>
      <div className="drama-voice-actions"><Button disabled={busy} onClick={listening ? () => speech.current?.stop() : listen}>{listening ? '停止听写' : '开始说话'}</Button><Button variant="ghost" onClick={collapse}>收起</Button></div>
      <label htmlFor="drama-voice-transcript">创作要求</label>
      <textarea id="drama-voice-transcript" value={text} maxLength={4000} disabled={listening || busy} onChange={event => { setText(event.target.value); setPlan(null); }} />
      <Button disabled={busy || listening || !text.trim()} onClick={() => { void understand(); }}>{busy ? '正在理解…' : '理解画布指令 · 消耗 Credits'}</Button>
      {plan && <><pre>{JSON.stringify(plan, null, 2)}</pre><Button onClick={() => apply(plan, plannedSnapshot.current)}>应用以上画布编辑</Button></>}
      <Button disabled={busy || listening || !text.trim()} onClick={transfer}>填入导演 · 不执行生成</Button>
      <p role="status">{listening ? '正在听写…' : message}</p>
      <small>语音由浏览器识别，可能使用浏览器提供商的在线服务。听写不扣 Credits；理解指令调用文本模型计费，不会自动生成图片、视频或音频。</small>
    </section>}
  </VoiceDock>;
}
