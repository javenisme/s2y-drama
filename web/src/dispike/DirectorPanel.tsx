import { useEffect, useState } from 'react';
import { VOICE_DRAFT_EVENT } from '../components/voice/voiceDraft';
import { Button } from 'open-design-ui/button';
import { useAppStore } from '../store/useAppStore';

export function DispikeDirectorPanel() {
  const projectId = useAppStore(s => s.activeProjectId); const canvasId = useAppStore(s => s.activeCanvasId);
  const openCanvas = useAppStore(s => s.openCanvas);
  const [prompt, setPrompt] = useState(''); const [busy, setBusy] = useState(false); const [result, setResult] = useState('');
  useEffect(() => {
    const receive = (event: Event) => {
      const draft = (event as CustomEvent).detail;
      if (draft?.projectId === projectId && draft?.canvasId === canvasId && typeof draft.text === 'string') setPrompt(draft.text.slice(0, 4000));
    };
    window.addEventListener(VOICE_DRAFT_EVENT, receive);
    return () => window.removeEventListener(VOICE_DRAFT_EVENT, receive);
  }, [projectId, canvasId]);
  async function direct() {
    if (!projectId || !canvasId || !prompt.trim()) return;
    setBusy(true); setResult('');
    try {
      const response = await fetch('/api/dispike/director', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ projectId, canvasId, prompt, modelId: useAppStore.getState().lastAgentSelection?.modelId }) });
      const body = await response.json(); if (!response.ok) throw new Error(body.error ?? '创作请求未完成，请先检查账单再重试。');
      setResult(`${body.note}\n\n${body.script}`);
      if (body.saved) await openCanvas(projectId, canvasId);
    } catch (error) { setResult(error instanceof Error ? error.message : '请求未完成'); }
    finally { setBusy(false); }
  }
  return <aside className="drama-director" aria-label="Dispike 导演"><h2>Dispike 导演</h2><p>描述故事，生成剧本和可编辑分镜草稿。媒体由你确认后逐步生成。</p><label htmlFor="drama-director-prompt">创作要求</label><textarea id="drama-director-prompt" maxLength={4000} value={prompt} onChange={e => setPrompt(e.target.value)} placeholder="例如：一位邮差在圣诞夜送出最后一封信，暖色 3D 动画，三个镜头。" /><Button disabled={busy || !prompt.trim()} onClick={() => { void direct(); }}>{busy ? '正在编排…' : '生成分镜草稿 · 消耗 Credits'}</Button><p className="drama-muted">本次只调用文本模型。草稿保存后不会自动生成图片、视频或音频。</p>{result && <pre role="status">{result}</pre>}</aside>;
}
