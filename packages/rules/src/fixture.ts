import type { GameEvent, GameStart, Meld, Seat, Tile } from './types';
import { DEAD_WALL, HAND_SIZE, SEATS, fullWall, isFlower, nextSeat, seededRng, shuffle, sortTiles } from './tiles';

/**
 * 假牌局:不驗證胡牌,只產生「看起來合理」的全知事件紀錄(發牌、補花、摸打、
 * 偶爾碰與吃,最後流局),讓前端在沒有伺服器與規則引擎時也能重播一局。
 * 正式牌局請用 Game(game.ts)。
 */
export function makeFakeGame(seed = 1): { start: GameStart; events: GameEvent[] } {
  const rng = seededRng(seed);
  const wall = shuffle(fullWall(), rng);
  const start: GameStart = {
    dealer: 0,
    roundWind: 0,
    dealerStreak: 0,
    dice: [1 + Math.floor(rng() * 6), 1 + Math.floor(rng() * 6), 1 + Math.floor(rng() * 6)],
  };
  const events: GameEvent[] = [];
  const hands: Tile[][] = [[], [], [], []];
  const meldCount = [0, 0, 0, 0];
  const drawHead = () => wall.shift()!;
  const drawTail = () => wall.pop()!;
  const remove = (seat: Seat, tile: Tile) => hands[seat].splice(hands[seat].indexOf(tile), 1);

  for (const s of SEATS) for (let i = 0; i < HAND_SIZE; i++) hands[s].push(drawHead());
  events.push({ type: 'deal', hands: hands.map((h) => [...h]) });

  const replaceFlowers = (seat: Seat) => {
    for (;;) {
      const f = hands[seat].find(isFlower);
      if (f === undefined) return;
      remove(seat, f);
      events.push({ type: 'flower', seat, tile: f });
      const t = drawTail();
      hands[seat].push(t);
      events.push({ type: 'draw', seat, tile: t, tail: true });
    }
  };
  for (const s of SEATS) replaceFlowers(s);

  const discard = (seat: Seat): Tile => {
    const tile = hands[seat][Math.floor(rng() * hands[seat].length)];
    remove(seat, tile);
    events.push({ type: 'discard', seat, tile });
    return tile;
  };

  let seat: Seat = start.dealer;
  let needDraw = true;
  while (wall.length > DEAD_WALL) {
    if (needDraw) {
      const t = drawHead();
      hands[seat].push(t);
      events.push({ type: 'draw', seat, tile: t, tail: false });
      replaceFlowers(seat);
    }
    const tile = discard(seat);
    needDraw = true;

    // 碰:任一家手上有兩張就有一半機率碰
    const ponger = SEATS.find(
      (s) => s !== seat && meldCount[s] < 3 && hands[s].filter((x) => x === tile).length >= 2 && rng() < 0.5,
    );
    if (ponger !== undefined) {
      remove(ponger, tile);
      remove(ponger, tile);
      const meld: Meld = { type: 'pong', tiles: [tile, tile, tile], from: seat, claimed: tile };
      events.push({ type: 'meld', seat: ponger, meld });
      meldCount[ponger]++;
      seat = ponger;
      needDraw = false;
      continue;
    }
    // 吃:下家手上有 tile+1、tile+2(同花色)就有一半機率吃
    const next = nextSeat(seat);
    if (tile < 27 && tile % 9 <= 6 && meldCount[next] < 3 && rng() < 0.5) {
      const a = tile + 1;
      const b = tile + 2;
      if (hands[next].includes(a) && hands[next].includes(b)) {
        remove(next, a);
        remove(next, b);
        const meld: Meld = { type: 'chi', tiles: sortTiles([tile, a, b]), from: seat, claimed: tile };
        events.push({ type: 'meld', seat: next, meld });
        meldCount[next]++;
        seat = next;
        needDraw = false;
        continue;
      }
    }
    seat = next;
  }
  events.push({ type: 'drawGame', hands: hands.map((h) => sortTiles([...h])) });
  return { start, events };
}
