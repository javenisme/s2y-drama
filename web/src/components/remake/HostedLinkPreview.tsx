import { useEffect, useRef, useState } from 'react';
import { Button } from 'open-design-ui/button';
import { apiFetch } from '@/api/transport';

type Preview = { id: string; title: string; durationSec: number; cover?: string };
export function HostedLinkPreview({ url, zh }: { url: string | null; zh: boolean }) {
  const [preview, setPreview] = useState<Preview>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const active = useRef<AbortController | null>(null);
  const receipt = useRef<string | undefined>(undefined);
  const release = (id: string) => { void apiFetch(`/remake/adapt/link-preview/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => {}); };
  useEffect(() => {
    setPreview(undefined); setError(''); setBusy(false);
    return () => { active.current?.abort(); active.current = null; if (receipt.current) release(receipt.current); receipt.current = undefined; };
  }, [url]);
  async function prepare() {
    if (!url || busy) return;
    const controller = new AbortController(); active.current = controller;
    setBusy(true); setError('');
    try {
      if (receipt.current) release(receipt.current);
      const response = await apiFetch('/remake/adapt/link-preview', { method: 'POST', signal: controller.signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ videoUrl: url }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
      if (controller.signal.aborted) { release(data.id); return; }
      receipt.current = data.id; setPreview(data);
    } catch (failure) { if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : String(failure)); }
    finally { if (active.current === controller) { active.current = null; setBusy(false); } }
  }
  return <div data-testid="hosted-link-preview">
    <Button disabled={!url || busy} onClick={() => void prepare()}>{zh ? (busy ? '正在读取视频…' : '预览公开链接') : (busy ? 'Reading video…' : 'Preview public link')}</Button>
    <p>{zh ? '下载视频并读取封面和时长，不调用模型。需要登录、Cookie 或访问限制的视频不支持。' : 'Downloads the video to read its cover and duration without a model call. Login, cookies and restricted videos are unsupported.'}</p>
    {error && <p role="alert">{error}</p>}
    {preview && <figure>{preview.cover && <img src={preview.cover} alt="" width={240} />}<figcaption>{preview.title} · {Math.round(preview.durationSec)}s</figcaption></figure>}
  </div>;
}
