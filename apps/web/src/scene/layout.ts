/**
 * 牌桌版面配置(純函式,不依賴 three / DOM)。
 *
 * 世界座標:桌面是 y = 0 的平面,+y 朝上;畫面下方(viewSeat)在 +z,右手邊在 +x。
 * 每個座位有自己的「座位座標」(u, v):u 是該玩家由左到右,v 是由桌心往該玩家的距離。
 * 相對座位 r(0 自己、1 下家/右、2 對家、3 上家/左)繞 y 軸轉 r × 90° 就是世界座標。
 *
 * 牌的模型座標:寬沿 X、高沿 Y、厚沿 Z,牌面在 +Z、牌背在 -Z。
 * rotation 是 three 預設的 XYZ Euler。
 *
 * 由桌心往外的分區(v):中央方位盤 → 棄牌河(每列 6 張)→ 牌牆 → 手牌/副露列。
 * 花牌放在棄牌河右側、牌牆內側的角落(每家 4 × 2)。
 */
import { HIDDEN } from '@mj/rules';
import type { Meld, Seat, TableState, Tile } from '@mj/rules';

export type Vec3 = [number, number, number];
export type PlacementKind = 'wall' | 'hand' | 'meld' | 'flower' | 'discard' | 'draw';

export interface Placement {
  /** 同一張實體牌在不同狀態間盡量維持同一個 key,動畫才能內插。 */
  key: string;
  /** 牌種;HIDDEN 表示不知道(只畫得出牌背/空白面)。 */
  tile: Tile;
  position: Vec3;
  /** XYZ Euler(弧度)。 */
  rotation: Vec3;
  faceUp: boolean;
  kind: PlacementKind;
  /** 這張牌屬於哪個座位(牌牆為 null)。 */
  seat: Seat | null;
  /** 現行棄牌(還可能被吃碰槓胡)。 */
  live?: boolean;
  /** 副露中從別家拿進來的那一張。 */
  claimed?: boolean;
}

// ── 尺寸 ────────────────────────────────────────────────────────────────
export const TILE_W = 3;
export const TILE_H = 4;
export const TILE_D = 2.2;
const GAP = 0.08;
/** 並排的間距(寬邊相鄰)。 */
export const PITCH = TILE_W + GAP;
/** 列與列的間距(高邊相鄰)。 */
export const ROW_PITCH = TILE_H + 0.12;
const SIDE_PITCH = TILE_H + GAP;

export const PLATE_HALF = 8.4;
const RIVER_V0 = 9.7;
export const RIVER_COLS = 6;
/** 第 4 列最多幾張(再多會碰到對家那段往桌心靠的牌牆)。 */
const RIVER_WIDE_COLS = 11;
const RIVER_LAYER = 18 + RIVER_WIDE_COLS + (RIVER_WIDE_COLS - RIVER_COLS);
export const WALL_STACKS_PER_SIDE = 18;
const WALL_V = 30.2;
/** 對家的牌牆往桌心靠一點:視線壓低時才不會擋住它後面(對家門前)的副露。 */
const WALL_V_FAR = 28.6;
/** 手牌/副露列:v 方向的內緣、中心、外緣。 */
const BAND_IN = 33.6;
const BAND_OUT = BAND_IN + ROW_PITCH;
const BAND_V = (BAND_IN + BAND_OUT) / 2;
const HAND_LEFT = -27.5;
const MELD_RIGHT = 34.2;
const MELD_GAP = 0.4;
const DRAW_GAP = 1.0;
const FLOWER_U0 = 10.3;
const FLOWER_COLS = 4;
/** 絨布半邊長(桌框從這裡往外)。 */
export const TABLE_HALF = 38.6;
export const RIM_WIDTH = 2.6;
/** 現行棄牌稍微浮起。 */
const LIVE_LIFT = 0.3;

const HALF_PI = Math.PI / 2;
const COS = [1, 0, -1, 0];
const SIN = [0, 1, 0, -1];

/** seat 相對於 viewSeat 的位置:0 下、1 右、2 上、3 左。 */
export function relSeat(seat: number, viewSeat: number): number {
  return (((seat - viewSeat) % 4) + 4) % 4;
}

/** 座位座標 → 世界座標。 */
export function seatToWorld(r: number, u: number, y: number, v: number): Vec3 {
  const c = COS[r];
  const s = SIN[r];
  // +0 消掉 -0
  return [u * c + v * s + 0, y, -u * s + v * c + 0];
}

type Pose = 'stand' | 'up' | 'down';

/** 姿勢 + 繞鉛直軸的角度 → XYZ Euler。 */
function poseRotation(pose: Pose, phi: number): Vec3 {
  if (pose === 'stand') return [0, phi, 0];
  if (pose === 'up') return [-HALF_PI, 0, phi];
  return [HALF_PI, 0, -phi];
}

function poseY(pose: Pose, layer = 0): number {
  return pose === 'stand' ? TILE_H / 2 : TILE_D / 2 + layer * TILE_D;
}

interface Slot {
  u: number;
  v: number;
  pose: Pose;
  layer?: number;
  /** 橫放(繞鉛直軸多轉 90°)。 */
  sideways?: boolean;
  lift?: number;
}

function place(
  key: string,
  tile: Tile,
  kind: PlacementKind,
  seat: Seat | null,
  r: number,
  slot: Slot,
): Placement {
  const phi = r * HALF_PI + (slot.sideways ? HALF_PI : 0);
  const y = poseY(slot.pose, slot.layer ?? 0) + (slot.lift ?? 0);
  return {
    key,
    tile,
    kind,
    seat,
    position: seatToWorld(r, slot.u, y, slot.v),
    rotation: poseRotation(slot.pose, phi),
    faceUp: slot.pose !== 'down',
  };
}

// ── 牌牆 ────────────────────────────────────────────────────────────────

/** 一局中「槓」的次數(每次都會從牌尾補一張)。 */
function kongCount(melds: Meld[][]): number {
  let n = 0;
  for (const ms of melds) for (const m of ms) if (m.type !== 'chi' && m.type !== 'pong') n++;
  return n;
}

/**
 * 由狀態推算牌頭、牌尾各拿走幾張。
 * 狀態只有 wallCount,牌尾張數 = 花牌數 + 槓數 − 「已亮花/已槓但還沒補牌」的數量。
 */
export function wallConsumption(t: TableState): { head: number; tail: number } {
  const total = WALL_STACKS_PER_SIDE * 4 * 2;
  const consumed = Math.max(0, Math.min(total, total - t.wallCount));
  let tail = kongCount(t.melds);
  for (const f of t.flowers) tail += f.length;
  if (t.phase === 'playing') {
    for (let s = 0; s < 4; s++) {
      const n = t.hands[s].length + 3 * t.melds[s].length;
      if (n === 15) tail -= 1; // 亮了花還沒補
      else if (n === 16 && t.turn === s && t.lastDraw === null) tail -= 1; // 輪到他卻少一張:槓了(或摸牌後亮花)還沒補
    }
  }
  tail = Math.max(0, Math.min(consumed, tail));
  return { head: consumed - tail, tail };
}

/** 開門位置(環上的第幾墩),由莊家與骰子決定,一局內固定。 */
function wallBreak(t: TableState): number {
  const sum = t.dice[0] + t.dice[1] + t.dice[2];
  const side = (((t.dealer + sum - 1) % 4) + 4) % 4;
  // 環的順序是順時針:座位 0 → 3 → 2 → 1
  return ((4 - side) % 4) * WALL_STACKS_PER_SIDE + (sum % WALL_STACKS_PER_SIDE);
}

function wallPlacements(t: TableState, viewSeat: Seat, out: Placement[]): void {
  const stacks = WALL_STACKS_PER_SIDE * 4;
  const { head, tail } = wallConsumption(t);
  const b0 = wallBreak(t);
  for (let s = 0; s < stacks; s++) {
    for (let layer = 1; layer >= 0; layer--) {
      // 牌頭順序:每墩先上後下;牌尾順序:從最後一墩往回,同樣先上後下。
      const headOrder = s * 2 + (1 - layer);
      const tailOrder = (stacks - 1 - s) * 2 + (1 - layer);
      if (headOrder < head || tailOrder < tail) continue;
      const ring = (b0 + s) % stacks;
      const seat = ((4 - Math.floor(ring / WALL_STACKS_PER_SIDE)) % 4) as Seat;
      const k = ring % WALL_STACKS_PER_SIDE;
      const u = ((WALL_STACKS_PER_SIDE - 1) / 2 - k) * PITCH;
      const r = relSeat(seat, viewSeat);
      out.push(
        place(`w-${s * 2 + (1 - layer)}`, HIDDEN, 'wall', null, r, {
          u,
          v: r === 2 ? WALL_V_FAR : WALL_V,
          pose: 'down',
          layer,
        }),
      );
    }
  }
}

// ── 棄牌河 ──────────────────────────────────────────────────────────────

/** 第 i 張棄牌的格子:前 3 列各 6 張,第 4 列往右延伸到 11 張,再滿就接在第 3 列右邊。 */
function riverSlot(i: number): { row: number; col: number; layer: number } {
  const layer = Math.floor(i / RIVER_LAYER);
  const j = i % RIVER_LAYER;
  if (j < 18) return { row: Math.floor(j / RIVER_COLS), col: j % RIVER_COLS, layer };
  if (j < 18 + RIVER_WIDE_COLS) return { row: 3, col: j - 18, layer };
  return { row: 2, col: RIVER_COLS + (j - 18 - RIVER_WIDE_COLS), layer };
}

function riverPlacements(t: TableState, seat: Seat, r: number, out: Placement[]): void {
  const river = t.discards[seat];
  const liveIndex = t.lastDiscard?.seat === seat ? river.length - 1 : -1;
  river.forEach((tile, i) => {
    const { row, col, layer } = riverSlot(i);
    const p = place(`d-${seat}-${i}`, tile, 'discard', seat, r, {
      u: (col - (RIVER_COLS - 1) / 2) * PITCH,
      v: RIVER_V0 + TILE_H / 2 + row * ROW_PITCH,
      pose: 'up',
      layer,
      lift: i === liveIndex ? LIVE_LIFT : 0,
    });
    if (i === liveIndex) p.live = true;
    out.push(p);
  });
}

// ── 花牌 ────────────────────────────────────────────────────────────────

function flowerPlacements(t: TableState, seat: Seat, r: number, out: Placement[]): void {
  t.flowers[seat].forEach((tile, i) => {
    const col = i % FLOWER_COLS;
    const row = Math.floor(i / FLOWER_COLS) % 2;
    const layer = Math.floor(i / (FLOWER_COLS * 2));
    out.push(
      place(`f-${seat}-${i}`, tile, 'flower', seat, r, {
        u: FLOWER_U0 + TILE_W / 2 + col * PITCH,
        v: RIVER_V0 + TILE_H / 2 + row * ROW_PITCH,
        pose: 'up',
        layer,
      }),
    );
  });
}

// ── 副露 ────────────────────────────────────────────────────────────────

interface MeldTileSpec {
  tile: Tile;
  sideways: boolean;
  faceUp: boolean;
  claimed: boolean;
  /** 疊在第幾張底牌上;-1 表示自己就是底牌。 */
  stackOn: number;
}

/**
 * 一組副露要怎麼擺。底牌 3 張排成一列(吃碰槓拿進來的那張橫放,位置代表來源:
 * 上家在左、對家在中、下家在右);槓的第 4 張疊在橫放那張(暗槓疊在中間那張)上面。
 * 暗槓左右兩張蓋著。
 */
export function meldSpec(m: Meld, seat: Seat): MeldTileSpec[] {
  const known = (tile: Tile) => tile !== HIDDEN;
  if (m.type === 'concealedKong') {
    const base = m.tiles.slice(0, 3).map<MeldTileSpec>((tile, i) => ({
      tile,
      sideways: false,
      faceUp: i === 1 && known(tile),
      claimed: false,
      stackOn: -1,
    }));
    const top = m.tiles[3] ?? HIDDEN;
    return [...base, { tile: top, sideways: false, faceUp: known(top), claimed: false, stackOn: 1 }];
  }
  const rest = [...m.tiles];
  let side = -1;
  if (m.claimed !== null && m.from !== null) {
    const ci = rest.indexOf(m.claimed);
    if (ci >= 0) rest.splice(ci, 1);
    const rel = relSeat(m.from, seat); // 1 下家、2 對家、3 上家
    side = rel === 3 ? 0 : rel === 2 ? 1 : 2;
  }
  const extra = m.type === 'kong' || m.type === 'addedKong' ? rest.splice(rest.length - 1, 1) : [];
  const base: MeldTileSpec[] = rest.map((tile) => ({
    tile,
    sideways: false,
    faceUp: true,
    claimed: false,
    stackOn: -1,
  }));
  if (side >= 0 && m.claimed !== null) {
    side = Math.min(side, base.length);
    base.splice(side, 0, { tile: m.claimed, sideways: true, faceUp: true, claimed: true, stackOn: -1 });
  }
  const stackOn = side >= 0 ? side : Math.min(1, base.length - 1);
  for (const tile of extra) {
    base.push({ tile, sideways: side >= 0, faceUp: true, claimed: false, stackOn });
  }
  return base;
}

function meldWidth(spec: MeldTileSpec[]): number {
  let w = 0;
  for (const s of spec) if (s.stackOn < 0) w += s.sideways ? SIDE_PITCH : PITCH;
  return w;
}

/** 回傳副露區最左緣的 u。第一組在最右邊,之後往左排。 */
function meldPlacements(t: TableState, seat: Seat, r: number, out: Placement[]): number {
  let right = MELD_RIGHT;
  t.melds[seat].forEach((m, mi) => {
    const spec = meldSpec(m, seat);
    const left = right - meldWidth(spec);
    let u = left;
    const centers: { u: number; v: number }[] = [];
    spec.forEach((s, i) => {
      let cu: number;
      let cv: number;
      let layer = 0;
      if (s.stackOn >= 0) {
        cu = centers[s.stackOn].u;
        cv = centers[s.stackOn].v;
        layer = 1;
      } else {
        const w = s.sideways ? SIDE_PITCH : PITCH;
        cu = u + w / 2;
        // 橫放的牌靠玩家那一側對齊
        cv = s.sideways ? BAND_OUT - 0.06 - TILE_W / 2 : BAND_V;
        u += w;
      }
      centers.push({ u: cu, v: cv });
      const p = place(`m-${seat}-${mi}-${i}`, s.tile, 'meld', seat, r, {
        u: cu,
        v: cv,
        pose: s.faceUp ? 'up' : 'down',
        layer,
        sideways: s.sideways,
      });
      if (s.claimed) p.claimed = true;
      out.push(p);
    });
    right = left - MELD_GAP;
  });
  return right;
}

// ── 手牌 ────────────────────────────────────────────────────────────────

function handPlacements(
  t: TableState,
  seat: Seat,
  r: number,
  meldLeft: number,
  out: Placement[],
): void {
  const hand = t.hands[seat];
  if (hand.length === 0) return;
  const ended = t.phase === 'ended';
  const hasDraw = !ended && t.lastDraw?.seat === seat && hand.length > 1;
  const width = hand.length * PITCH + (hasDraw ? DRAW_GAP : 0);
  const left = Math.min(HAND_LEFT, meldLeft - 0.2 - width);
  const pose: Pose = ended ? 'up' : 'stand';
  const n = hasDraw ? hand.length - 1 : hand.length;
  // 看得到的手牌是排序過的;摸進來的那張要從列中挑出來另外放。
  let drawIndex = -1;
  if (hasDraw) {
    drawIndex = hand.lastIndexOf(t.lastDraw!.tile);
    if (drawIndex < 0) drawIndex = hand.length - 1;
  }
  let slot = 0;
  hand.forEach((tile, i) => {
    if (i === drawIndex) return;
    out.push(
      place(`h-${seat}-${slot}`, tile, 'hand', seat, r, {
        u: left + TILE_W / 2 + slot * PITCH,
        v: BAND_V,
        pose,
      }),
    );
    slot++;
  });
  if (hasDraw) {
    out.push(
      place(`h-${seat}-draw`, hand[drawIndex], 'draw', seat, r, {
        u: left + TILE_W / 2 + n * PITCH + DRAW_GAP,
        v: BAND_V,
        pose,
      }),
    );
  }
}

// ── 對外 ────────────────────────────────────────────────────────────────

/**
 * 整桌的牌要擺在哪裡。viewSeat 在畫面下方;對局中不擺 viewSeat 自己的暗牌
 * (由 DOM 手牌列負責),結束後四家都攤開。
 */
export function layoutTable(t: TableState, viewSeat: Seat): Placement[] {
  const out: Placement[] = [];
  wallPlacements(t, viewSeat, out);
  for (let s = 0; s < 4; s++) {
    const seat = s as Seat;
    const r = relSeat(seat, viewSeat);
    riverPlacements(t, seat, r, out);
    flowerPlacements(t, seat, r, out);
    const meldLeft = meldPlacements(t, seat, r, out);
    if (seat !== viewSeat || t.phase === 'ended') handPlacements(t, seat, r, meldLeft, out);
  }
  return out;
}

/** 某座位「手牌區」的代表位置:新出現的棄牌、副露、花牌從這裡飛出來。 */
export function handAnchor(seat: Seat, viewSeat: Seat): { position: Vec3; rotation: Vec3 } {
  const r = relSeat(seat, viewSeat);
  if (r === 0) {
    // 自己的手牌在 DOM 手牌列:從桌緣外、畫面下方飛進來
    return { position: seatToWorld(0, 0, TILE_H, TABLE_HALF + 6), rotation: poseRotation('up', 0) };
  }
  return {
    position: seatToWorld(r, -4, TILE_H / 2 + 0.6, BAND_V),
    rotation: poseRotation('stand', r * HALF_PI),
  };
}

/** 某座位面前那段牌牆的中央(發牌動畫的起點)。 */
export function wallAnchor(seat: Seat, viewSeat: Seat): { position: Vec3; rotation: Vec3 } {
  const r = relSeat(seat, viewSeat);
  return {
    position: seatToWorld(r, 0, TILE_D * 1.5, r === 2 ? WALL_V_FAR : WALL_V),
    rotation: poseRotation('down', r * HALF_PI),
  };
}

/**
 * 各家名牌:平放在絨布上,棄牌河第 4 列的左邊、牌牆內側(座位座標的中心點)。
 * 這一格不會有牌:第 4 列只往右延伸,上家的花牌在更靠桌心的地方。
 */
export const NAME_U = -16.2;
export const NAME_V = RIVER_V0 + 3 * ROW_PITCH + 1.7;
export const NAME_W = 13;

export interface Box {
  min: Vec3;
  max: Vec3;
}

/** 一張牌的軸對齊包圍盒(所有擺法都是 90° 的倍數,所以是精確的)。 */
export function placementBox(p: Placement): Box {
  const [x, y, z] = p.rotation;
  const cx = Math.cos(x);
  const sx = Math.sin(x);
  const cy = Math.cos(y);
  const sy = Math.sin(y);
  const cz = Math.cos(z);
  const sz = Math.sin(z);
  // R = Rx · Ry · Rz
  const m = [
    [cy * cz, -cy * sz, sy],
    [sx * sy * cz + cx * sz, -sx * sy * sz + cx * cz, -sx * cy],
    [-cx * sy * cz + sx * sz, cx * sy * sz + sx * cz, cx * cy],
  ];
  const h = [TILE_W / 2, TILE_H / 2, TILE_D / 2];
  const min: Vec3 = [0, 0, 0];
  const max: Vec3 = [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    const e = Math.abs(m[i][0]) * h[0] + Math.abs(m[i][1]) * h[1] + Math.abs(m[i][2]) * h[2];
    min[i] = p.position[i] - e;
    max[i] = p.position[i] + e;
  }
  return { min, max };
}
