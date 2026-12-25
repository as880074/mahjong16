import { useEffect } from 'react';
import { sortTiles, tileName } from '@mj/rules';
import type { Seat, Tile } from '@mj/rules';
import { useCountdown, useGame, useStore } from '../game/hooks';
import { sound } from '../game/sound';
import { TileView } from './Tile';
import { relName } from './seats';

function Countdown({ deadline, total }: { deadline: number; total: number }) {
  const secs = useCountdown(deadline) ?? 0;
  const warn = secs <= 5;
  // 最後五秒每秒滴一聲。
  useEffect(() => {
    if (warn && secs > 0) sound.play('tick');
  }, [secs, warn]);
  const frac = Math.max(0, Math.min(1, secs / Math.max(1, Math.round(total / 1000))));
  const R = 17;
  const C = 2 * Math.PI * R;
  return (
    <div className={`count${warn ? ' count-warn' : ''}`} role="timer" aria-label={`剩 ${secs} 秒`}>
      <svg viewBox="0 0 40 40" aria-hidden>
        <circle cx="20" cy="20" r={R} className="count-track" />
        <circle cx="20" cy="20" r={R} className="count-arc" strokeDasharray={C} strokeDashoffset={C * (1 - frac)} transform="rotate(-90 20 20)" />
      </svg>
      <span>{secs}</span>
    </div>
  );
}

/** 吃碰槓胡與自摸、暗槓、加槓的按鈕列。 */
export function ActionBar({ viewSeat }: { viewSeat: Seat }) {
  const store = useStore();
  const { claim, turn, pending, autoPlay } = useGame();

  if (autoPlay) {
    return (
      <div className="actions" role="status">
        <span className="actions-note">託管中,電腦替你出牌</span>
        <button className="act act-pass" onClick={() => store.setAutoPlay(false)}>
          取消託管
        </button>
      </div>
    );
  }

  if (claim) {
    const o = claim.options;
    const lock = pending !== null;
    const chiTiles = (pair: [Tile, Tile]) => sortTiles([pair[0], pair[1], o.tile]);
    return (
      <div className="actions" role="group" aria-label="回應棄牌">
        <div className="actions-ctx">
          <span>{relName(o.from, viewSeat)}打出</span>
          <TileView tile={o.tile} className="tile-sm" />
        </div>
        <Countdown deadline={claim.deadline} total={claim.timeoutMs} />
        {o.canWin && (
          <button className="act act-win" disabled={lock} onClick={() => store.claim({ type: 'win' })}>
            胡
          </button>
        )}
        {o.canKong && (
          <button className="act act-kong" disabled={lock} onClick={() => store.claim({ type: 'kong' })}>
            槓
          </button>
        )}
        {o.canPong && (
          <button className="act act-pong" disabled={lock} onClick={() => store.claim({ type: 'pong' })}>
            碰
          </button>
        )}
        {o.chi.map((pair) => {
          const tiles = chiTiles(pair);
          return (
            <button
              key={pair.join('-')}
              className="act act-chi"
              disabled={lock}
              aria-label={`吃 ${tiles.map(tileName).join(' ')}`}
              onClick={() => store.claim({ type: 'chi', tiles: pair })}
            >
              吃
              <span className="act-tiles" aria-hidden>
                {tiles.map((t, i) => (
                  <TileView key={i} tile={t} decorative className={`tile-xs${t === o.tile && tiles.indexOf(t) === i ? ' tile-claimed' : ''}`} />
                ))}
              </span>
            </button>
          );
        })}
        <button className="act act-pass" disabled={lock} onClick={() => store.claim({ type: 'pass' })}>
          過
        </button>
      </div>
    );
  }

  if (turn && turn.seat === viewSeat && turn.options) {
    const o = turn.options;
    const lock = pending !== null;
    return (
      <div className="actions" role="group" aria-label="你的回合">
        <span className="actions-note">{lock ? '送出中…' : '輪到你,請出牌'}</span>
        <Countdown deadline={turn.deadline} total={turn.timeoutMs} />
        {o.canWin && (
          <button className="act act-win" disabled={lock} onClick={() => store.act({ type: 'win' })}>
            自摸
          </button>
        )}
        {o.concealedKongs.map((t) => (
          <button key={`c${t}`} className="act act-kong" disabled={lock} aria-label={`暗槓 ${tileName(t)}`} onClick={() => store.act({ type: 'concealedKong', tile: t })}>
            暗槓
            <span className="act-tiles" aria-hidden>
              <TileView tile={t} decorative className="tile-xs" />
            </span>
          </button>
        ))}
        {o.addedKongs.map((t) => (
          <button key={`a${t}`} className="act act-kong" disabled={lock} aria-label={`加槓 ${tileName(t)}`} onClick={() => store.act({ type: 'addedKong', tile: t })}>
            加槓
            <span className="act-tiles" aria-hidden>
              <TileView tile={t} decorative className="tile-xs" />
            </span>
          </button>
        ))}
      </div>
    );
  }
  return null;
}
