import { useState, useSyncExternalStore } from 'react';
import { DEAD_WALL, SEATS, seatWind } from '@mj/rules';
import type { Seat, TableState } from '@mj/rules';
import type { RoomState } from '@mj/protocol';
import { useCountdown, useGame, useMuted, useStore } from '../game/hooks';
import { sound } from '../game/sound';
import { speaker } from '../game/banter';
import { IconBot, IconChat, IconExit, IconSound } from './icons';
import { WIND, fmtScore, posOf } from './seats';

export interface Callout {
  id: number;
  seat: Seat;
  text: string;
  tone: 'chi' | 'pong' | 'kong' | 'win' | 'flower';
}

/** 電腦對手講的一句話。 */
export interface Bubble {
  id: number;
  seat: Seat;
  text: string;
}

interface HudProps {
  room: RoomState;
  table: TableState | null;
  viewSeat: Seat;
  callouts: Callout[];
  bubbles?: Bubble[];
  demo: boolean;
}

function Plate({ seat, room, table, viewSeat, callout, bubble }: { seat: Seat; room: RoomState; table: TableState | null; viewSeat: Seat; callout?: Callout; bubble?: Bubble }) {
  const { turn, autoPlay } = useGame();
  const info = room.seats[seat];
  const pos = posOf(seat, viewSeat);
  const active = table?.phase === 'playing' && table.turn === seat;
  const deadline = active && turn && turn.seat === seat ? turn.deadline : null;
  const secs = useCountdown(deadline);
  const wind = table ? WIND[seatWind(seat, table.dealer)] : WIND[seat];
  const dealer = table?.dealer === seat;
  const me = seat === viewSeat;
  const total = turn ? Math.max(1, Math.round(turn.timeoutMs / 1000)) : 1;

  return (
    <div className={`plate plate-${pos}${active ? ' plate-active' : ''}${info && !info.connected ? ' plate-off' : ''}`} aria-current={active || undefined}>
      <span className={`plate-wind${dealer ? ' plate-dealer' : ''}`} aria-label={dealer ? `${wind}家,莊家` : `${wind}家`}>
        {wind}
        {dealer && <i aria-hidden>莊</i>}
      </span>
      <span className="plate-body">
        <span className="plate-name">
          {info?.isBot && <IconBot />}
          {info?.name ?? '空位'}
          {me && <em>你</em>}
        </span>
        <span className="plate-meta">
          <b>{fmtScore(info?.score ?? 0)}</b>
          {info && !info.connected && <span className="tag tag-warn">離線代打</span>}
          {me && autoPlay && <span className="tag tag-brass">託管</span>}
          {active && secs !== null && <span className={`plate-secs${secs <= 5 ? ' warn' : ''}`}>{secs}s</span>}
        </span>
      </span>
      {active && secs !== null && <span className="plate-bar" style={{ transform: `scaleX(${Math.min(1, secs / total)})` }} aria-hidden />}
      {callout && (
        <span key={callout.id} className={`callout callout-${callout.tone}`} role="status">
          {callout.text}
        </span>
      )}
      {bubble && !callout && (
        <span key={`b${bubble.id}`} className="bubble" role="status">
          {bubble.text}
        </span>
      )}
    </div>
  );
}

export function Hud({ room, table, viewSeat, callouts, bubbles = [], demo }: HudProps) {
  const store = useStore();
  const { autoPlay, conn, restarting } = useGame();
  const muted = useMuted();
  const banterOn = useSyncExternalStore(speaker.subscribe, speaker.isEnabled);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const playing = table?.phase === 'playing';

  return (
    <>
      <div className="topbar">
        <div className="round" role="status">
          {table ? (
            <>
              <b>
                {WIND[table.roundWind]}風{WIND[table.dealer]}局
              </b>
              {table.dealerStreak > 0 && <span>連{table.dealerStreak}</span>}
              <span className="round-sep" aria-hidden />
              <span>
                剩 <b className="round-num">{Math.max(0, table.wallCount - DEAD_WALL)}</b> 張
              </span>
            </>
          ) : (
            <b>準備中…</b>
          )}
          {demo && <span className="tag tag-brass">示範</span>}
          {!room.practice && <span className="round-room">房 {room.id}</span>}
        </div>
        <div className="tools">
          {playing && (
            <button className={`tool tool-text${autoPlay ? ' on' : ''}`} aria-pressed={autoPlay} onClick={() => store.setAutoPlay(!autoPlay)}>
              託管
            </button>
          )}
          {room.seats.some((x) => x?.isBot) && (
            <button
              className={`tool tool-chat${banterOn ? '' : ' tool-off'}`}
              aria-label={banterOn ? '關閉電腦垃圾話' : '開啟電腦垃圾話'}
              aria-pressed={banterOn}
              title={banterOn ? '電腦垃圾話:開' : '電腦垃圾話:關'}
              onClick={() => {
                speaker.setEnabled(!banterOn);
                if (banterOn) sound.stopVoice();
              }}
            >
              <IconChat off={!banterOn} />
            </button>
          )}
          <button className="tool" aria-label={muted ? '開啟音效' : '關閉音效'} aria-pressed={!muted} onClick={() => sound.setMuted(!muted)}>
            <IconSound off={muted} />
          </button>
          <button className="tool" aria-label="離開牌桌" onClick={() => setConfirmLeave(true)}>
            <IconExit />
          </button>
        </div>
      </div>

      {SEATS.map((s) => (
        <Plate key={s} seat={s} room={room} table={table} viewSeat={viewSeat} callout={callouts.find((c) => c.seat === s)} bubble={bubbles.find((b) => b.seat === s)} />
      ))}

      {(conn !== 'online' || restarting) && (
        <div className="netbar" role="status">
          {restarting ? '伺服器更新中,馬上回來…' : '連線中斷,正在重新連線…'}
        </div>
      )}

      {confirmLeave && (
        <div className="scrim" role="dialog" aria-modal="true" aria-labelledby="leave-title" onClick={() => setConfirmLeave(false)}>
          <div className="card dialog" onClick={(e) => e.stopPropagation()}>
            <h2 id="leave-title">要離開這一桌嗎?</h2>
            <p className="muted">{playing ? '牌局還在進行,離開後由電腦替你打完。' : '離開後會回到大廳。'}</p>
            <div className="dialog-row">
              <button className="btn btn-ghost" autoFocus onClick={() => setConfirmLeave(false)}>
                繼續打
              </button>
              <button
                className="btn btn-primary"
                onClick={() => {
                  setConfirmLeave(false);
                  store.leave();
                }}
              >
                離開
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
