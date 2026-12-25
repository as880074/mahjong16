import { useState } from 'react';
import type { RoomState } from '@mj/protocol';
import { useGame, useStore } from '../game/hooks';
import { shareLink } from '../game/client';
import { IconBot, IconCopy, IconExit } from './icons';

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // 非安全來源或被拒:退回舊式做法。
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    ta.remove();
    return ok;
  }
}

export function WaitingRoom({ room }: { room: RoomState }) {
  const store = useStore();
  const { busy } = useGame();
  const [copied, setCopied] = useState<'ok' | 'fail' | null>(null);
  const me = room.seats[room.yourSeat];
  const isHost = room.hostSeat === room.yourSeat;
  const link = shareLink(room.id);
  const humans = room.seats.filter((s) => s && !s.isBot).length;
  const waitingOn = room.seats.filter((s, i) => s && !s.isBot && !s.ready && i !== room.hostSeat).length;

  const copy = async () => {
    setCopied((await copyText(link)) ? 'ok' : 'fail');
    setTimeout(() => setCopied(null), 2200);
  };

  return (
    <main className="waiting">
      <header className="waiting-head">
        <div className="roomno">
          <span className="roomno-label">房號</span>
          <span className="roomno-digits" aria-label={`房號 ${room.id.split('').join(' ')}`}>
            {room.id.split('').map((d, i) => (
              <span key={i}>{d}</span>
            ))}
          </span>
        </div>
        <div className="share">
          <input className="share-link" readOnly value={link} aria-label="分享連結" onFocus={(e) => e.currentTarget.select()} />
          <button className="btn btn-ghost" onClick={copy}>
            <IconCopy />
            {copied === 'ok' ? '已複製' : copied === 'fail' ? '請手動複製' : '複製連結'}
          </button>
        </div>
        <button className="btn btn-quiet" onClick={() => store.leave()}>
          <IconExit />
          離開
        </button>
      </header>

      <ul className="seats">
        {room.seats.map((s, i) => (
          <li key={i} className={`seat${s ? '' : ' seat-empty'}${i === room.yourSeat ? ' seat-me' : ''}`}>
            <span className="seat-no">{i + 1}</span>
            {s ? (
              <>
                <span className="seat-name">
                  {s.isBot && <IconBot />}
                  {s.name}
                </span>
                <span className="seat-tags">
                  {i === room.hostSeat && <span className="tag tag-brass">房主</span>}
                  {i === room.yourSeat && <span className="tag">你</span>}
                  {s.isBot && <span className="tag">電腦</span>}
                  {!s.connected && <span className="tag tag-warn">離線</span>}
                </span>
                <span className={`seat-state${s.ready || i === room.hostSeat ? ' ok' : ''}`}>
                  {i === room.hostSeat ? '等待開打' : s.ready ? '準備好了' : '還沒準備'}
                </span>
              </>
            ) : (
              <>
                <span className="seat-name muted">空位</span>
                <span className="seat-state">等朋友加入,開打時由電腦補上</span>
              </>
            )}
          </li>
        ))}
      </ul>

      <footer className="waiting-foot">
        <p className="muted">
          {humans} 位玩家在桌上 · 底 {room.config.base} / 每台 {room.config.perTai}
          {waitingOn > 0 ? ` · 還有 ${waitingOn} 位沒準備` : ''}
        </p>
        {isHost ? (
          <button className="btn btn-primary btn-wide" disabled={busy !== null} onClick={() => store.startGame()}>
            {busy === 'start' ? '開局中…' : '開打'}
          </button>
        ) : (
          <button className={`btn btn-wide ${me?.ready ? 'btn-ghost' : 'btn-primary'}`} onClick={() => store.setReady(!me?.ready)} aria-pressed={!!me?.ready}>
            {me?.ready ? '取消準備' : '準備'}
          </button>
        )}
      </footer>
    </main>
  );
}
