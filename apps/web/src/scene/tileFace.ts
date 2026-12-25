import { tileName } from '@mj/rules';
import type { Tile } from '@mj/rules';

/**
 * 牌面繪製(契約):手牌列與 3D 貼圖都從這裡拿牌面。
 * 目前是最小可用版(文字),正式牌面由 3D 牌桌任務實作,簽章不變。
 */
export const FACE_W = 180;
export const FACE_H = 240;

const cache = new Map<Tile, HTMLCanvasElement>();

/** 回傳畫好牌面的 canvas(FACE_W × FACE_H,含象牙底色);同一種牌共用同一個 canvas。 */
export function getTileFaceCanvas(tile: Tile): HTMLCanvasElement {
  let c = cache.get(tile);
  if (c) return c;
  c = document.createElement('canvas');
  c.width = FACE_W;
  c.height = FACE_H;
  const g = c.getContext('2d')!;
  g.fillStyle = '#f4efe2';
  g.fillRect(0, 0, FACE_W, FACE_H);
  g.fillStyle = '#1c1c1c';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = '700 84px serif';
  const name = tileName(tile);
  if (name.length === 2) {
    g.fillText(name[0], FACE_W / 2, FACE_H * 0.3);
    g.fillStyle = '#b3261e';
    g.fillText(name[1], FACE_W / 2, FACE_H * 0.7);
  } else {
    g.fillText(name, FACE_W / 2, FACE_H / 2);
  }
  cache.set(tile, c);
  return c;
}

/** 字體等資源就緒後 resolve;之後畫的牌面才是最終樣貌。 */
export async function tileFacesReady(): Promise<void> {
  if (typeof document !== 'undefined' && document.fonts) await document.fonts.ready;
}

/** 資源晚到時清掉快取重畫。 */
export function clearTileFaceCache(): void {
  cache.clear();
}
