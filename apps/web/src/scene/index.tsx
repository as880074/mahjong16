import type { Seat, TableState } from '@mj/rules';

/**
 * 3D 牌桌(契約)。畫面是 table 的函式:傳入新的 table 就過場到新狀態。
 * 不畫自己的手牌(由 ui 的手牌列負責),其餘牌桌上的東西都在這裡。
 * 目前是佔位元件,由 3D 牌桌任務實作,props 不變。
 */
export interface TableSceneProps {
  /** null 表示還沒有牌局(只畫空桌)。每次事件後會傳入「新的物件」。 */
  table: TableState | null;
  /** 畫面下方是哪個座位。 */
  viewSeat: Seat;
  /** false 時所有變化直接跳到定位(重連重播、prefers-reduced-motion)。預設 true。 */
  animate?: boolean;
  /** 四家名字(index 為座位),畫在各家桌緣;可省略。 */
  names?: string[];
}

export function TableScene(_props: TableSceneProps) {
  return <div style={{ position: 'absolute', inset: 0, background: '#17463a' }} />;
}
