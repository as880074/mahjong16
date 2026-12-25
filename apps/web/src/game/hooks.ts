import { createContext, useContext, useEffect, useState, useSyncExternalStore } from 'react';
import type { GameState, GameStore } from './store';
import { sound } from './sound';

export const StoreContext = createContext<GameStore | null>(null);

export function useStore(): GameStore {
  const store = useContext(StoreContext);
  if (!store) throw new Error('StoreContext missing');
  return store;
}

export function useGame(): GameState {
  const store = useStore();
  return useSyncExternalStore(store.subscribe, store.getState);
}

export function useMuted(): boolean {
  return useSyncExternalStore(sound.subscribe, sound.isMuted);
}

/** 距離期限還有幾秒(無條件進位);沒有期限回傳 null。 */
export function useCountdown(deadline: number | null | undefined): number | null {
  const [, force] = useState(0);
  useEffect(() => {
    if (deadline == null) return;
    const id = setInterval(() => force((n) => n + 1), 200);
    return () => clearInterval(id);
  }, [deadline]);
  if (deadline == null) return null;
  return Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
}

export function useMediaQuery(query: string): boolean {
  const [match, setMatch] = useState(() => typeof matchMedia === 'function' && matchMedia(query).matches);
  useEffect(() => {
    const mq = matchMedia(query);
    const on = () => setMatch(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [query]);
  return match;
}
