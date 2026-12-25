import { useSyncExternalStore } from 'react';
import { tileName } from '@mj/rules';
import type { Tile } from '@mj/rules';
import { clearTileFaceCache, getTileFaceCanvas, tileFacesReady } from '../scene/tileFace';

/**
 * DOM 版的牌:牌面取自 scene/tileFace 的 canvas,轉成 data URL 後快取。
 * 牌面資源(字體)就緒後會重畫一次。
 */
const urls = new Map<Tile, string>();
let version = 0;
let ready = false;
const listeners = new Set<() => void>();

if (typeof document !== 'undefined') {
  void tileFacesReady().then(() => {
    ready = true;
    if (urls.size === 0) return;
    // 就緒前畫過的牌面可能不是最終樣貌:清掉重畫。
    clearTileFaceCache();
    urls.clear();
    version += 1;
    for (const fn of [...listeners]) fn();
  });
}

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

export function faceUrl(tile: Tile): string {
  let url = urls.get(tile);
  if (!url) {
    url = getTileFaceCanvas(tile).toDataURL('image/png');
    urls.set(tile, url);
  }
  return url;
}

export function useFaceVersion(): number {
  return useSyncExternalStore(subscribe, () => version);
}

export const facesReady = (): boolean => ready;

interface TileViewProps {
  tile: Tile;
  className?: string;
  /** 不需要朗讀(旁邊已有文字)時設 true。 */
  decorative?: boolean;
}

/** 純展示用的牌(手牌列的可按牌在 HandStrip)。 */
export function TileView({ tile, className, decorative }: TileViewProps) {
  useFaceVersion();
  const hidden = tile < 0;
  return (
    <span
      className={`tile${hidden ? ' tile-back' : ''}${className ? ` ${className}` : ''}`}
      style={hidden ? undefined : { backgroundImage: `url(${faceUrl(tile)})` }}
      role={decorative ? undefined : 'img'}
      aria-hidden={decorative || undefined}
      aria-label={decorative ? undefined : hidden ? '暗牌' : tileName(tile)}
    />
  );
}
