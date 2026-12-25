import { useEffect, useMemo, useRef, useState } from 'react';
import { tileName, waitingTiles } from '@mj/rules';
import type { TableState, Tile, TurnOptions } from '@mj/rules';
import { sound } from '../game/sound';
import { TileView, faceUrl, useFaceVersion } from './Tile';

interface HandStripProps {
  table: TableState;
  /** 可以出牌時才有值;null 表示整列鎖住。 */
  options: TurnOptions | null;
  onDiscard(tile: Tile): void;
}

interface Slot {
  tile: Tile;
  drawn: boolean;
}

/**
 * 自己的手牌列。點一下選牌(浮起),再點同一張打出(連點兩下等於直接打出);
 * 鍵盤 ←/→ 移動、Enter/空白鍵打出。
 */
export function HandStrip({ table, options, onDiscard }: HandStripProps) {
  useFaceVersion();
  const self = table.self ?? 0;
  const hand = table.hands[self];
  const drawnTile = table.lastDraw && table.lastDraw.seat === self && table.turn === self ? table.lastDraw.tile : null;

  const slots = useMemo<Slot[]>(() => {
    const rest = [...hand];
    if (drawnTile !== null) {
      const i = rest.lastIndexOf(drawnTile);
      if (i >= 0) rest.splice(i, 1);
      return [...rest.map((tile) => ({ tile, drawn: false })), { tile: drawnTile, drawn: true }];
    }
    return rest.map((tile) => ({ tile, drawn: false }));
  }, [hand, drawnTile]);

  const [sel, setSel] = useState<number | null>(null);
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const enabled = options !== null;
  const canDiscard = (tile: Tile) => enabled && options.discards.includes(tile);

  // 手牌一變(或被鎖住)就取消選取,避免選到別張。
  useEffect(() => setSel(null), [table.eventCount, enabled]);

  const press = (i: number) => {
    const slot = slots[i];
    if (!slot || !canDiscard(slot.tile)) return;
    if (sel === i) {
      onDiscard(slot.tile);
      setSel(null);
    } else {
      sound.play('select');
      setSel(i);
    }
  };

  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        const dir = e.key === 'ArrowLeft' ? -1 : 1;
        // 沒選過:從最右邊(剛摸的牌)開始。
        let i = sel === null ? (dir < 0 ? slots.length : -1) : sel;
        for (let n = 0; n < slots.length; n++) {
          i = (i + dir + slots.length) % slots.length;
          if (canDiscard(slots[i].tile)) break;
        }
        if (!canDiscard(slots[i].tile)) return;
        e.preventDefault();
        setSel(i);
        refs.current[i]?.focus();
      } else if ((e.key === 'Enter' || e.key === ' ') && sel !== null) {
        // 焦點在按鈕上時交給按鈕自己的 click,避免打兩次。
        if (target && target.tagName === 'BUTTON') return;
        e.preventDefault();
        press(sel);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // 聽牌提示:平常看現在聽什麼;輪到自己時看「打掉選的這張」之後聽什麼。
  const waits = useMemo(() => {
    const tiles = slots.map((s) => s.tile);
    // 還沒補完花(手上有花牌)時不算。
    if (tiles.some((t) => t < 0 || t > 33)) return null;
    if (tiles.length % 3 === 1) return { tiles: waitingTiles(tiles), after: false };
    if (tiles.length % 3 === 2 && sel !== null && slots[sel]) {
      const rest = [...tiles];
      rest.splice(sel, 1);
      return { tiles: waitingTiles(rest), after: true };
    }
    return null;
  }, [slots, sel]);

  return (
    <div className={`hand${enabled ? ' hand-live' : ''}`}>
      {waits && waits.tiles.length > 0 && (
        <div className="waits" role="status">
          <span className="waits-label">{waits.after ? '打這張聽' : '聽牌'}</span>
          {waits.tiles.map((t) => (
            <TileView key={t} tile={t} className="tile-xs" />
          ))}
        </div>
      )}
      <div className="hand-row" role="group" aria-label="你的手牌">
        {slots.map((slot, i) => {
          const ok = canDiscard(slot.tile);
          const selected = sel === i;
          return (
            <button
              key={i}
              ref={(el) => {
                refs.current[i] = el;
              }}
              type="button"
              className={`tile hand-tile${slot.drawn ? ' hand-drawn' : ''}${selected ? ' hand-sel' : ''}${enabled && !ok ? ' hand-no' : ''}`}
              style={{ backgroundImage: `url(${faceUrl(slot.tile)})` }}
              aria-label={`${tileName(slot.tile)}${slot.drawn ? '(剛摸進)' : ''}${selected ? ',已選取,再按一次打出' : ''}`}
              aria-pressed={selected}
              aria-disabled={!ok}
              tabIndex={ok && (selected || (sel === null && i === slots.length - 1)) ? 0 : -1}
              onClick={() => press(i)}
            />
          );
        })}
      </div>
    </div>
  );
}
