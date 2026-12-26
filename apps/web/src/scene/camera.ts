/**
 * 相機取景(純函式):依畫面長寬比算出俯視相機的位置,讓整張桌子都在畫面內,
 * 而且自己門前的副露落在畫面底部保留區(DOM 手牌列)之上。
 */
import { RIM_WIDTH, TABLE_HALF, TILE_H } from './layout';

export interface CameraFit {
  position: [number, number, number];
  target: [number, number, number];
  /** 垂直視角(度)。 */
  fov: number;
  near: number;
  far: number;
}

/** 畫面底部留給手牌列的比例。 */
export const BOTTOM_RESERVE = 0.22;

const OUTER = TABLE_HALF + RIM_WIDTH;
/** 必須在畫面內的最上緣:對家立著的手牌頂端與對面絨布邊緣(桌框外緣可以稍微出鏡)。 */
const TOP_POINTS: [number, number, number][] = [
  [0, 1.1, -(TABLE_HALF + 0.8)],
  [30, TILE_H + 0.3, -36.8],
];
/** 必須在保留區之上的最下緣:自己門前副露列靠身體那一側。 */
const BOTTOM_POINTS: [number, number, number][] = [
  [35, 0, TABLE_HALF - 0.8],
  [0, 0, TABLE_HALF - 0.8],
];
/** 左右必須在畫面內。 */
const SIDE_POINTS: [number, number, number][] = [
  [OUTER, 0.9, -TABLE_HALF],
  [OUTER, 0.9, 0],
  [OUTER, 0.9, TABLE_HALF - 0.8],
];

/** 把世界座標投影成 NDC(x、y 皆 -1..1)。 */
export function projectPoint(
  fit: Pick<CameraFit, 'position' | 'target' | 'fov'>,
  aspect: number,
  p: [number, number, number],
): [number, number] {
  const [cx, cy, cz] = fit.position;
  const fx = fit.target[0] - cx;
  const fy = fit.target[1] - cy;
  const fz = fit.target[2] - cz;
  const fl = Math.hypot(fx, fy, fz);
  const f = [fx / fl, fy / fl, fz / fl];
  // 相機不歪頭:right = f × (0,1,0),up = right × f
  const rl = Math.hypot(f[2], f[0]);
  const right = [-f[2] / rl, 0, f[0] / rl];
  const up = [
    right[1] * f[2] - right[2] * f[1],
    right[2] * f[0] - right[0] * f[2],
    right[0] * f[1] - right[1] * f[0],
  ];
  const d = [p[0] - cx, p[1] - cy, p[2] - cz];
  const depth = d[0] * f[0] + d[1] * f[1] + d[2] * f[2];
  const t = Math.tan((fit.fov * Math.PI) / 360);
  const x = (d[0] * right[0] + d[1] * right[1] + d[2] * right[2]) / (depth * t * aspect);
  const y = (d[0] * up[0] + d[1] * up[1] + d[2] * up[2]) / (depth * t);
  return [x, y];
}

function elevationFor(aspect: number): number {
  // 平板(4:3)到桌機(16:9)用 47°:再高牌會變窄,再低牌面會被壓扁。
  // 更寬的畫面(手機橫向)視線再壓低,桌子在垂直方向佔得少,牌才夠大。
  const k = Math.max(0, Math.min(1, (aspect - 1.78) / (2.2 - 1.78)));
  return ((47 - 9 * k) * Math.PI) / 180;
}

export function fitCamera(aspect: number, bottomReserve = BOTTOM_RESERVE): CameraFit {
  const a = Math.max(0.3, Math.min(4, aspect || 1));
  const fov = 24;
  const e = elevationFor(a);
  const dir: [number, number, number] = [0, Math.sin(e), Math.cos(e)];
  const yTop = 0.965;
  const yBottom = -1 + 2 * bottomReserve + 0.015;
  const xMax = 0.985;

  const make = (dist: number, zt: number): CameraFit => ({
    position: [0, dir[1] * dist, zt + dir[2] * dist],
    target: [0, 0, zt],
    fov,
    near: Math.max(1, dist * 0.2),
    far: dist * 3 + 200,
  });
  const topOf = (c: CameraFit) => Math.max(...TOP_POINTS.map((p) => projectPoint(c, a, p)[1]));
  const bottomOf = (c: CameraFit) => Math.min(...BOTTOM_POINTS.map((p) => projectPoint(c, a, p)[1]));
  const sideOf = (c: CameraFit) => Math.max(...SIDE_POINTS.map((p) => Math.abs(projectPoint(c, a, p)[0])));

  /** 目標點往自己這邊移,畫面內容就往上移。 */
  const solveZt = (dist: number, ok: (c: CameraFit) => boolean, wantLargest: boolean): number => {
    let lo = -80;
    let hi = 80;
    for (let i = 0; i < 40; i++) {
      const mid = (lo + hi) / 2;
      const good = ok(make(dist, mid));
      if (wantLargest) {
        if (good) lo = mid;
        else hi = mid;
      } else if (good) hi = mid;
      else lo = mid;
    }
    return wantLargest ? lo : hi;
  };

  const tryDist = (dist: number): CameraFit | null => {
    const ztTop = solveZt(dist, (c) => topOf(c) <= yTop, true);
    const ztBottom = solveZt(dist, (c) => bottomOf(c) >= yBottom, false);
    if (ztBottom > ztTop) return null;
    const c = make(dist, (ztTop + ztBottom) / 2);
    return sideOf(c) <= xMax ? c : null;
  };

  let lo = 40;
  let hi = 1200;
  let best = tryDist(hi) ?? make(hi, 0);
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    const c = tryDist(mid);
    if (c) {
      best = c;
      hi = mid;
    } else lo = mid;
  }
  return best;
}
