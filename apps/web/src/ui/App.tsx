import { useEffect, useRef } from 'react';
import type { Client } from '../game/client';
import { syncRoomParam } from '../game/client';
import { StoreContext, useGame, useStore } from '../game/hooks';
import { sound } from '../game/sound';
import { FpsMeter, showFps } from './FpsMeter';
import { GameScreen } from './GameScreen';
import { InstallHint, InstallSheet } from './InstallHint';
import { Lobby } from './Lobby';
import { WaitingRoom } from './WaitingRoom';
import '../styles/app.css';

function Toast() {
  const store = useStore();
  const { toast } = useGame();
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => store.dismissToast(toast.id), toast.kind === 'error' ? 3600 : 2800);
    return () => clearTimeout(id);
  }, [toast, store]);
  if (!toast) return null;
  return (
    <div className={`toast toast-${toast.kind}`} role={toast.kind === 'error' ? 'alert' : 'status'} onClick={() => store.dismissToast(toast.id)}>
      {toast.text}
    </div>
  );
}

function Screens({ demo }: { demo: boolean }) {
  const { room, table } = useGame();

  // 私人房的房號放進網址:重新整理能回到同一桌,也方便直接複製網址。
  const hadRoom = useRef(false);
  useEffect(() => {
    if (demo) return;
    if (room && !room.practice) {
      hadRoom.current = true;
      syncRoomParam(room.id);
    } else if (hadRoom.current) {
      hadRoom.current = false;
      syncRoomParam(null);
    }
  }, [room?.id, room?.practice, demo]);

  if (!room) return <Lobby />;
  if (room.phase === 'lobby' && !table) return <WaitingRoom room={room} />;
  return <GameScreen room={room} demo={demo} />;
}

export function App({ client }: { client: Client }) {
  useEffect(() => {
    client.store.start();
    // 瀏覽器要有使用者互動才允許出聲。
    const unlock = () => sound.unlock();
    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('keydown', unlock);
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, [client]);

  return (
    <StoreContext.Provider value={client.store}>
      <div className="app">
        <Screens demo={client.demo !== null} />
        <Toast />
        {showFps() && <FpsMeter />}
      </div>
      <div className="rotate" role="alert">
        <div className="rotate-phone" aria-hidden>
          <span />
        </div>
        <p>請將手機轉為橫向</p>
        <small>十六張的牌桌需要寬一點的畫面。轉不過去的話,請關掉手機的方向鎖定</small>
        <InstallHint />
      </div>
      <InstallSheet />
    </StoreContext.Provider>
  );
}
