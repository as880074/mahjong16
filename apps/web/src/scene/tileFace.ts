import type { Tile } from '@mj/rules';

/**
 * 牌面繪製(契約):手牌列與 3D 貼圖都從這裡拿牌面。
 * 42 種牌面全部用 Canvas 2D 程式繪製(原創圖樣),不載入任何圖檔或網路字體。
 */
export const FACE_W = 180;
export const FACE_H = 240;

/** 牌面底色(象牙白);3D 牌身正面用同一個顏色。 */
export const FACE_IVORY = '#f3ecdc';
const INK = '#1f1c1a';
const RED = '#b9332a';
const GREEN = '#1e7a50';
const INDIGO = '#27498f';
const GOLD = '#d9951f';

const FONT_STACK = '"Noto Serif TC","Noto Serif CJK TC","Songti TC","PMingLiU","Kaiti TC",serif';
const DIGIT_STACK = 'Georgia,"Times New Roman",serif';

type G = CanvasRenderingContext2D;

const cache = new Map<Tile, HTMLCanvasElement>();

// ── 基本筆畫 ────────────────────────────────────────────────────────────

/**
 * 把一個字縮放到剛好放進以 (cx, cy) 為中心的框裡。用實際字形外框對齊,
 * 所以不同系統字體畫出來的位置、大小一致。
 */
function glyph(g: G, ch: string, cx: number, cy: number, boxW: number, boxH: number, color: string, stack = FONT_STACK): void {
  const base = 100;
  g.font = `900 ${base}px ${stack}`;
  g.textAlign = 'left';
  g.textBaseline = 'alphabetic';
  const m = g.measureText(ch);
  const w = m.actualBoundingBoxLeft + m.actualBoundingBoxRight || m.width || base;
  const h = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent || base;
  // 「一」這類扁字不要被放大到塞滿高度
  const scale = Math.min(boxW / w, boxH / Math.max(h, base * 0.55));
  g.save();
  g.translate(cx, cy);
  g.scale(scale, scale);
  g.fillStyle = color;
  g.fillText(ch, -w / 2 + m.actualBoundingBoxLeft, h / 2 - m.actualBoundingBoxDescent);
  g.restore();
}

function disc(g: G, x: number, y: number, r: number, color: string): void {
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fillStyle = color;
  g.fill();
}

function roundRect(g: G, x: number, y: number, w: number, h: number, r: number): void {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

/** 筒子的一顆:實心圓、象牙環、圓心。 */
function pip(g: G, x: number, y: number, r: number, color: string): void {
  disc(g, x, y, r, color);
  disc(g, x, y, r * 0.66, FACE_IVORY);
  disc(g, x, y, r * 0.4, color);
  disc(g, x, y, r * 0.12, FACE_IVORY);
}

/** 索子的一根:竹節(兩端與中間有節)。angle 為弧度,0 是直立。 */
function stick(g: G, cx: number, cy: number, len: number, w: number, color: string, angle = 0): void {
  g.save();
  g.translate(cx, cy);
  g.rotate(angle);
  g.fillStyle = color;
  roundRect(g, -w / 2, -len / 2, w, len, w * 0.3);
  g.fill();
  const nodeH = Math.max(5, len * 0.1);
  for (const y of [-len / 2, -nodeH / 2, len / 2 - nodeH]) {
    roundRect(g, -w * 0.72, y, w * 1.44, nodeH, nodeH / 2);
    g.fill();
  }
  // 竹身的亮線
  g.strokeStyle = FACE_IVORY;
  g.lineWidth = Math.max(2, w * 0.16);
  g.lineCap = 'round';
  const a = len / 2 - nodeH * 1.5;
  const b = nodeH * 1.1;
  g.beginPath();
  g.moveTo(0, -a);
  g.lineTo(0, -b);
  g.moveTo(0, b);
  g.lineTo(0, a);
  g.stroke();
  g.restore();
}

// ── 各花色 ──────────────────────────────────────────────────────────────

const NUMERALS = '一二三四五六七八九';

function drawCharacters(g: G, rank: number): void {
  glyph(g, NUMERALS[rank - 1], FACE_W / 2, 66, 112, 84, INK);
  glyph(g, '萬', FACE_W / 2, 168, 128, 104, RED);
}

function drawDots(g: G, rank: number): void {
  const W = FACE_W;
  switch (rank) {
    case 1: {
      const cx = W / 2;
      const cy = FACE_H / 2;
      disc(g, cx, cy, 70, INDIGO);
      disc(g, cx, cy, 60, FACE_IVORY);
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        disc(g, cx + Math.cos(a) * 48, cy + Math.sin(a) * 48, 6.5, GREEN);
      }
      pip(g, cx, cy, 34, RED);
      break;
    }
    case 2:
      pip(g, W / 2, 66, 42, GREEN);
      pip(g, W / 2, 174, 42, INDIGO);
      break;
    case 3:
      pip(g, 46, 50, 33, INDIGO);
      pip(g, 90, 120, 33, RED);
      pip(g, 134, 190, 33, GREEN);
      break;
    case 4:
      pip(g, 50, 66, 37, INDIGO);
      pip(g, 130, 66, 37, GREEN);
      pip(g, 50, 174, 37, GREEN);
      pip(g, 130, 174, 37, INDIGO);
      break;
    case 5:
      pip(g, 44, 54, 31, INDIGO);
      pip(g, 136, 54, 31, GREEN);
      pip(g, 90, 120, 31, RED);
      pip(g, 44, 186, 31, GREEN);
      pip(g, 136, 186, 31, INDIGO);
      break;
    case 6:
      for (const x of [50, 130]) {
        pip(g, x, 46, 31, GREEN);
        pip(g, x, 120, 31, RED);
        pip(g, x, 194, 31, RED);
      }
      break;
    case 7:
      pip(g, 38, 34, 23, GREEN);
      pip(g, 90, 58, 23, GREEN);
      pip(g, 142, 82, 23, GREEN);
      for (const x of [52, 128]) {
        pip(g, x, 144, 27, RED);
        pip(g, x, 204, 27, RED);
      }
      break;
    case 8:
      for (const x of [50, 130]) for (const y of [34, 91, 149, 206]) pip(g, x, y, 26, INDIGO);
      break;
    default: {
      const colors = [GREEN, RED, INDIGO];
      [46, 120, 194].forEach((y, row) => {
        for (const x of [36, 90, 144]) pip(g, x, y, 26, colors[row]);
      });
    }
  }
}

/** 一索:自己設計的幾何小鳥,站在一根橫放的竹子上。 */
function drawBird(g: G): void {
  // 棲木
  stick(g, 90, 212, 132, 13, GREEN, Math.PI / 2);
  // 尾羽
  g.lineCap = 'round';
  const tail: [number, string][] = [
    [2.05, RED],
    [2.35, INDIGO],
    [2.65, RED],
  ];
  for (const [a, color] of tail) {
    g.strokeStyle = color;
    g.lineWidth = 13;
    g.beginPath();
    g.moveTo(74, 150);
    g.lineTo(74 + Math.cos(a) * 62, 150 + Math.sin(a) * 62);
    g.stroke();
  }
  // 腳
  g.strokeStyle = INK;
  g.lineWidth = 5;
  g.beginPath();
  g.moveTo(88, 176);
  g.lineTo(84, 204);
  g.moveTo(106, 172);
  g.lineTo(108, 204);
  g.stroke();
  // 身體
  g.fillStyle = GREEN;
  g.beginPath();
  g.ellipse(92, 124, 40, 58, -0.42, 0, Math.PI * 2);
  g.fill();
  // 翅膀
  g.fillStyle = INDIGO;
  g.beginPath();
  g.ellipse(80, 132, 19, 40, -0.42, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = FACE_IVORY;
  g.lineWidth = 4;
  for (const d of [0, 14]) {
    g.beginPath();
    g.arc(80 - d * 0.4, 112 + d, 13, 0.5, 2.3);
    g.stroke();
  }
  // 頭
  disc(g, 118, 62, 27, GREEN);
  g.fillStyle = RED;
  g.beginPath();
  g.moveTo(141, 52);
  g.lineTo(168, 64);
  g.lineTo(141, 74);
  g.closePath();
  g.fill();
  // 冠
  g.strokeStyle = RED;
  g.lineWidth = 7;
  g.beginPath();
  g.moveTo(104, 40);
  g.lineTo(92, 20);
  g.moveTo(114, 36);
  g.lineTo(110, 14);
  g.stroke();
  disc(g, 124, 58, 8.5, FACE_IVORY);
  disc(g, 126, 58, 4, INK);
}

function drawBamboo(g: G, rank: number): void {
  switch (rank) {
    case 1:
      drawBird(g);
      break;
    case 2:
      stick(g, 90, 66, 92, 20, GREEN);
      stick(g, 90, 174, 92, 20, INDIGO);
      break;
    case 3:
      stick(g, 90, 66, 92, 20, RED);
      stick(g, 50, 174, 92, 20, GREEN);
      stick(g, 130, 174, 92, 20, GREEN);
      break;
    case 4:
      stick(g, 50, 66, 92, 20, GREEN);
      stick(g, 130, 66, 92, 20, INDIGO);
      stick(g, 50, 174, 92, 20, INDIGO);
      stick(g, 130, 174, 92, 20, GREEN);
      break;
    case 5:
      stick(g, 40, 66, 92, 18, GREEN);
      stick(g, 140, 66, 92, 18, INDIGO);
      stick(g, 90, 120, 92, 18, RED);
      stick(g, 40, 174, 92, 18, INDIGO);
      stick(g, 140, 174, 92, 18, GREEN);
      break;
    case 6:
      for (const x of [40, 90, 140]) {
        stick(g, x, 66, 92, 18, GREEN);
        stick(g, x, 174, 92, 18, INDIGO);
      }
      break;
    case 7:
      stick(g, 90, 42, 66, 17, RED);
      for (const x of [40, 90, 140]) {
        stick(g, x, 118, 66, 17, GREEN);
        stick(g, x, 194, 66, 17, GREEN);
      }
      break;
    case 8: {
      const tilt = 0.36;
      stick(g, 28, 66, 88, 16, GREEN);
      stick(g, 152, 66, 88, 16, GREEN);
      stick(g, 67, 66, 88, 16, GREEN, tilt);
      stick(g, 113, 66, 88, 16, GREEN, -tilt);
      stick(g, 28, 174, 88, 16, INDIGO);
      stick(g, 152, 174, 88, 16, INDIGO);
      stick(g, 67, 174, 88, 16, INDIGO, -tilt);
      stick(g, 113, 174, 88, 16, INDIGO, tilt);
      break;
    }
    default: {
      const colors = [GREEN, RED, INDIGO];
      [40, 90, 140].forEach((x, col) => {
        for (const y of [44, 120, 196]) stick(g, x, y, 66, 17, colors[col]);
      });
    }
  }
}

function drawHonor(g: G, index: number): void {
  const cx = FACE_W / 2;
  const cy = FACE_H / 2;
  if (index < 4) {
    glyph(g, '東南西北'[index], cx, cy, 142, 150, INK);
  } else if (index === 4) {
    glyph(g, '中', cx, cy, 138, 160, RED);
  } else if (index === 5) {
    glyph(g, '發', cx, cy, 142, 150, GREEN);
  } else {
    // 白板:只有一個框
    g.strokeStyle = INDIGO;
    g.lineWidth = 9;
    roundRect(g, 32, 38, FACE_W - 64, FACE_H - 76, 12);
    g.stroke();
    g.lineWidth = 3;
    roundRect(g, 46, 52, FACE_W - 92, FACE_H - 104, 6);
    g.stroke();
  }
}

// ── 花牌小圖 ────────────────────────────────────────────────────────────

function leaf(g: G, x: number, y: number, len: number, wid: number, angle: number, color: string): void {
  g.save();
  g.translate(x, y);
  g.rotate(angle);
  g.fillStyle = color;
  g.beginPath();
  g.moveTo(0, 0);
  g.quadraticCurveTo(len * 0.5, -wid, len, 0);
  g.quadraticCurveTo(len * 0.5, wid, 0, 0);
  g.fill();
  g.restore();
}

function drawMotif(g: G, index: number, cx: number, cy: number): void {
  g.lineCap = 'round';
  switch (index) {
    case 0: {
      // 春:新芽
      g.strokeStyle = GREEN;
      g.lineWidth = 6;
      g.beginPath();
      g.moveTo(cx, cy + 26);
      g.quadraticCurveTo(cx - 4, cy + 4, cx, cy - 8);
      g.stroke();
      leaf(g, cx, cy - 6, 34, 15, -0.55, GREEN);
      leaf(g, cx, cy - 6, 34, 15, Math.PI + 0.55, '#58a55c');
      break;
    }
    case 1: {
      // 夏:太陽
      g.strokeStyle = GOLD;
      g.lineWidth = 6;
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        g.beginPath();
        g.moveTo(cx + Math.cos(a) * 19, cy + Math.sin(a) * 19);
        g.lineTo(cx + Math.cos(a) * 28, cy + Math.sin(a) * 28);
        g.stroke();
      }
      disc(g, cx, cy, 13, RED);
      break;
    }
    case 2: {
      // 秋:落葉
      leaf(g, cx - 26, cy + 14, 56, 22, -0.5, '#c9642a');
      g.strokeStyle = FACE_IVORY;
      g.lineWidth = 3;
      g.beginPath();
      g.moveTo(cx - 20, cy + 11);
      g.lineTo(cx + 16, cy - 9);
      g.stroke();
      g.strokeStyle = '#8a4a22';
      g.lineWidth = 4;
      g.beginPath();
      g.moveTo(cx - 26, cy + 14);
      g.lineTo(cx - 34, cy + 22);
      g.stroke();
      break;
    }
    case 3: {
      // 冬:雪花
      g.strokeStyle = INDIGO;
      g.lineWidth = 5;
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
        const dx = Math.cos(a);
        const dy = Math.sin(a);
        g.beginPath();
        g.moveTo(cx, cy);
        g.lineTo(cx + dx * 27, cy + dy * 27);
        for (const s of [-1, 1]) {
          const b = a + s * 0.9;
          g.moveTo(cx + dx * 16, cy + dy * 16);
          g.lineTo(cx + dx * 16 + Math.cos(b) * 9, cy + dy * 16 + Math.sin(b) * 9);
        }
        g.stroke();
      }
      break;
    }
    case 4: {
      // 梅:五瓣
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2 - Math.PI / 2;
        disc(g, cx + Math.cos(a) * 15, cy + Math.sin(a) * 15, 11.5, '#cf4d5b');
      }
      disc(g, cx, cy, 7, GOLD);
      break;
    }
    case 5: {
      // 蘭:長葉與小花
      g.strokeStyle = GREEN;
      g.lineWidth = 6;
      for (const [dx, lean] of [
        [-30, -8],
        [0, 0],
        [30, 8],
      ]) {
        g.beginPath();
        g.moveTo(cx, cy + 26);
        g.quadraticCurveTo(cx + lean, cy - 6, cx + dx, cy - 18);
        g.stroke();
      }
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2 - Math.PI / 2;
        disc(g, cx + 2 + Math.cos(a) * 7, cy - 22 + Math.sin(a) * 7, 6, '#7a4fa3');
      }
      break;
    }
    case 6: {
      // 竹:竹枝與葉
      stick(g, cx - 8, cy, 56, 9, GREEN, 0.12);
      leaf(g, cx - 2, cy - 14, 32, 10, -0.5, GREEN);
      leaf(g, cx - 2, cy + 2, 32, 10, 0.25, '#58a55c');
      break;
    }
    default: {
      // 菊:細瓣
      g.strokeStyle = GOLD;
      g.lineWidth = 6;
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        g.beginPath();
        g.moveTo(cx + Math.cos(a) * 8, cy + Math.sin(a) * 8);
        g.lineTo(cx + Math.cos(a) * 26, cy + Math.sin(a) * 26);
        g.stroke();
      }
      disc(g, cx, cy, 8, '#a2541b');
    }
  }
}

function drawFlower(g: G, index: number): void {
  const season = index < 4;
  glyph(g, '春夏秋冬梅蘭竹菊'[index], FACE_W / 2 + 6, 104, 112, 112, season ? INDIGO : INK);
  // 左上角的座位序號
  disc(g, 34, 36, 19, RED);
  glyph(g, String((index % 4) + 1), 34, 36, 20, 24, FACE_IVORY, DIGIT_STACK);
  drawMotif(g, index, FACE_W / 2, 196);
}

// ── 對外 ────────────────────────────────────────────────────────────────

function drawFace(g: G, tile: Tile): void {
  g.fillStyle = FACE_IVORY;
  g.fillRect(0, 0, FACE_W, FACE_H);
  if (!Number.isInteger(tile) || tile < 0 || tile > 41) return; // 看不到的牌:空白面
  if (tile < 9) drawCharacters(g, tile + 1);
  else if (tile < 18) drawDots(g, tile - 8);
  else if (tile < 27) drawBamboo(g, tile - 17);
  else if (tile < 34) drawHonor(g, tile - 27);
  else drawFlower(g, tile - 34);
}

/** 回傳畫好牌面的 canvas(FACE_W × FACE_H,含象牙底色);同一種牌共用同一個 canvas。 */
export function getTileFaceCanvas(tile: Tile): HTMLCanvasElement {
  let c = cache.get(tile);
  if (c) return c;
  c = document.createElement('canvas');
  c.width = FACE_W;
  c.height = FACE_H;
  drawFace(c.getContext('2d')!, tile);
  cache.set(tile, c);
  return c;
}

/** 字體等資源就緒後 resolve;之後畫的牌面才是最終樣貌。 */
export async function tileFacesReady(): Promise<void> {
  if (typeof document === 'undefined' || !document.fonts) return;
  try {
    // 只用系統字體;這裡是請瀏覽器先把會用到的字形備妥(沒有安裝的字體會立刻略過)。
    await document.fonts.load(`900 100px ${FONT_STACK}`, '萬東南西北中發春夏秋冬梅蘭竹菊一二三四五六七八九');
    await document.fonts.ready;
  } catch {
    /* 字體 API 失敗不影響繪製 */
  }
}

/** 資源晚到時清掉快取重畫。 */
export function clearTileFaceCache(): void {
  cache.clear();
}
