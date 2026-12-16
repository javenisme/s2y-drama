import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { App } from '../App';
import { Button } from 'open-design-ui/button';
import { useAppStore } from '../store/useAppStore';
import './hosted.css';

const ACCOUNT = 'https://dispike.com';
import { HOSTED } from './environment';
type Account = { userId: string; email?: string; credits: number | null };
const AccountContext = createContext<{ account: Account | null; refresh: () => Promise<void> }>({ account: null, refresh: async () => {} });
const directFetch = window.fetch.bind(window);

/** Every paid cloud operation requires an explicit, one-use confirmation bound to its saved canvas revision. */
export function installChargeConfirmation() {
  if (!HOSTED) return;
  window.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), location.origin);
    if (url.origin === location.origin && init?.method?.toUpperCase() === 'POST' && (url.pathname === '/api/dispike/director' || /\/(?:run|extract-entities)$/.test(url.pathname) || /\/prompt\/(?:optimize|translate)$/.test(url.pathname))) {
      const body = typeof init.body === 'string' ? JSON.parse(init.body) : null;
      const response = await directFetch('/api/dispike/quote', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: url.pathname, body }) });
      if (!response.ok) return response;
      const quote = await response.json();
      const reservation = quote.media_reservation_credits == null ? '' : `\n图片/视频预扣参考：${quote.media_reservation_credits} Credits\n`;
      if (!window.confirm(`确认执行 ${quote.count} 项模型任务？\n${reservation}\n${quote.note}\n\n价格：${quote.pricing_url}\n账单：${quote.billing_url}`)) return new Response(JSON.stringify({ error: '已取消，未提交生成。' }), { status: 409, headers: { 'Content-Type': 'application/json' } });
      const headers = new Headers(init.headers); headers.set('x-dispike-confirmation', quote.token);
      return directFetch(input, { ...init, headers });
    }
    return directFetch(input, init);
  };
}

export function HostedApp() {
  const [account, setAccount] = useState<Account | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const refresh = useCallback(async () => {
    try {
      const response = await directFetch(`${ACCOUNT}/api/me/litellm-key`, { credentials: 'include', cache: 'no-store', signal: AbortSignal.timeout(12_000) });
      if (!response.ok) throw new Error(response.status === 401 ? '请先登录 Dispike，再返回此页。' : '暂时无法连接 Dispike 账户，请稍后重试。');
      const key = await response.json(); const credential = key.studio_token ?? key.key;
      if (typeof credential !== 'string') throw new Error('当前账户不可用，请检查 Dispike 账户状态。');
      const session = await directFetch('/api/dispike/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ credential }) });
      if (!session.ok) throw new Error('账户连接失败，请重新登录 Dispike。');
      const verified = await session.json();
      const balance = await directFetch(`${ACCOUNT}/api/wallet/credits`, { credentials: 'include', cache: 'no-store', signal: AbortSignal.timeout(8000) }).then(r => r.ok ? r.json() : null).catch(() => null);
      const profile = await directFetch(`${ACCOUNT}/api/auth/me`, { credentials: 'include', cache: 'no-store', signal: AbortSignal.timeout(8000) }).then(r => r.ok ? r.json() : null).catch(() => null);
      setAccount(current => { if (current && current.userId !== verified.userId) { location.reload(); return null; } return { userId: verified.userId, email: profile?.user?.email, credits: typeof balance?.credits === 'number' ? balance.credits : null }; });
      setError('');
    } catch (e) { setAccount(null); setError(e instanceof Error ? e.message : '账户连接失败'); }
    finally { setBusy(false); }
  }, []);
  useEffect(() => {
    if (!HOSTED) return;
    let last = Date.now();
    const onFocus = () => { if (Date.now() - last > 30_000) { last = Date.now(); void refresh(); } };
    void refresh();
    const timer = window.setInterval(() => { last = Date.now(); void refresh(); }, 5 * 60_000);
    window.addEventListener('focus', onFocus);
    return () => { clearInterval(timer); window.removeEventListener('focus', onFocus); };
  }, [refresh]);
  if (!HOSTED) return <App />;
  if (!account) return <main className="drama-welcome">
    <a className="drama-brand" href="https://dispike.com"><img src="/favicon.svg" alt="" width="40" height="40" />Dispike Drama</a>
    <h1>让故事成为作品</h1><p>从剧本、分镜到画面、声音与成片，使用你的 Dispike 账户开始创作。</p>
    <div className="drama-welcome-actions"><a className="drama-link-button" href="https://dispike.com/login" target="_blank" rel="noopener noreferrer">登录 / 注册 Dispike</a><Button disabled={busy} onClick={() => { setBusy(true); void refresh(); }}>{busy ? '正在连接账户…' : '我已登录，进入工作台'}</Button></div>
    {error && <p role="status">{error}</p>}
    <p className="drama-muted">与 Dispike 共用账户和 Credits。创建项目免费，模型生成按用量计费。</p>
    <nav><a href="https://dispike.com/pricing">价格</a><a href="https://dispike.com/docs">帮助</a><a href="https://dispike.com/privacy">隐私政策</a></nav>
  </main>;
  return <AccountContext value={{ account, refresh }}><App /></AccountContext>;
}

export function DispikeAccountMenu() {
  const { account, refresh } = useContext(AccountContext);
  return <div className="drama-account"><a href="https://dispike.com/dashboard/billing" target="_blank" rel="noopener noreferrer">{account?.credits === null || !account ? '查看 Credits' : `${account.credits.toLocaleString()} Credits`}</a><Button variant="ghost" size="sm" type="button" onClick={() => { void refresh(); }} aria-label="刷新余额">刷新</Button><span title={account?.email}>{account?.email ?? 'Dispike 账户'}</span><Button variant="ghost" size="sm" type="button" onClick={() => { void directFetch('/api/dispike/session', { method: 'DELETE' }).then(() => location.reload()); }}>退出 Drama</Button></div>;
}

export function DispikeHome() {
  const create = useAppStore(s => s.createProject);
  const [name, setName] = useState(''); const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  async function start(kind: 'short-drama' | 'comic-drama' | 'video') {
    setBusy(true); setError('');
    try { const project = await create({ name: name.trim() || (kind === 'short-drama' ? '我的短剧' : kind === 'comic-drama' ? '我的漫剧' : '我的影片'), kind, aspectRatio: '9:16' }); if (project) location.assign(`/projects/${encodeURIComponent(project.id)}/canvas/${encodeURIComponent(project.activeCanvasId)}`); }
    catch { setError('创建失败，请稍后重试。'); } finally { setBusy(false); }
  }
  return <section className="drama-home"><div className="drama-home-intro"><p>Dispike Drama</p><h1>你的故事，下一幕。</h1><p>在无限画布上编排剧本、角色、分镜、视频和声音。</p></div>
    <label className="drama-name">项目名称<input value={name} onChange={e => setName(e.target.value)} maxLength={120} placeholder="为你的新故事命名" /></label>
    <div className="drama-start-grid">{([{ kind: 'short-drama', name: '短剧', description: '建立角色与场景，逐镜头制作竖屏故事。' }, { kind: 'comic-drama', name: '漫剧', description: '从分镜画面开始，用声音和动态串联叙事。' }, { kind: 'video', name: '影片与广告', description: '编排创意、产品画面、旁白与成片。' }] as const).map(item => <Button key={item.kind} disabled={busy} onClick={() => { void start(item.kind); }}><h2>{item.name}</h2><p>{item.description}</p><span>创建空白项目 →</span></Button>)}</div>
    {error && <p role="alert">{error}</p>}<p className="drama-muted">项目保存免费。点击生成前确认本次执行，费用从现有 Dispike Credits 结算。</p>
    <div className="drama-home-links"><a href="/projects">我的项目</a><a href="/assets">素材库</a><a href="/pricing">价格与账单</a><a href="https://dispike.com/mcp">连接你的 Agent</a></div>
  </section>;
}

export function DispikeBillingPage() {
  const { account } = useContext(AccountContext);
  return <section className="drama-home"><h1>一个账户，一份 Credits 余额。</h1><p>Dispike Drama 与 Studio 共用现有套餐和 Credits，未另设订阅或改变模型价格。</p><h2>{account?.credits == null ? '余额暂不可得' : `${account.credits.toLocaleString()} Credits`}</h2><p>图片与视频提交前由网关校验报价并预扣额度，完成后按结果结算、释放差额。文本与音频按实际用量计费。</p><p>模型展示价格、预扣和实际结算可能不同，最终以账户账单为准。未取得报价时不会提交图片或视频生成。</p><div className="drama-home-links"><a href="https://dispike.com/pricing" target="_blank" rel="noopener noreferrer">当前模型价格与套餐</a><a href="https://dispike.com/dashboard/billing" target="_blank" rel="noopener noreferrer">充值与用量明细</a></div></section>;
}

export function CloudUnavailable({ children }: { children?: ReactNode }) { return <section className="drama-home"><h1>云端工作台</h1><p>{children ?? '此功能属于桌面本地环境，云端未开放。本地目录、命令行和设备凭证不会暴露给其他账户。'}</p><a href="/projects">返回我的项目</a></section>; }

export function DispikeCloudDialog({ kind }: { kind: string }) {
  const close = useAppStore(s => s.closeModal); const theme = useAppStore(s => s.theme); const setTheme = useAppStore(s => s.setTheme);
  const billing = kind === 'pricing';
  return <div className="otv-modal-backdrop" onClick={close}><section className="otv-modal" role="dialog" aria-modal="true" aria-labelledby="drama-cloud-dialog-title" onClick={event => event.stopPropagation()}><div className="otv-modal-head"><h2 id="drama-cloud-dialog-title">{billing ? 'Dispike Credits' : 'Dispike Drama'}</h2><Button variant="ghost" size="sm" onClick={close}>关闭</Button></div><div className="otv-modal-body"><p>账户、套餐、充值和账单统一在 Dispike 管理。此工作台使用你现有的 Credits，未另设订阅。</p><p>在右侧导演面板输入故事，先生成分镜草稿；也可以双击画布添加图像、视频与音频节点，确认费用后执行。</p>{['sculta-3d','director-3d','link-folder','provider-setup'].includes(kind) && <p>3D 预演、本地目录、命令行 Agent 和自定义供应商尚未在云端开放。</p>}<div className="drama-home-links"><a href="https://dispike.com/dashboard/billing" target="_blank" rel="noopener noreferrer">充值与账单</a><a href="https://dispike.com/pricing" target="_blank" rel="noopener noreferrer">当前价格与套餐</a><a href="https://dispike.com/docs" target="_blank" rel="noopener noreferrer">使用文档</a></div><Button variant="ghost" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>切换明暗主题</Button></div></section></div>;
}
