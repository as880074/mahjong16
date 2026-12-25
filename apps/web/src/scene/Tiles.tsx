/**
 * 所有的牌:兩個 InstancedMesh(牌身、牌面/牌背)共用同一組矩陣,總共兩次繪製。
 * 牌面用圖集 + 每個 instance 的 UV 位移(aCell)。
 *
 * 動畫:每次 placements 換新,就替每個 key 記下「從目前畫面上的姿勢 → 新的目標姿勢」。
 * 每一格的目標都來自最新狀態;動畫只是過場,被打斷或跳過都不影響最後的位置。
 */
import { useFrame, useThree } from '@react-three/fiber';
import { fpsProbe } from './fpsProbe';
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import {
  CanvasTexture,
  Color,
  DynamicDrawUsage,
  Euler,
  InstancedBufferAttribute,
  InstancedMesh,
  LinearMipmapLinearFilter,
  Matrix4,
  MeshStandardMaterial,
  Quaternion,
  SRGBColorSpace,
  Vector2,
  Vector3,
} from 'three';
import type { Seat } from '@mj/rules';
import { TILE_D, handAnchor, wallAnchor } from './layout';
import type { Placement, Vec3 } from './layout';
import { ATLAS_COLS, ATLAS_ROWS, CELL_BACK, CELL_BLANK, buildAtlasCanvas, cellOffset } from './textures';
import { buildTileGeometries } from './tileGeometry';
import { clearTileFaceCache, tileFacesReady } from './tileFace';

/** 一副牌 144 張;多留一點給不合常理的狀態。 */
const CAPACITY = 176;

interface Visual {
  tile: number;
  live: boolean;
  fromP: Vector3;
  fromQ: Quaternion;
  toP: Vector3;
  toQ: Quaternion;
  start: number;
  duration: number;
  /** 飛行途中拱起的高度。 */
  arc: number;
}

const tmpEuler = new Euler();

function quatOf(rotation: Vec3, out: Quaternion): Quaternion {
  return out.setFromEuler(tmpEuler.set(rotation[0], rotation[1], rotation[2], 'XYZ'));
}

function ease(t: number): number {
  const u = 1 - t;
  return 1 - u * u * u;
}

/** 目前時間下這張牌的姿勢;回傳是否還在動。 */
function sample(v: Visual, now: number, p: Vector3, q: Quaternion): boolean {
  const raw = v.duration <= 0 ? 1 : (now - v.start) / v.duration;
  if (raw >= 1) {
    p.copy(v.toP);
    q.copy(v.toQ);
    return false;
  }
  if (raw <= 0) {
    p.copy(v.fromP);
    q.copy(v.fromQ);
    return true;
  }
  const t = ease(raw);
  p.lerpVectors(v.fromP, v.toP, t);
  p.y += Math.sin(Math.PI * raw) * v.arc;
  q.slerpQuaternions(v.fromQ, v.toQ, t);
  return true;
}

interface Origin {
  position: Vec3;
  rotation: Vec3;
}

/** 新出現的牌從哪裡來、花多久。回傳 null 表示直接出現。 */
function spawnPlan(
  next: Placement[],
  prev: Map<string, Placement>,
  viewSeat: Seat,
): Map<string, { from: Origin; delay: number; duration: number; arc: number }> {
  const plan = new Map<string, { from: Origin; delay: number; duration: number; arc: number }>();
  const nextKeys = new Set(next.map((p) => p.key));
  const removedWall: Placement[] = [];
  const removedDraw = new Map<number, Placement>();
  let prevLive: Placement | null = null;
  for (const p of prev.values()) {
    if (p.live) prevLive = p;
    if (nextKeys.has(p.key)) continue;
    if (p.kind === 'wall') removedWall.push(p);
    else if (p.kind === 'draw' && p.seat !== null) removedDraw.set(p.seat, p);
  }
  let wallCursor = 0;
  let dealt = 0;
  for (const p of next) {
    if (prev.has(p.key) || p.kind === 'wall' || p.seat === null) continue;
    const seat = p.seat;
    const fromHand = (): Origin => {
      const d = removedDraw.get(seat);
      if (d) {
        removedDraw.delete(seat);
        return d;
      }
      return handAnchor(seat, viewSeat);
    };
    if (p.kind === 'hand' || p.kind === 'draw') {
      const d = removedDraw.get(seat);
      if (d) {
        // 摸進來的牌併入手牌
        removedDraw.delete(seat);
        plan.set(p.key, { from: d, delay: 0, duration: 260, arc: 0 });
      } else if (removedWall.length > 0) {
        const w = removedWall[wallCursor++ % removedWall.length];
        plan.set(p.key, { from: w, delay: Math.min(dealt++ * 9, 500), duration: 360, arc: 2.5 });
      } else if (seat === viewSeat) {
        plan.set(p.key, { from: handAnchor(seat, viewSeat), delay: 0, duration: 320, arc: 0 });
      } else {
        plan.set(p.key, { from: wallAnchor(seat, viewSeat), delay: 0, duration: 340, arc: 2.5 });
      }
    } else if (p.kind === 'discard') {
      plan.set(p.key, { from: fromHand(), delay: 0, duration: 300, arc: 3 });
    } else if (p.kind === 'flower') {
      plan.set(p.key, { from: fromHand(), delay: 0, duration: 340, arc: 3 });
    } else if (p.kind === 'meld') {
      const from = p.claimed && prevLive ? prevLive : handAnchor(seat, viewSeat);
      plan.set(p.key, { from, delay: 0, duration: 340, arc: p.claimed ? 2 : 1 });
    }
  }
  return plan;
}

export interface TilesProps {
  placements: Placement[];
  viewSeat: Seat;
  animate: boolean;
  /** 低階裝置:陰影貼圖與各向異性過濾調低。 */
  lowEnd: boolean;
}

export function Tiles({ placements, viewSeat, animate, lowEnd }: TilesProps) {
  const invalidate = useThree((s) => s.invalidate);
  const gl = useThree((s) => s.gl);

  const res = useMemo(() => {
    const { body, caps } = buildTileGeometries();
    const cells = new InstancedBufferAttribute(new Float32Array(CAPACITY * 2), 2);
    cells.setUsage(DynamicDrawUsage);
    caps.setAttribute('aCell', cells);

    const atlas = new CanvasTexture(buildAtlasCanvas());
    atlas.colorSpace = SRGBColorSpace;
    atlas.generateMipmaps = true;
    atlas.minFilter = LinearMipmapLinearFilter;

    const bodyMat = new MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0 });
    const capMat = new MeshStandardMaterial({ map: atlas, roughness: 0.42, metalness: 0 });
    const back = cellOffset(CELL_BACK);
    const backCell = { value: new Vector2(back[0], back[1]) };
    capMat.onBeforeCompile = (shader) => {
      shader.uniforms.uBackCell = backCell;
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          '#include <common>\nattribute vec2 aCell;\nattribute float aSel;\nuniform vec2 uBackCell;',
        )
        .replace(
          '#include <uv_vertex>',
          `#include <uv_vertex>\n\tvMapUv = uv * vec2(${(1 / ATLAS_COLS).toFixed(6)}, ${(1 / ATLAS_ROWS).toFixed(6)}) + mix(aCell, uBackCell, aSel);`,
        );
    };
    capMat.customProgramCacheKey = () => 'mj-tile-caps';
    return { body, caps, cells, atlas, bodyMat, capMat };
  }, []);

  useEffect(() => {
    res.atlas.anisotropy = Math.min(lowEnd ? 4 : 8, gl.capabilities.getMaxAnisotropy());
    res.atlas.needsUpdate = true;
  }, [res, gl, lowEnd]);

  // 字體晚到:重畫牌面圖集
  useEffect(() => {
    let alive = true;
    const loading = typeof document !== 'undefined' && document.fonts?.status === 'loading';
    void tileFacesReady().then(() => {
      if (!alive || !loading) return;
      clearTileFaceCache();
      res.atlas.image = buildAtlasCanvas();
      res.atlas.needsUpdate = true;
      invalidate();
    });
    return () => {
      alive = false;
    };
  }, [res, invalidate]);

  useEffect(
    () => () => {
      res.body.dispose();
      res.caps.dispose();
      res.atlas.dispose();
      res.bodyMat.dispose();
      res.capMat.dispose();
    },
    [res],
  );

  const bodyRef = useRef<InstancedMesh>(null);
  const capsRef = useRef<InstancedMesh>(null);
  const visuals = useRef(new Map<string, Visual>());
  const prevTargets = useRef(new Map<string, Placement>());
  const prevViewSeat = useRef<Seat>(viewSeat);
  const dirty = useRef(true);

  useLayoutEffect(() => {
    const now = performance.now();
    const old = visuals.current;
    const prev = prevTargets.current;
    // 第一次有牌、換視角、或關閉動畫:全部直接到位
    const jump = !animate || prev.size === 0 || prevViewSeat.current !== viewSeat;
    const plan = jump ? null : spawnPlan(placements, prev, viewSeat);
    const next = new Map<string, Visual>();
    const p = new Vector3();
    const q = new Quaternion();
    for (const pl of placements.slice(0, CAPACITY)) {
      const toP = new Vector3(pl.position[0], pl.position[1], pl.position[2]);
      const toQ = quatOf(pl.rotation, new Quaternion());
      const v: Visual = {
        tile: pl.tile,
        live: pl.live === true,
        fromP: toP,
        fromQ: toQ,
        toP,
        toQ,
        start: now,
        duration: 0,
        arc: 0,
      };
      const had = old.get(pl.key);
      if (!jump && had) {
        const moving = sample(had, now, p, q);
        const same = !moving && p.distanceToSquared(toP) < 1e-8 && Math.abs(q.dot(toQ)) > 1 - 1e-8;
        if (!same) {
          v.fromP = p.clone();
          v.fromQ = q.clone();
          v.duration = 300;
          // 攤牌、翻面時稍微抬起來,才不會穿過桌面
          v.arc = Math.abs(q.dot(toQ)) < 0.98 ? TILE_D * 0.9 : 0;
        }
      } else if (plan) {
        const s = plan.get(pl.key);
        if (s) {
          v.fromP = new Vector3(s.from.position[0], s.from.position[1], s.from.position[2]);
          v.fromQ = quatOf(s.from.rotation, new Quaternion());
          v.start = now + s.delay;
          v.duration = s.duration;
          v.arc = s.arc;
        }
      }
      next.set(pl.key, v);
    }
    visuals.current = next;
    prevTargets.current = new Map(placements.map((pl) => [pl.key, pl]));
    prevViewSeat.current = viewSeat;
    dirty.current = true;
    invalidate();
  }, [placements, viewSeat, animate, invalidate]);

  const scratch = useMemo(
    () => ({
      p: new Vector3(),
      q: new Quaternion(),
      s: new Vector3(1, 1, 1),
      m: new Matrix4(),
      white: new Color(1, 1, 1),
      liveTint: new Color(1, 0.9, 0.62),
    }),
    [],
  );

  useFrame(() => {
    const body = bodyRef.current;
    const caps = capsRef.current;
    if (!body || !caps || !dirty.current) return;
    const now = performance.now();
    const { p, q, s, m, white, liveTint } = scratch;
    const cells = res.cells.array as Float32Array;
    let i = 0;
    let moving = false;
    for (const v of visuals.current.values()) {
      if (sample(v, now, p, q)) moving = true;
      m.compose(p, q, s);
      body.setMatrixAt(i, m);
      caps.setMatrixAt(i, m);
      const cell = cellOffset(v.tile >= 0 && v.tile < 42 ? v.tile : CELL_BLANK);
      cells[i * 2] = cell[0];
      cells[i * 2 + 1] = cell[1];
      caps.setColorAt(i, v.live ? liveTint : white);
      body.setColorAt(i, v.live ? liveTint : white);
      i++;
    }
    body.count = i;
    caps.count = i;
    body.instanceMatrix.needsUpdate = true;
    caps.instanceMatrix.needsUpdate = true;
    if (body.instanceColor) body.instanceColor.needsUpdate = true;
    if (caps.instanceColor) caps.instanceColor.needsUpdate = true;
    res.cells.needsUpdate = true;
    dirty.current = moving;
    fpsProbe.frame(performance.now(), moving);
    if (moving) invalidate();
  });

  return (
    <>
      <instancedMesh
        ref={bodyRef}
        args={[res.body, res.bodyMat, CAPACITY]}
        castShadow
        receiveShadow
        frustumCulled={false}
      />
      <instancedMesh
        ref={capsRef}
        args={[res.caps, res.capMat, CAPACITY]}
        castShadow
        receiveShadow
        frustumCulled={false}
      />
    </>
  );
}
