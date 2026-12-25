/**
 * 程式生成的貼圖:絨布、木紋、牌背、牌面圖集、中央方位盤、名牌。全部用 Canvas 2D 畫。
 */
import { FACE_H, FACE_W, FACE_IVORY, getTileFaceCanvas } from './tileFace';

export const ATLAS_COLS = 8;
export const ATLAS_ROWS = 6;
/** 圖集中的特殊格:空白面(看不到的牌)與牌背。 */
export const CELL_BLANK = 42;
export const CELL_BACK = 47;

export const BACK_COLOR = '#d9962b';
export const BACK_COLOR_DARK = '#b87616';

/** 可重現的小亂數,貼圖每次生成都一樣。 */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

/** 圖集第 index 格左下角的 UV(貼圖 flipY,所以列要倒過來算)。 */
export function cellOffset(index: number): [number, number] {
  const col = index % ATLAS_COLS;
  const row = Math.floor(index / ATLAS_COLS);
  return [col / ATLAS_COLS, 1 - (row + 1) / ATLAS_ROWS];
}

function drawBack(g: CanvasRenderingContext2D, x: number, y: number): void {
  g.save();
  g.translate(x, y);
  g.fillStyle = BACK_COLOR;
  g.fillRect(0, 0, FACE_W, FACE_H);
  // 斜格紋
  g.beginPath();
  g.rect(16, 16, FACE_W - 32, FACE_H - 32);
  g.clip();
  g.strokeStyle = BACK_COLOR_DARK;
  g.lineWidth = 3;
  for (let i = -FACE_H; i < FACE_W + FACE_H; i += 26) {
    g.beginPath();
    g.moveTo(i, 0);
    g.lineTo(i + FACE_H, FACE_H);
    g.moveTo(i + FACE_H, 0);
    g.lineTo(i, FACE_H);
    g.stroke();
  }
  g.restore();
  g.save();
  g.translate(x, y);
  g.strokeStyle = '#f0c877';
  g.lineWidth = 4;
  g.strokeRect(14, 14, FACE_W - 28, FACE_H - 28);
  g.restore();
}

/** 42 種牌面 + 空白面 + 牌背,排成 8 × 6 的圖集。 */
export function buildAtlasCanvas(): HTMLCanvasElement {
  const c = makeCanvas(FACE_W * ATLAS_COLS, FACE_H * ATLAS_ROWS);
  const g = c.getContext('2d')!;
  g.fillStyle = FACE_IVORY;
  g.fillRect(0, 0, c.width, c.height);
  for (let t = 0; t < 42; t++) {
    g.drawImage(getTileFaceCanvas(t), (t % ATLAS_COLS) * FACE_W, Math.floor(t / ATLAS_COLS) * FACE_H);
  }
  drawBack(g, (CELL_BACK % ATLAS_COLS) * FACE_W, Math.floor(CELL_BACK / ATLAS_COLS) * FACE_H);
  return c;
}

export const FELT_COLOR = '#1e5f5a';

export function buildFeltCanvas(): HTMLCanvasElement {
  const size = 512;
  const c = makeCanvas(size, size);
  const g = c.getContext('2d')!;
  g.fillStyle = FELT_COLOR;
  g.fillRect(0, 0, size, size);
  const img = g.getImageData(0, 0, size, size);
  const r = rng(7);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (r() - 0.5) * 22;
    img.data[i] += n;
    img.data[i + 1] += n;
    img.data[i + 2] += n;
  }
  g.putImageData(img, 0, 0);
  // 短纖維
  g.lineWidth = 1;
  for (let i = 0; i < 2600; i++) {
    const x = r() * size;
    const y = r() * size;
    const a = r() * Math.PI;
    const l = 2 + r() * 5;
    g.strokeStyle = r() < 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.07)';
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
    g.stroke();
  }
  return c;
}

export function buildWoodCanvas(): HTMLCanvasElement {
  const w = 512;
  const h = 128;
  const c = makeCanvas(w, h);
  const g = c.getContext('2d')!;
  g.fillStyle = '#6a4428';
  g.fillRect(0, 0, w, h);
  const r = rng(21);
  for (let i = 0; i < 90; i++) {
    const y = r() * h;
    const light = r() < 0.5;
    g.strokeStyle = light ? `rgba(214,160,104,${0.05 + r() * 0.12})` : `rgba(40,20,8,${0.06 + r() * 0.16})`;
    g.lineWidth = 0.6 + r() * 2.4;
    g.beginPath();
    g.moveTo(0, y);
    const amp = 1 + r() * 3;
    const ph = r() * 6.28;
    // 週期必須整除寬度,貼圖才能無縫重複
    const k = 1 + Math.floor(r() * 3);
    for (let x = 0; x <= w; x += 16) g.lineTo(x, y + Math.sin((x / w) * Math.PI * 2 * k + ph) * amp);
    g.stroke();
  }
  return c;
}

/** 現行棄牌底下的光暈。 */
export function buildGlowCanvas(): HTMLCanvasElement {
  const c = makeCanvas(128, 128);
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(64, 64, 20, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,214,110,0.95)');
  grad.addColorStop(0.55, 'rgba(255,190,70,0.55)');
  grad.addColorStop(1, 'rgba(255,180,60,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  return c;
}

const UI_FONT = '"Noto Serif TC","Noto Serif CJK TC","Songti TC","PMingLiU","Kaiti TC",serif';
const WIND_CHARS = '東南西北';

export interface PlateInfo {
  /** 相對座位(0 下、1 右、2 上、3 左)各自的門風 0–3。 */
  winds: number[];
  /** 莊家在哪個相對座位。 */
  dealer: number;
  /** 輪到哪個相對座位;null 表示沒有。 */
  turn: number | null;
  roundWind: number;
  /** 還能摸的張數。 */
  remaining: number;
  /** 還沒有牌局:只畫空盤。 */
  idle: boolean;
}

export const PLATE_PX = 512;

export function drawPlate(c: HTMLCanvasElement, info: PlateInfo): void {
  const S = PLATE_PX;
  const g = c.getContext('2d')!;
  g.clearRect(0, 0, S, S);
  const cx = S / 2;

  const rr = (x: number, y: number, w: number, h: number, r: number) => {
    g.beginPath();
    g.moveTo(x + r, y);
    g.arcTo(x + w, y, x + w, y + h, r);
    g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r);
    g.arcTo(x, y, x + w, y, r);
    g.closePath();
  };

  // 底板
  rr(6, 6, S - 12, S - 12, 54);
  g.fillStyle = '#13292b';
  g.fill();
  g.lineWidth = 6;
  g.strokeStyle = '#c9a25a';
  g.stroke();

  // 四邊的門風(各自朝向該座位)
  for (let r = 0; r < 4; r++) {
    g.save();
    g.translate(cx, cx);
    g.rotate((-r * Math.PI) / 2);
    const active = !info.idle && info.turn === r;
    rr(-140, 136, 280, 78, 24);
    g.fillStyle = active ? '#f2b63d' : '#1f4144';
    g.fill();
    if (active) {
      g.lineWidth = 5;
      g.strokeStyle = '#fff1c4';
      g.stroke();
    }
    if (!info.idle) {
      g.fillStyle = active ? '#1c1a15' : '#e9dfc6';
      g.font = `900 64px ${UI_FONT}`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(WIND_CHARS[info.winds[r]] ?? '', 0, 178);
      if (info.dealer === r) {
        g.beginPath();
        g.arc(96, 175, 26, 0, Math.PI * 2);
        g.fillStyle = '#b9332a';
        g.fill();
        g.fillStyle = '#fff4dc';
        g.font = `900 34px ${UI_FONT}`;
        g.fillText('莊', 96, 177);
      }
    }
    g.restore();
  }

  // 中央:圈風與剩餘張數
  g.beginPath();
  g.arc(cx, cx, 106, 0, Math.PI * 2);
  g.fillStyle = '#0d1d1f';
  g.fill();
  g.lineWidth = 4;
  g.strokeStyle = '#2f5d5f';
  g.stroke();
  if (!info.idle) {
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = '#c9a25a';
    g.font = `700 38px ${UI_FONT}`;
    g.fillText(`${WIND_CHARS[info.roundWind] ?? ''}風圈`, cx, cx - 60);
    g.fillStyle = '#f4ecd8';
    g.font = '700 96px Georgia,"Times New Roman",serif';
    g.fillText(String(info.remaining), cx, cx + 8);
    g.fillStyle = '#8fb3ae';
    g.font = `700 30px ${UI_FONT}`;
    g.fillText('餘牌', cx, cx + 70);
  }
}

export const NAME_PX_W = 512;
export const NAME_PX_H = 96;

export function drawNameTag(c: HTMLCanvasElement, name: string, active: boolean): void {
  const g = c.getContext('2d')!;
  g.clearRect(0, 0, NAME_PX_W, NAME_PX_H);
  if (!name) return;
  g.font = `700 66px ${UI_FONT}`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  let text = name;
  while (text.length > 1 && g.measureText(text).width > NAME_PX_W - 72) text = text.slice(0, -1);
  if (text !== name) text = `${text.slice(0, -1)}…`;
  const w = Math.min(NAME_PX_W - 8, g.measureText(text).width + 64);
  const x = (NAME_PX_W - w) / 2;
  g.beginPath();
  const r = 40;
  g.moveTo(x + r, 8);
  g.arcTo(x + w, 8, x + w, NAME_PX_H - 8, r);
  g.arcTo(x + w, NAME_PX_H - 8, x, NAME_PX_H - 8, r);
  g.arcTo(x, NAME_PX_H - 8, x, 8, r);
  g.arcTo(x, 8, x + w, 8, r);
  g.closePath();
  g.fillStyle = active ? 'rgba(242,182,61,0.96)' : 'rgba(12,26,28,0.82)';
  g.fill();
  g.fillStyle = active ? '#1c1a15' : '#f1e6cb';
  g.fillText(text, NAME_PX_W / 2, NAME_PX_H / 2 + 3);
}
