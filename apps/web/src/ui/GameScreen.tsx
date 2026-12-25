import { useCallback, useEffect, useRef, useState } from 'react';
import { SEATS } from '@mj/rules';
import type { Seat } from '@mj/rules';
import type { RoomState } from '@mj/protocol';
import { TableScene } from '../scene';
import { useGame, useMediaQuery, useStore } from '../game/hooks';
import { sound } from '../game/sound';
import { Banter, speaker } from '../game/banter';
import type { BanterEvent } from '../game/banter';
import type { Fx } from '../game/store';
import { ActionBar } from './ActionBar';
import { HandStrip } from './HandStrip';
import { Hud } from './Hud';
import type { Bubble, Callout } from './Hud';
import { ResultScreen } from './ResultScreen';

const MELD_TEXT = { chi: '吃', pong: '碰', kong: '槓', concealedKong: '暗槓', addedKong: '加槓' } as const;

export function GameScreen({ room, demo }: { room: RoomState; demo: boolean }) {
  const store = useStore();
  const { table, animate, turn, pending, autoPlay } = useGame();
  const viewSeat: Seat = room.yourSeat;
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)');
  const [callouts, setCallouts] = useState<Callout[]>([]);
  const calloutId = useRef(0);
  const [bubbles, setBubbles] = useState<Bubble[]>([]);
  const bubbleId = useRef(0);
  const banter = useRef<Banter>();
  if (!banter.current) banter.current = new Banter();
  const roomRef = useRef(room);
  roomRef.current = room;
  /** 最近一張棄牌是誰打的(被吃碰走時讓他抱怨一句)。 */
  const lastDiscarder = useRef<Seat | null>(null);

  // 電腦對手講一句:對話泡泡 + 語音。真人座位不會講。
  const chat = useCallback((seat: Seat, event: BanterEvent, delayMs = 0) => {
    const info = roomRef.current.seats[seat];
    if (!info?.isBot || !speaker.isEnabled()) return;
    const line = banter.current!.pick(seat, info.name, event, Date.now());
    if (!line) return;
    const important = event === 'win' || event === 'selfDraw' || event === 'dealIn';
    setTimeout(() => {
      if (!speaker.isEnabled()) return;
      const id = ++bubbleId.current;
      setBubbles((list) => [...list.filter((b) => b.seat !== seat), { id, seat, text: line.text }]);
      setTimeout(() => setBubbles((list) => list.filter((b) => b.id !== id)), 2200 + line.text.length * 110);
      sound.playVoice(line.clip, { interrupt: important, rate: line.rate });
    }, delayMs);
  }, []);
  useEffect(() => () => sound.stopVoice(), []);

  // 即時事件 → 音效與喊牌字樣。
  useEffect(() => {
    const say = (seat: Seat, text: string, tone: Callout['tone'], ms: number) => {
      const id = ++calloutId.current;
      setCallouts((list) => [...list.filter((c) => c.seat !== seat), { id, seat, text, tone }]);
      setTimeout(() => setCallouts((list) => list.filter((c) => c.id !== id)), ms);
    };
    return store.onFx((fx: Fx) => {
      switch (fx.type) {
        case 'deal': {
          sound.play('deal');
          lastDiscarder.current = null;
          const bots = SEATS.filter((x) => roomRef.current.seats[x]?.isBot);
          if (bots.length) chat(bots[Math.floor(Math.random() * bots.length)], 'start', 900);
          break;
        }
        case 'draw':
          if (fx.self) sound.play('draw');
          break;
        case 'discard':
          sound.play('discard');
          lastDiscarder.current = fx.seat;
          chat(fx.seat, 'idle', 250);
          break;
        case 'flower':
          sound.play('flower');
          say(fx.seat, '補花', 'flower', 900);
          chat(fx.seat, 'flower', 500);
          break;
        case 'meld':
          sound.play(fx.meld === 'chi' ? 'chi' : fx.meld === 'pong' ? 'pong' : 'kong');
          say(fx.seat, MELD_TEXT[fx.meld], fx.meld === 'chi' ? 'chi' : fx.meld === 'pong' ? 'pong' : 'kong', 1300);
          chat(fx.seat, fx.meld === 'chi' ? 'chi' : fx.meld === 'pong' ? 'pong' : 'kong', 350);
          if (fx.meld === 'chi' || fx.meld === 'pong') {
            const d = lastDiscarder.current;
            if (d !== null && d !== fx.seat) chat(d, 'robbed', 1500);
          }
          lastDiscarder.current = null;
          break;
        case 'win':
          sound.play('win');
          say(fx.seat, fx.selfDraw ? '自摸' : '胡', 'win', 2600);
          {
            const r = store.getState().table?.result;
            const from = r && r.type === 'win' ? r.from : null;
            chat(fx.seat, fx.selfDraw ? 'selfDraw' : 'win', 500);
            if (from !== null && from !== undefined && from !== fx.seat) chat(from as Seat, 'dealIn', 2300);
            else {
              const others = SEATS.filter((x) => x !== fx.seat && roomRef.current.seats[x]?.isBot);
              if (others.length) chat(others[Math.floor(Math.random() * others.length)], 'lose', 2300);
            }
          }
          break;
        case 'drawGame': {
          sound.play('drawGame');
          const bots = SEATS.filter((x) => roomRef.current.seats[x]?.isBot);
          if (bots.length) chat(bots[Math.floor(Math.random() * bots.length)], 'drawGame', 600);
          break;
        }
      }
    });
  }, [store, chat]);

  // 輪到自己時提示一聲。
  const myTurn = !!turn && turn.seat === viewSeat && !!turn.options;
  useEffect(() => {
    if (myTurn) sound.play('yourTurn');
  }, [myTurn, turn?.deadline]);

  // 真人想太久:電腦催牌(8 秒後一次,再 7 秒後可能再一次)。
  useEffect(() => {
    if (!myTurn || autoPlay) return;
    const nag = () => {
      const bots = SEATS.filter((x) => roomRef.current.seats[x]?.isBot);
      if (bots.length) chat(bots[Math.floor(Math.random() * bots.length)], 'hurry');
    };
    const a = setTimeout(nag, 8000);
    const b = setTimeout(nag, 15000);
    return () => {
      clearTimeout(a);
      clearTimeout(b);
    };
  }, [myTurn, autoPlay, turn?.deadline, chat]);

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
      <Hud room={room} table={table} viewSeat={viewSeat} callouts={callouts} bubbles={bubbles} demo={demo} />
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
