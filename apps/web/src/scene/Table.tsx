/**
 * 牌桌本體:絨布、木框、燈光、相機、中央方位盤、名牌、現行棄牌的光暈。
 */
import { useThree } from '@react-three/fiber';
import { useEffect, useLayoutEffect, useMemo } from 'react';
import {
  AdditiveBlending,
  CanvasTexture,
  ExtrudeGeometry,
  Path,
  PerspectiveCamera,
  RepeatWrapping,
  SRGBColorSpace,
  Shape,
} from 'three';
import { DEAD_WALL, seatWind } from '@mj/rules';
import type { Seat, TableState } from '@mj/rules';
import { fitCamera } from './camera';
import { NAME_U, NAME_V, NAME_W, PLATE_HALF, RIM_WIDTH, TABLE_HALF, TILE_H, TILE_W, relSeat, seatToWorld } from './layout';
import type { Placement } from './layout';
import {
  NAME_PX_H,
  NAME_PX_W,
  PLATE_PX,
  buildFeltCanvas,
  buildGlowCanvas,
  buildWoodCanvas,
  drawNameTag,
  drawPlate,
} from './textures';

const HALF_PI = Math.PI / 2;
const RIM_TOP = 1.1;

function roundedRect(target: Shape | Path, half: number, r: number): void {
  target.moveTo(-half + r, -half);
  target.lineTo(half - r, -half);
  target.absarc(half - r, -half + r, r, -HALF_PI, 0, false);
  target.lineTo(half, half - r);
  target.absarc(half - r, half - r, r, 0, HALF_PI, false);
  target.lineTo(-half + r, half);
  target.absarc(-half + r, half - r, r, HALF_PI, Math.PI, false);
  target.lineTo(-half, -half + r);
  target.absarc(-half + r, -half + r, r, Math.PI, Math.PI * 1.5, false);
}

/** 依畫面長寬比擺相機。 */
export function CameraRig() {
  const camera = useThree((s) => s.camera);
  const width = useThree((s) => s.size.width);
  const height = useThree((s) => s.size.height);
  const invalidate = useThree((s) => s.invalidate);
  useLayoutEffect(() => {
    if (!(camera instanceof PerspectiveCamera) || width <= 0 || height <= 0) return;
    const aspect = width / height;
    const fit = fitCamera(aspect);
    camera.fov = fit.fov;
    camera.aspect = aspect;
    camera.near = fit.near;
    camera.far = fit.far;
    camera.position.set(fit.position[0], fit.position[1], fit.position[2]);
    camera.lookAt(fit.target[0], fit.target[1], fit.target[2]);
    camera.updateProjectionMatrix();
    invalidate();
  }, [camera, width, height, invalidate]);
  return null;
}

export function Lights({ lowEnd }: { lowEnd: boolean }) {
  const map = lowEnd ? 1024 : 2048;
  const range = TABLE_HALF + RIM_WIDTH + 4;
  return (
    <>
      <ambientLight intensity={1.15} />
      <hemisphereLight args={['#fff6e4', '#27403c', 0.75]} />
      <directionalLight
        position={[-34, 96, 46]}
        intensity={1.75}
        castShadow
        shadow-mapSize-width={map}
        shadow-mapSize-height={map}
        shadow-bias={-0.0004}
        shadow-normalBias={0.06}
        shadow-radius={3}
      >
        <orthographicCamera attach="shadow-camera" args={[-range, range, range, -range, 20, 220]} />
      </directionalLight>
    </>
  );
}

export function TableBase() {
  const res = useMemo(() => {
    const felt = new CanvasTexture(buildFeltCanvas());
    felt.colorSpace = SRGBColorSpace;
    felt.wrapS = felt.wrapT = RepeatWrapping;
    felt.repeat.set(5, 5);

    const wood = new CanvasTexture(buildWoodCanvas());
    wood.colorSpace = SRGBColorSpace;
    wood.wrapS = wood.wrapT = RepeatWrapping;
    // ExtrudeGeometry 的 UV 就是形狀座標(世界單位)
    wood.repeat.set(1 / 42, 1 / 10);

    const outer = new Shape();
    roundedRect(outer, TABLE_HALF + RIM_WIDTH, 3.2);
    const hole = new Path();
    roundedRect(hole, TABLE_HALF, 0.6);
    outer.holes.push(hole);
    const rim = new ExtrudeGeometry(outer, {
      depth: RIM_TOP + 0.5 - 0.4,
      bevelEnabled: true,
      bevelThickness: 0.2,
      bevelSize: 0.2,
      bevelSegments: 3,
      curveSegments: 8,
    });
    rim.rotateX(-HALF_PI);
    rim.translate(0, -0.3, 0);
    return { felt, wood, rim };
  }, []);

  useEffect(
    () => () => {
      res.felt.dispose();
      res.wood.dispose();
      res.rim.dispose();
    },
    [res],
  );

  const feltSize = (TABLE_HALF + 0.6) * 2;
  return (
    <>
      <mesh rotation={[-HALF_PI, 0, 0]} receiveShadow>
        <planeGeometry args={[feltSize, feltSize]} />
        <meshStandardMaterial map={res.felt} roughness={0.95} metalness={0} />
      </mesh>
      <mesh geometry={res.rim} castShadow receiveShadow>
        <meshStandardMaterial map={res.wood} roughness={0.55} metalness={0} />
      </mesh>
    </>
  );
}

/** 中央方位盤。 */
export function InfoPlate({ table, viewSeat }: { table: TableState | null; viewSeat: Seat }) {
  const invalidate = useThree((s) => s.invalidate);
  const res = useMemo(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = PLATE_PX;
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    texture.anisotropy = 4;
    return { canvas, texture };
  }, []);
  useEffect(() => () => res.texture.dispose(), [res]);

  const idle = table === null;
  const dealer = table ? relSeat(table.dealer, viewSeat) : 0;
  const turn = table && table.turn !== null ? relSeat(table.turn, viewSeat) : null;
  const roundWind = table?.roundWind ?? 0;
  const remaining = table ? Math.max(0, table.wallCount - DEAD_WALL) : 0;
  const tableDealer = table?.dealer ?? 0;

  useLayoutEffect(() => {
    const winds = [0, 1, 2, 3].map((r) => seatWind(((viewSeat + r) % 4) as Seat, tableDealer as Seat));
    drawPlate(res.canvas, { winds, dealer, turn, roundWind, remaining, idle });
    res.texture.needsUpdate = true;
    invalidate();
  }, [res, idle, dealer, turn, roundWind, remaining, tableDealer, viewSeat, invalidate]);

  return (
    <mesh rotation={[-HALF_PI, 0, 0]} position={[0, 0.05, 0]} receiveShadow>
      <planeGeometry args={[PLATE_HALF * 2, PLATE_HALF * 2]} />
      <meshStandardMaterial map={res.texture} transparent alphaTest={0.02} roughness={0.7} metalness={0} />
    </mesh>
  );
}

const NAME_H = (NAME_W * NAME_PX_H) / NAME_PX_W;

function NameTag({ name, r, active }: { name: string; r: number; active: boolean }) {
  const invalidate = useThree((s) => s.invalidate);
  const res = useMemo(() => {
    const canvas = document.createElement('canvas');
    canvas.width = NAME_PX_W;
    canvas.height = NAME_PX_H;
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    texture.anisotropy = 4;
    return { canvas, texture };
  }, []);
  useEffect(() => () => res.texture.dispose(), [res]);
  useLayoutEffect(() => {
    drawNameTag(res.canvas, name, active);
    res.texture.needsUpdate = true;
    invalidate();
  }, [res, name, active, invalidate]);

  // 對家的名字正對著自己(不倒過來);左右兩家的字腳朝各自的座位
  const phi = r === 2 ? 0 : r * HALF_PI;
  return (
    <mesh position={seatToWorld(r, NAME_U, 0.04, NAME_V)} rotation={[-HALF_PI, 0, phi]} renderOrder={1}>
      <planeGeometry args={[NAME_W, NAME_H]} />
      <meshBasicMaterial map={res.texture} transparent depthWrite={false} toneMapped={false} />
    </mesh>
  );
}

export function NameTags({ names, table, viewSeat }: { names?: string[]; table: TableState | null; viewSeat: Seat }) {
  if (!names) return null;
  return (
    <>
      {[0, 1, 2, 3].map((seat) => {
        const name = names[seat];
        if (!name) return null;
        return <NameTag key={seat} name={name} r={relSeat(seat, viewSeat)} active={table?.turn === seat} />;
      })}
    </>
  );
}

/** 現行棄牌底下的光暈(牌本身另外有染色與浮起)。 */
export function LiveGlow({ placements }: { placements: Placement[] }) {
  const texture = useMemo(() => {
    const t = new CanvasTexture(buildGlowCanvas());
    t.colorSpace = SRGBColorSpace;
    return t;
  }, []);
  useEffect(() => () => texture.dispose(), [texture]);
  const live = placements.find((p) => p.live);
  if (!live) return null;
  return (
    <mesh
      position={[live.position[0], 0.03 + (live.position[1] > 2 ? live.position[1] - 1.4 : 0), live.position[2]]}
      rotation={[-HALF_PI, 0, live.rotation[2]]}
    >
      <planeGeometry args={[TILE_W + 3.2, TILE_H + 3.2]} />
      <meshBasicMaterial map={texture} transparent depthWrite={false} blending={AdditiveBlending} toneMapped={false} />
    </mesh>
  );
}
