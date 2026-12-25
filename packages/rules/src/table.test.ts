import { describe, expect, it } from 'vitest';
import { HIDDEN, SEATS, applyEvent, createTable, fullWall, makeFakeGame, replay, viewEvent } from './index';

describe('tiles', () => {
  it('full wall has 144 tiles, 4 of each playable kind and 1 of each flower', () => {
    const wall = fullWall();
    expect(wall.length).toBe(144);
    const counts = new Map<number, number>();
    for (const t of wall) counts.set(t, (counts.get(t) ?? 0) + 1);
    for (let k = 0; k < 34; k++) expect(counts.get(k)).toBe(4);
    for (let k = 34; k < 42; k++) expect(counts.get(k)).toBe(1);
  });
});

describe('fixture + table', () => {
  it('fake game is deterministic for a seed', () => {
    expect(makeFakeGame(7)).toEqual(makeFakeGame(7));
    expect(makeFakeGame(7).events).not.toEqual(makeFakeGame(8).events);
  });

  it.each([1, 2, 3, 4, 5])('replays without error and conserves 144 tiles (seed %i)', (seed) => {
    const { start, events } = makeFakeGame(seed);
    const t = createTable(start, null);
    for (const e of events) {
      applyEvent(t, e);
      const onTable = SEATS.reduce<number>(
        (n, s) => n + t.hands[s].length + t.flowers[s].length + t.discards[s].length + t.melds[s].reduce((a, m) => a + m.tiles.length, 0),
        0,
      );
      if (t.phase !== 'waiting') expect(onTable + t.wallCount).toBe(144);
    }
    expect(t.phase).toBe('ended');
    expect(t.eventCount).toBe(events.length);
    expect(events.some((e) => e.type === 'meld')).toBe(true);
  });

  it('seat view never contains other seats concealed tiles before the end', () => {
    const { start, events } = makeFakeGame(3);
    for (const seat of SEATS) {
      const viewed = events.map((e) => viewEvent(e, seat));
      const t = createTable(start, seat);
      for (const e of viewed) {
        applyEvent(t, e);
        if (t.phase === 'playing') {
          for (const s of SEATS) {
            if (s === seat) expect(t.hands[s].includes(HIDDEN)).toBe(false);
            else expect(t.hands[s].every((x) => x === HIDDEN)).toBe(true);
          }
        }
      }
      // 視角重播與全知重播的公開資訊一致
      const full = replay(start, events, null);
      expect(t.discards).toEqual(full.discards);
      expect(t.flowers).toEqual(full.flowers);
      expect(t.wallCount).toBe(full.wallCount);
    }
  });
});
