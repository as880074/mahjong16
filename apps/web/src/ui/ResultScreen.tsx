import { SEATS, seatWind } from '@mj/rules';
import type { Seat, TableState, Tile } from '@mj/rules';
import type { RoomState } from '@mj/protocol';
import { useGame, useStore } from '../game/hooks';
import { TileView } from './Tile';
import { WIND, fmtDelta, fmtScore, relName } from './seats';

interface ResultProps {
  room: RoomState;
  table: TableState;
  viewSeat: Seat;
}

/** 一局結束的結算畫面。 */
export function ResultScreen({ room, table, viewSeat }: ResultProps) {
  const store = useStore();
  const state = useGame();
  const { handEnd } = state;
  // 結算階段 SeatInfo.ready 代表「已按再來一局」(重連後也看得出來)。
  const inResult = room.phase === 'result';
  const rematchRequested = state.rematchRequested || (inResult && !!room.seats[viewSeat]?.ready);
  const result = table.result;
  if (!result) return null;

  const win = result.type === 'win' ? result : null;
  const deltas = handEnd?.deltas ?? win?.deltas ?? [0, 0, 0, 0];
  const scores = handEnd?.scores ?? room.seats.map((s) => s?.score ?? 0);
  const name = (s: Seat) => room.seats[s]?.name ?? `座位 ${s + 1}`;
  const who = (s: Seat) => (s === viewSeat ? '你' : name(s));

  let concealed: Tile[] = [];
  if (win) {
    concealed = [...table.hands[win.seat]];
    // 手牌若已含胡的那張(自摸時常見),拿出來另外標示。
    if (concealed.length % 3 === 2) {
      const i = concealed.indexOf(win.tile);
      if (i >= 0) concealed.splice(i, 1);
    }
  }
  const selfWon = win?.seat === viewSeat;
  const selfLost = win !== null && (win.from === viewSeat || (win.from === null && !selfWon));

  return (
    <div className="scrim result-scrim" role="dialog" aria-modal="true" aria-labelledby="result-title">
      <div className={`card result${win ? '' : ' result-draw'}`}>
        <div className="result-main">
          {win ? (
            <>
              <header className="result-head">
                <span className={`result-stamp${selfWon ? ' good' : selfLost ? ' bad' : ''}`} aria-hidden>
                  {win.from === null ? '自摸' : '胡'}
                </span>
                <div>
                  <h2 id="result-title">
                    {who(win.seat)}
                    {win.from === null ? '自摸' : '胡牌'}
                  </h2>
                  <p className="muted">
                    {win.from === null ? '三家各付一份' : `${who(win.from)}放槍(胡家的${relName(win.from, win.seat)})`}
                  </p>
                </div>
                <div className="result-tai" aria-label={`共 ${win.score.tai} 台`}>
                  <b>{win.score.tai}</b>台
                </div>
              </header>

              <div className="result-hand" aria-label="胡牌牌型">
                <span className="rh-group">
                  {concealed.map((t, i) => (
                    <TileView key={i} tile={t} className="tile-r" />
                  ))}
                </span>
                <span className="rh-group rh-win">
                  <TileView tile={win.tile} className="tile-r" />
                  <i>{win.from === null ? '自摸' : '胡這張'}</i>
                </span>
                {table.melds[win.seat].map((m, i) => (
                  <span key={i} className="rh-group rh-meld">
                    {m.tiles.map((t, j) => (
                      <TileView key={j} tile={m.type === 'concealedKong' && (j === 0 || j === 3) ? -1 : t} className="tile-r" />
                    ))}
                  </span>
                ))}
                {table.flowers[win.seat].length > 0 && (
                  <span className="rh-group rh-flowers">
                    {table.flowers[win.seat].map((t, i) => (
                      <TileView key={i} tile={t} className="tile-r tile-flower" />
                    ))}
                  </span>
                )}
              </div>

              <ul className="result-items" aria-label="台數明細">
                {win.score.items.map((it, i) => (
                  <li key={i}>
                    <span>{it.name}</span>
                    <b>{it.tai} 台</b>
                  </li>
                ))}
                {win.score.items.length === 0 && (
                  <li>
                    <span>無台</span>
                    <b>0 台</b>
                  </li>
                )}
              </ul>
            </>
          ) : (
            <header className="result-head">
              <span className="result-stamp" aria-hidden>
                流局
              </span>
              <div>
                <h2 id="result-title">流局</h2>
                <p className="muted">牌摸完了,沒有人胡牌,這一局不計輸贏。</p>
              </div>
            </header>
          )}
        </div>

        <aside className="result-side">
          <table className="result-scores">
            <caption className="sr-only">四家輸贏</caption>
            <tbody>
              {SEATS.map((s) => (
                <tr key={s} className={`${s === viewSeat ? 'me' : ''}${win?.seat === s ? ' winner' : ''}`}>
                  <th scope="row">
                    <span className="rs-wind">{WIND[seatWind(s, table.dealer)]}</span>
                    <span className="rs-name">{name(s)}</span>
                    {win?.seat === s && <span className="tag tag-brass">胡</span>}
                    {win?.from === s && <span className="tag tag-warn">放槍</span>}
                    {inResult && room.seats[s] && !room.seats[s]!.isBot && room.seats[s]!.ready && <span className="tag">已準備</span>}
                  </th>
                  <td className={`rs-delta${deltas[s] > 0 ? ' up' : deltas[s] < 0 ? ' down' : ''}`}>{fmtDelta(deltas[s])}</td>
                  <td className="rs-total">{fmtScore(scores[s])}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="result-btns">
            <button className="btn btn-quiet" onClick={() => store.leave()}>
              離開
            </button>
            <button className="btn btn-primary" disabled={rematchRequested} onClick={() => store.rematch()}>
              {rematchRequested ? '等其他玩家…' : '再來一局'}
            </button>
          </div>
        </aside>
      </div>
    </div>
  );
}
