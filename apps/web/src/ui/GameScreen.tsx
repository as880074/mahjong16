import { useEffect, useRef, useState } from 'react';
import type { Seat } from '@mj/rules';
import type { RoomState } from '@mj/protocol';
import { TableScene } from '../scene';
import { useGame, useMediaQuery, useStore } from '../game/hooks';
import { sound } from '../game/sound';
import type { Fx } from '../game/store';
import { ActionBar } from './ActionBar';
import { HandStrip } from './HandStrip';
import { Hud } from './Hud';
import type { Callout } from './Hud';
import { ResultScreen } from './ResultScreen';

const MELD_TEXT = { chi: '吃', pong: '碰', kong: '槓', concealedKong: '暗槓', addedKong: '加槓' } as const;

export function GameScreen({ room, demo }: { room: RoomState; demo: boolean }) {
  const store = useStore();
  const { table, animate, turn, pending, autoPlay } = useGame();
  const viewSeat: Seat = room.yourSeat;
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)');
  const [callouts, setCallouts] = useState<Callout[]>([]);
  const calloutId = useRef(0);

  // 即時事件 → 音效與喊牌字樣。
  useEffect(() => {
    const say = (seat: Seat, text: string, tone: Callout['tone'], ms: number) => {
      const id = ++calloutId.current;
      setCallouts((list) => [...list.filter((c) => c.seat !== seat), { id, seat, text, tone }]);
      setTimeout(() => setCallouts((list) => list.filter((c) => c.id !== id)), ms);
    };
    return store.onFx((fx: Fx) => {
      switch (fx.type) {
        case 'deal':
          sound.play('deal');
          break;
        case 'draw':
          if (fx.self) sound.play('draw');
          break;
        case 'discard':
          sound.play('discard');
          break;
        case 'flower':
          sound.play('flower');
          say(fx.seat, '補花', 'flower', 900);
          break;
        case 'meld':
          sound.play(fx.meld === 'chi' ? 'chi' : fx.meld === 'pong' ? 'pong' : 'kong');
          say(fx.seat, MELD_TEXT[fx.meld], fx.meld === 'chi' ? 'chi' : fx.meld === 'pong' ? 'pong' : 'kong', 1300);
          break;
        case 'win':
          sound.play('win');
          say(fx.seat, fx.selfDraw ? '自摸' : '胡', 'win', 2600);
          break;
        case 'drawGame':
          sound.play('drawGame');
          break;
      }
    });
  }, [store]);

  // 輪到自己時提示一聲。
  const myTurn = !!turn && turn.seat === viewSeat && !!turn.options;
  useEffect(() => {
    if (myTurn) sound.play('yourTurn');
  }, [myTurn, turn?.deadline]);

  // 結算畫面稍晚出現,讓胡牌攤牌先被看到(快照重建或減少動態時不等)。
  const ended = table?.phase === 'ended';
  const [showResult, setShowResult] = useState(false);
  useEffect(() => {
    if (!ended) {
      setShowResult(false);
      return;
    }
    if (!animate || reduced) {
      setShowResult(true);
      return;
    }
    const id = setTimeout(() => setShowResult(true), 1500);
    return () => clearTimeout(id);
  }, [ended, animate, reduced]);

  const names = room.seats.map((s, i) => s?.name ?? `座位 ${i + 1}`);
  const options = myTurn && !pending && !autoPlay ? turn!.options : null;

  return (
    <div className="game">
      <div className="scene-layer">
        <TableScene table={table} viewSeat={viewSeat} animate={animate && !reduced} names={names} />
      </div>
      <Hud room={room} table={table} viewSeat={viewSeat} callouts={callouts} demo={demo} />
      {table && table.phase !== 'waiting' && (
        <div className="bottom">
          {table.phase === 'playing' && <ActionBar viewSeat={viewSeat} />}
          {/* 牌局結束後四家手牌都攤在牌桌上(3D 場景負責),不再重複顯示手牌列 */}
          {table.phase === 'playing' && (
            <HandStrip
              table={table}
              options={options}
              onDiscard={(tile) => {
                if (store.act({ type: 'discard', tile })) sound.play('select');
              }}
            />
          )}
        </div>
      )}
      {table && showResult && <ResultScreen room={room} table={table} viewSeat={viewSeat} />}
    </div>
  );
}
