import type { Seat } from '@mj/rules';

/** 相對位置:座位逆時針排列,下家(seat+1)在畫面右邊。 */
export type Pos = 'bottom' | 'right' | 'top' | 'left';
const POS: Pos[] = ['bottom', 'right', 'top', 'left'];
const REL = ['你', '下家', '對家', '上家'];
export const WIND = ['東', '南', '西', '北'];

export const posOf = (seat: Seat, viewSeat: Seat): Pos => POS[(seat - viewSeat + 4) % 4];
export const relName = (seat: Seat, viewSeat: Seat): string => REL[(seat - viewSeat + 4) % 4];

export const fmtDelta = (n: number): string => (n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : '0');
export const fmtScore = (n: number): string => (n < 0 ? `−${Math.abs(n)}` : String(n));
