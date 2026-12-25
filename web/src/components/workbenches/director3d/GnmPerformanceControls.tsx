import { Slider } from 'open-design-ui/slider';
import { useEffect, useRef, useState } from 'react';
import { Button } from 'open-design-ui/button';
import { GNM_OPENXR_NAMES, gnmPerformanceWeightsAt, parseGnmPerformance, type GnmHeadState } from '@shared/gnm-head';

export function GnmPerformanceControls({ head, isZh, onChange, onFrame }: {
  head: GnmHeadState; isZh: boolean; onChange: (head: GnmHeadState) => void; onFrame: (weights: number[]) => void;
}) {
  const [playing, setPlaying] = useState(false);
  const savedFrame = () => Math.max(0, head.performance?.frames.findIndex(f => JSON.stringify(f.weights) === JSON.stringify(head.openxrWeights)) ?? 0);
  const [frame, setFrame] = useState(savedFrame);
  const [error, setError] = useState('');
  const current = useRef(onFrame); current.current = onFrame;
  const change = useRef(onChange); change.current = onChange;
  const latestHead = useRef(head); latestHead.current = head;
  useEffect(() => { setPlaying(false); setFrame(savedFrame()); }, [head.characterId]);
  useEffect(() => {
    if (!playing || !head.performance) return;
    const frames = head.performance.frames;
    const start = performance.now();
    let raf = 0;
    const tick = () => {
      const time = (performance.now() - start) / 1000;
      let index = frames.findIndex(f => f.time > time) - 1;
      if (index < 0) index = frames.length - 1;
      current.current(gnmPerformanceWeightsAt(head.performance!, time)); setFrame(index);
      if (time >= frames[frames.length - 1].time) {
        setPlaying(false);
        change.current({ ...latestHead.current, openxrWeights: [...frames[frames.length - 1].weights] });
      }
      else raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, head.performance]);
  if (!head.characterId) return null;
  return <div className="otv-d3d-field" data-testid="d3d-gnm-performance">
    <label className="otv-d3d-label">{isZh ? '表演迁移 · OpenXR 68 通道' : 'Performance transfer · OpenXR 68 channels'}
      <input type="file" accept="application/json,.json" onChange={async e => {
        const file = e.target.files?.[0]; e.target.value = '';
        if (!file) return;
        try {
          if (file.size > 2 * 1024 * 1024) throw new Error('Too large');
          const performance = parseGnmPerformance(JSON.parse(await file.text()));
          setPlaying(false); setFrame(0); setError('');
          onChange({ ...head, performance, openxrWeights: performance.frames[0].weights });
        } catch { setError(isZh ? '表演文件无效：需 version=1，最多 60 秒/1800 帧，每帧 time 与 68 个 0–1 weights。' : 'Invalid clip: version=1, up to 60 seconds / 1800 frames, each with time and 68 weights in 0–1.'); }
      }} />
    </label>
    <p className="otv-d3d-label">{isZh ? '导入已获授权的面部捕捉参数；不从音频推断口型。' : 'Import authorized facial capture parameters. Audio does not drive lip motion.'}</p>
    {head.performance && <>
      <Button size="xs" onClick={() => {
        if (playing) onChange({ ...head, openxrWeights: [...head.performance!.frames[frame].weights] });
        setPlaying(v => !v);
      }}>{playing ? (isZh ? '停止预览' : 'Stop preview') : (isZh ? '播放表演' : 'Play performance')}</Button>
      <label className="otv-d3d-label">{isZh ? '表演帧' : 'Performance frame'} {frame + 1}/{head.performance.frames.length}
        <Slider label={isZh ? '表演帧' : 'Performance frame'} min={0} max={Math.max(1, head.performance.frames.length - 1)} step={1} value={frame} onCommit={value => {
          const index = Math.min(value, head.performance!.frames.length - 1); setPlaying(false); setFrame(index);
          onChange({ ...head, openxrWeights: head.performance!.frames[index].weights });
        }} />
      </label>
      <Button size="xs" onClick={() => { setPlaying(false); onChange({ ...head, performance: undefined, openxrWeights: undefined }); }}>{isZh ? '清除表演' : 'Clear performance'}</Button>
    </>}
    <Button size="xs" onClick={() => {
      const blob = new Blob([JSON.stringify({ version: 1, names: GNM_OPENXR_NAMES, frames: head.performance?.frames ?? [{ time: 0, weights: head.openxrWeights ?? Array(68).fill(0) }] }, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = 'dispike-openxr-performance.json'; a.click(); URL.revokeObjectURL(url);
    }}>{isZh ? '导出表演参数 / 格式示例' : 'Export performance / format example'}</Button>
    {error && <p role="alert" className="otv-d3d-label">{error}</p>}
  </div>;
}
