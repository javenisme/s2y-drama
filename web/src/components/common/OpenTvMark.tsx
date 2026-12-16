import type { CSSProperties } from 'react';
export interface OpenTvMarkProps { size?: number; className?: string; title?: string; decorative?: boolean; style?: CSSProperties }
export function OpenTvMark({ size=20,className,title='Dispike Drama',decorative=true,style }: OpenTvMarkProps) {
  return <img src="/favicon.svg" width={size} height={size} className={className} style={style} alt={decorative ? '' : title} aria-hidden={decorative || undefined} />;
}
