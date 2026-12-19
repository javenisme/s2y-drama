import { useEffect, useRef, useState } from 'react';
import { Button } from 'open-design-ui/button';
import { apiFetch } from '@/api/transport';

/** Publishing is an explicit action; opening this dialog only reads current state. */
export function HostedStoryShare({ projectId, storyId, zh, onClose }: { projectId: string; storyId: string; zh: boolean; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const endpoint = `/projects/${encodeURIComponent(projectId)}/interactive/${encodeURIComponent(storyId)}/share`;
  async function update(method = 'GET') {
    setBusy(true); setError('');
    try {
      const response = await apiFetch(endpoint, { method });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
      setUrl(data.url);
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
    finally { setBusy(false); }
  }
  useEffect(() => { dialog.current?.showModal(); void update(); }, [endpoint]);
  return <dialog ref={dialog} className="otv-ig-export-dialog" data-testid="interactive-hosted-share" onCancel={onClose}>
    <h2>{zh ? '分享互动影片' : 'Share interactive film'}</h2>
    <p>{zh ? '发布播放快照后，持有链接的任何人都能观看。快照不含创作提示词、账号信息或编辑记录。重新发布会更换链接，旧链接失效。' : 'Anyone with the published link can play this snapshot. Creator prompts, account details and editor history are excluded. Publishing again replaces and revokes the old link.'}</p>
    {url && <p><a href={url} target="_blank" rel="noreferrer">{url}</a></p>}
    {error && <p role="alert">{error}</p>}
    <footer>
      <Button disabled={busy} onClick={() => void update('POST')}>{zh ? (url ? '更新并换链接' : '发布播放快照') : (url ? 'Update with new link' : 'Publish snapshot')}</Button>
      {url && <Button disabled={busy} onClick={() => void update('DELETE')}>{zh ? '停止分享' : 'Stop sharing'}</Button>}
      <Button onClick={onClose}>{zh ? '关闭' : 'Close'}</Button>
    </footer>
  </dialog>;
}
