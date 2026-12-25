/**
 * 開發用展示頁(/gallery.html):全牌面一覽 + 用假牌局驅動的牌桌。
 * 網址參數:seed、seat、step、full=1(牌桌佔滿視窗)、strip=1(疊一條假的手牌列)、anim=0。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { applyEvent, createTable, makeFakeGame, tileName, viewEvent } from '@mj/rules';
import type { Seat, TableState } from '@mj/rules';
import { TableScene } from './index';
import { FACE_H, FACE_W, getTileFaceCanvas, tileFacesReady } from './tileFace';

const params = new URLSearchParams(location.search);
const num = (k: string, d: number) => (params.has(k) ? Number(params.get(k)) : d);

function Face({ tile, scale }: { tile: number; scale: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const g = c.getContext('2d')!;
    g.clearRect(0, 0, c.width, c.height);
    g.imageSmoothingQuality = 'high';
    g.drawImage(getTileFaceCanvas(tile), 0, 0, c.width, c.height);
  }, [tile]);
  return (
    <canvas
      ref={ref}
      width={Math.round(FACE_W * scale)}
      height={Math.round(FACE_H * scale)}
      title={`${tile} ${tileName(tile)}`}
      style={{ borderRadius: 8 * scale + 2, boxShadow: '0 1px 3px #000a' }}
    />
  );
}

function FaceGrid() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    void tileFacesReady().then(() => setReady(true));
  }, []);
  if (!ready) return null;
  const rows = [
    [0, 1, 2, 3, 4, 5, 6, 7, 8],
    [9, 10, 11, 12, 13, 14, 15, 16, 17],
    [18, 19, 20, 21, 22, 23, 24, 25, 26],
    [27, 28, 29, 30, 31, 32, 33],
    [34, 35, 36, 37, 38, 39, 40, 41],
  ];
  return (
    <div id="faces" style={{ padding: 16, display: 'inline-block' }}>
      {[0.6, 0.2].map((scale) => (
        <div key={scale} style={{ marginBottom: 16 }}>
          {rows.map((row, i) => (
            <div key={i} style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
              {row.map((t) => (
                <Face key={t} tile={t} scale={scale} />
              ))}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

function tableAt(seed: number, seat: Seat, step: number): { table: TableState; total: number } {
  const { start, events } = makeFakeGame(seed);
  const table = createTable(start, seat);
  const n = Math.max(0, Math.min(events.length, step));
  for (let i = 0; i < n; i++) applyEvent(table, viewEvent(events[i], seat));
  return { table, total: events.length };
}

function Demo({ full }: { full: boolean }) {
  const [seed, setSeed] = useState(num('seed', 1));
  const [seat, setSeat] = useState<Seat>((num('seat', 0) % 4) as Seat);
  const [step, setStep] = useState(num('step', 1));
  const [animate, setAnimate] = useState(params.get('anim') !== '0');
  const [playing, setPlaying] = useState(false);
  const [strip, setStrip] = useState(params.get('strip') === '1');
  const [empty, setEmpty] = useState(params.get('empty') === '1');

  // 每一步都重建一個新的 TableState(不可變快照)
  const { table, total } = useMemo(() => tableAt(seed, seat, step), [seed, seat, step]);

  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => setStep((s) => (s >= total ? s : s + 1)), 450);
    return () => clearInterval(id);
  }, [playing, total]);

  useEffect(() => {
    // 給截圖腳本用
    (window as unknown as { __gallery: unknown }).__gallery = { setStep, setSeat, setSeed, setAnimate, total };
  }, [total]);

  const btn = { padding: '2px 8px' } as const;
  return (
    <div style={full ? { position: 'fixed', inset: 0 } : { position: 'relative', height: 'min(80vh, 56vw)', margin: 16 }}>
      <TableScene table={empty ? null : table} viewSeat={seat} animate={animate} names={['東家阿明', '南家小美', '西家電腦', '北家很長很長的名字']} />
      {strip && (
        <div
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: 0,
            height: '22%',
            background: 'rgba(10,16,18,0.72)',
            borderTop: '1px dashed #fff6',
            pointerEvents: 'none',
          }}
        />
      )}
      <div
        id="controls"
        style={{
          position: 'absolute',
          top: 6,
          left: 6,
          display: 'flex',
          gap: 6,
          alignItems: 'center',
          background: '#000a',
          padding: '4px 8px',
          borderRadius: 6,
          fontSize: 12,
        }}
      >
        <label>
          seed <input type="number" value={seed} onChange={(e) => setSeed(Number(e.target.value) || 1)} style={{ width: 48 }} />
        </label>
        <label>
          seat{' '}
          <select value={seat} onChange={(e) => setSeat(Number(e.target.value) as Seat)}>
            {[0, 1, 2, 3].map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <button style={btn} onClick={() => setStep(0)}>⏮</button>
        <button style={btn} onClick={() => setStep((s) => Math.max(0, s - 1))}>−</button>
        <span>
          {step}/{total} {table.phase}
        </span>
        <button style={btn} onClick={() => setStep((s) => Math.min(total, s + 1))}>+</button>
        <button style={btn} onClick={() => setStep(total)}>⏭</button>
        <button style={btn} onClick={() => setPlaying((p) => !p)}>{playing ? '暫停' : '播放'}</button>
        <label>
          <input type="checkbox" checked={animate} onChange={(e) => setAnimate(e.target.checked)} /> 動畫
        </label>
        <label>
          <input type="checkbox" checked={strip} onChange={(e) => setStrip(e.target.checked)} /> 手牌列
        </label>
        <label>
          <input type="checkbox" checked={empty} onChange={(e) => setEmpty(e.target.checked)} /> 空桌
        </label>
      </div>
    </div>
  );
}

function Gallery() {
  const full = params.get('full') === '1';
  if (full) return <Demo full />;
  return (
    <>
      <FaceGrid />
      <Demo full={false} />
    </>
  );
}

createRoot(document.getElementById('root')!).render(<Gallery />);
