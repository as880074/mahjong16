import { useState } from 'react';
import type { AiLevel } from '@mj/rules';
import { useGame, useStore } from '../game/hooks';
import { isLocalOnly, syncRoomParam } from '../game/client';
import { InstallHint } from './InstallHint';
import { Logo } from './icons';
import { TileView } from './Tile';

const LEVELS: { id: AiLevel; label: string; note: string }[] = [
  { id: 'novice', label: '初級', note: '電腦只顧自己湊牌' },
  { id: 'standard', label: '中級', note: '電腦會看場上的牌防守' },
];
const LEVEL_KEY = 'mj16.level';
/** 首頁裝飾用的一手牌:十六張加一張。 */
const SHOWCASE = [0, 1, 2, 12, 13, 14, 21, 22, 23, 27, 27, 27, 32, 32, 32, 31, 31];

function loadLevel(): AiLevel {
  try {
    return localStorage.getItem(LEVEL_KEY) === 'standard' ? 'standard' : 'novice';
  } catch {
    return 'novice';
  }
}

export function Lobby() {
  const store = useStore();
  const localOnly = isLocalOnly();
  const { conn, guest, busy, joinError } = useGame();
  const [level, setLevel] = useState<AiLevel>(loadLevel);
  const [code, setCode] = useState('');
  const online = conn === 'online';
  const locked = !online || busy !== null;

  const pickLevel = (id: AiLevel) => {
    setLevel(id);
    try {
      localStorage.setItem(LEVEL_KEY, id);
    } catch {
      /* 存不了就用預設 */
    }
  };

  // 分享連結的房間進不去:給一個明確的畫面,而不是默默回到大廳。
  if (joinError?.fromLink) {
    return (
      <main className="lobby lobby-single">
        <section className="card notfound" role="alert">
          <div className="notfound-code" aria-hidden>
            {joinError.roomId.slice(0, 4).padEnd(4, '·')}
          </div>
          <h1>找不到房間</h1>
          <p>
            房號 <b>{joinError.roomId}</b> 不存在或已經解散。請跟朋友確認房號,或自己開一桌。
          </p>
          <p className="muted small">{joinError.message}</p>
          <button
            className="btn btn-primary"
            onClick={() => {
              syncRoomParam(null);
              store.clearJoinError();
            }}
          >
            回大廳
          </button>
        </section>
      </main>
    );
  }

  return (
    <main className="lobby">
      <section className="brand">
        <div className="brand-head">
          <Logo size={60} />
          <div>
            <h1 className="brand-name">十六張</h1>
            <p className="brand-sub">台灣麻將 · 打開就能打</p>
          </div>
        </div>
        <p className="brand-copy">{localOnly ? '不用註冊,沒有網路也能玩。三家電腦會吃碰槓,也會嘴你。' : '不用下載、不用註冊。一個人可以找電腦練手,也可以開一桌把連結丟給朋友。'}</p>
        <div className="showcase" aria-hidden>
          {SHOWCASE.map((t, i) => (
            <TileView key={i} tile={t} decorative className={i === 16 ? 'showcase-last' : undefined} />
          ))}
        </div>
        <p className={`conn conn-${conn}`} role="status">
          <span className="conn-dot" />
          {localOnly ? '單機版・可離線遊玩' : online ? `已連線${guest ? ` · ${guest.name}` : ''}` : conn === 'offline' ? '連不上伺服器,持續重試中…' : '連線中…'}
        </p>
      </section>

      <section className="card menu">
        <div className="menu-block">
          <div className="menu-title">
            <h2>單人練習</h2>
            <div className="seg" role="radiogroup" aria-label="電腦強度">
              {LEVELS.map((l) => (
                <button key={l.id} role="radio" aria-checked={level === l.id} className={level === l.id ? 'on' : ''} onClick={() => pickLevel(l.id)}>
                  {l.label}
                </button>
              ))}
            </div>
          </div>
          <button className="btn btn-primary btn-big" disabled={locked} onClick={() => store.practice(level)}>
            {busy === 'practice' ? '洗牌中…' : '馬上開打'}
            <span className="btn-note">三家電腦陪打 · {LEVELS.find((l) => l.id === level)!.note}</span>
          </button>
        </div>

        {localOnly ? (
          <>
            <div className="menu-sep" aria-hidden />
            <div className="menu-block">
              <div className="menu-title">
                <h2>朋友同桌</h2>
              </div>
              <p className="hint">這是單機版:牌局直接在你的瀏覽器裡進行,不需要連線。朋友同桌要另外架設連線伺服器才能使用。</p>
            </div>
          </>
        ) : (
          <>
        <div className="menu-sep" aria-hidden />

        <div className="menu-block">
          <div className="menu-title">
            <h2>朋友同桌</h2>
          </div>
          <div className="friend-row">
            <button className="btn btn-brass" disabled={locked} onClick={() => store.createRoom()}>
              {busy === 'create' ? '開房中…' : '開房'}
            </button>
            <form
              className="join"
              onSubmit={(e) => {
                e.preventDefault();
                store.joinRoom(code);
              }}
            >
              <input
                className="join-input"
                inputMode="numeric"
                pattern="[0-9]*"
                autoComplete="off"
                maxLength={4}
                placeholder="房號"
                aria-label="房號(4 位數字)"
                aria-invalid={joinError ? true : undefined}
                value={code}
                onChange={(e) => {
                  setCode(e.target.value.replace(/\D/g, '').slice(0, 4));
                  store.clearJoinError();
                }}
              />
              <button className="btn btn-ghost" type="submit" disabled={locked || code.length !== 4}>
                {busy === 'join' ? '加入中…' : '加入'}
              </button>
            </form>
          </div>
          <p className={`hint${joinError ? ' hint-error' : ''}`} role={joinError ? 'alert' : undefined}>
            {joinError ? `找不到房間 ${joinError.roomId}:${joinError.message}` : '開房後把連結傳給朋友,空位由電腦補上。'}
          </p>
        </div>
          </>
        )}
        <InstallHint updates />
      </section>
    </main>
  );
}
