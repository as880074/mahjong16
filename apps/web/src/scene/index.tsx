import { Canvas } from '@react-three/fiber';
import { useEffect, useMemo, useState } from 'react';
import type { Seat, TableState } from '@mj/rules';
import { CameraRig, InfoPlate, Lights, LiveGlow, NameTags, TableBase } from './Table';
import { Tiles } from './Tiles';
import { layoutTable } from './layout';

/**
 * 3D 牌桌(契約)。畫面是 table 的函式:傳入新的 table 就過場到新狀態。
 * 不畫自己的手牌(由 ui 的手牌列負責),其餘牌桌上的東西都在這裡。
 * 填滿有定位的父元素(position: absolute; inset: 0)。
 */
export interface TableSceneProps {
  /** null 表示還沒有牌局(只畫空桌)。每次事件後會傳入「新的物件」。 */
  table: TableState | null;
  /** 畫面下方是哪個座位。 */
  viewSeat: Seat;
  /** false 時所有變化直接跳到定位(重連重播、prefers-reduced-motion)。預設 true。 */
  animate?: boolean;
  /** 四家名字(index 為座位),畫在各家桌緣;可省略。 */
  names?: string[];
}

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(
    () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
  );
  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!mq) return;
    const on = () => setReduced(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return reduced;
}

/** 低階裝置:像素比、陰影貼圖調低。 */
function detectLowEnd(): boolean {
  if (typeof navigator === 'undefined') return false;
  const nav = navigator as Navigator & { deviceMemory?: number };
  return (nav.hardwareConcurrency ?? 8) <= 4 || (nav.deviceMemory ?? 8) <= 3;
}

const CONTAINER_STYLE = {
  position: 'absolute',
  inset: 0,
  overflow: 'hidden',
  background: 'radial-gradient(ellipse at 50% 38%, #24393c 0%, #131f24 62%, #0b1216 100%)',
} as const;

const EMPTY: never[] = [];

export function TableScene({ table, viewSeat, animate = true, names }: TableSceneProps) {
  const reduced = usePrefersReducedMotion();
  const lowEnd = useMemo(detectLowEnd, []);
  const dpr = useMemo(
    () => Math.min(typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1, lowEnd ? 1.5 : 2),
    [lowEnd],
  );
  // eventCount 也列入:就算上層不小心原地改了同一個物件,重繪時仍會重新排版
  const eventCount = table?.eventCount;
  const placements = useMemo(
    () => (table ? layoutTable(table, viewSeat) : EMPTY),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [table, viewSeat, eventCount],
  );

  return (
    <div style={CONTAINER_STYLE}>
      <Canvas
        frameloop="demand"
        shadows
        flat
        dpr={dpr}
        gl={{ antialias: true, alpha: true, powerPreference: 'high-performance' }}
        camera={{ fov: 30, near: 10, far: 800, position: [0, 150, 90] }}
        style={{ position: 'absolute', inset: 0 }}
      >
        <CameraRig />
        <Lights lowEnd={lowEnd} />
        <TableBase />
        <InfoPlate table={table} viewSeat={viewSeat} />
        <NameTags names={names} table={table} viewSeat={viewSeat} />
        <LiveGlow placements={placements} />
        <Tiles placements={placements} viewSeat={viewSeat} animate={animate && !reduced} lowEnd={lowEnd} />
      </Canvas>
    </div>
  );
}
