/**
 * 牌的模型:自己組的圓角方塊。
 * - body:沿厚度方向放樣的側面(含前後的圓邊),用頂點色分成牌背層與象牙層,沒有貼圖。
 * - caps:正面與背面兩片蓋子,貼牌面圖集;aSel = 0 是正面(每張牌各自的格子)、1 是牌背。
 * 兩者共用同一組 instance 矩陣。模型座標:寬 X、高 Y、厚 Z,牌面朝 +Z。
 */
import { BufferAttribute, BufferGeometry, Color } from 'three';
import { TILE_D, TILE_H, TILE_W } from './layout';
import { BACK_COLOR } from './textures';
import { FACE_IVORY } from './tileFace';

const CORNER_R = 0.42;
const BEVEL = 0.2;
const CORNER_SEGMENTS = 5;
const BEVEL_SEGMENTS = 3;
/** 牌背層佔厚度的比例。 */
const BACK_LAYER = 0.36;

interface RingPoint {
  x: number;
  y: number;
  nx: number;
  ny: number;
}

/** 圓角矩形的輪廓(從 +Z 看是逆時針),往內縮 inset。 */
function outline(inset: number): RingPoint[] {
  const pts: RingPoint[] = [];
  const r = CORNER_R - inset;
  const corners: [number, number, number][] = [
    [1, -1, -Math.PI / 2],
    [1, 1, 0],
    [-1, 1, Math.PI / 2],
    [-1, -1, Math.PI],
  ];
  for (const [sx, sy, a0] of corners) {
    const cx = sx * (TILE_W / 2 - CORNER_R);
    const cy = sy * (TILE_H / 2 - CORNER_R);
    for (let i = 0; i <= CORNER_SEGMENTS; i++) {
      const a = a0 + (i / CORNER_SEGMENTS) * (Math.PI / 2);
      pts.push({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r, nx: Math.cos(a), ny: Math.sin(a) });
    }
  }
  return pts;
}

export function buildTileGeometries(): { body: BufferGeometry; caps: BufferGeometry } {
  const ivory = new Color(FACE_IVORY);
  const back = new Color(BACK_COLOR);

  // ── body ──
  interface Ring {
    z: number;
    inset: number;
    /** 法線與牌面平面的夾角。 */
    tilt: number;
    color: Color;
    /** 與上一圈位置相同、只是換色:不連面。 */
    seam?: boolean;
  }
  const rings: Ring[] = [];
  const zBack = -TILE_D / 2;
  const zFront = TILE_D / 2;
  const zSplit = zBack + TILE_D * BACK_LAYER;
  for (let i = 0; i <= BEVEL_SEGMENTS; i++) {
    const a = -Math.PI / 2 + (i / BEVEL_SEGMENTS) * (Math.PI / 2);
    rings.push({ z: zBack + BEVEL + BEVEL * Math.sin(a), inset: BEVEL * (1 - Math.cos(a)), tilt: a, color: back });
  }
  rings.push({ z: zSplit, inset: 0, tilt: 0, color: back });
  rings.push({ z: zSplit, inset: 0, tilt: 0, color: ivory, seam: true });
  for (let i = 0; i <= BEVEL_SEGMENTS; i++) {
    const a = (i / BEVEL_SEGMENTS) * (Math.PI / 2);
    rings.push({ z: zFront - BEVEL + BEVEL * Math.sin(a), inset: BEVEL * (1 - Math.cos(a)), tilt: a, color: ivory });
  }

  const pos: number[] = [];
  const nor: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  let n = 0;
  rings.forEach((ring) => {
    const pts = outline(ring.inset);
    n = pts.length;
    const c = Math.cos(ring.tilt);
    const s = Math.sin(ring.tilt);
    for (const p of pts) {
      pos.push(p.x, p.y, ring.z);
      nor.push(p.nx * c, p.ny * c, s);
      col.push(ring.color.r, ring.color.g, ring.color.b);
    }
  });
  for (let i = 0; i + 1 < rings.length; i++) {
    if (rings[i + 1].seam) continue;
    for (let j = 0; j < n; j++) {
      const a = i * n + j;
      const b = i * n + ((j + 1) % n);
      const c = (i + 1) * n + ((j + 1) % n);
      const d = (i + 1) * n + j;
      idx.push(a, b, c, a, c, d);
    }
  }
  const body = new BufferGeometry();
  body.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  body.setAttribute('normal', new BufferAttribute(new Float32Array(nor), 3));
  body.setAttribute('color', new BufferAttribute(new Float32Array(col), 3));
  body.setIndex(idx);
  body.computeBoundingSphere();

  // ── caps ──
  const cp: number[] = [];
  const cn: number[] = [];
  const cuv: number[] = [];
  const csel: number[] = [];
  const ci: number[] = [];
  const capPts = outline(BEVEL);
  const fw = TILE_W - BEVEL * 2;
  const fh = TILE_H - BEVEL * 2;
  // 取樣範圍略為內縮,避免 mipmap 把相鄰格子的顏色帶進來
  const pad = 0.012;
  const uvOf = (t: number) => pad + t * (1 - pad * 2);
  for (const front of [true, false]) {
    const base = cp.length / 3;
    const z = front ? zFront : zBack;
    const nz = front ? 1 : -1;
    const push = (x: number, y: number) => {
      cp.push(x, y, z);
      cn.push(0, 0, nz);
      // 背面左右鏡射,從背後看圖樣才不會反
      cuv.push(uvOf(front ? x / fw + 0.5 : 0.5 - x / fw), uvOf(y / fh + 0.5));
      csel.push(front ? 0 : 1);
    };
    push(0, 0);
    for (const p of capPts) push(p.x, p.y);
    for (let j = 0; j < capPts.length; j++) {
      const a = base + 1 + j;
      const b = base + 1 + ((j + 1) % capPts.length);
      if (front) ci.push(base, a, b);
      else ci.push(base, b, a);
    }
  }
  const caps = new BufferGeometry();
  caps.setAttribute('position', new BufferAttribute(new Float32Array(cp), 3));
  caps.setAttribute('normal', new BufferAttribute(new Float32Array(cn), 3));
  caps.setAttribute('uv', new BufferAttribute(new Float32Array(cuv), 2));
  caps.setAttribute('aSel', new BufferAttribute(new Float32Array(csel), 1));
  caps.setIndex(ci);
  caps.computeBoundingSphere();

  return { body, caps };
}
