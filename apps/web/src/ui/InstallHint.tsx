import { useEffect, useState, useSyncExternalStore } from 'react';
import { useGame } from '../game/hooks';
import { pwa } from '../pwa';

const usePwa = () => useSyncExternalStore(pwa.subscribe, pwa.getState);

/** 大廳與轉向提示裡的一行:安裝入口與新版提示;不需要時什麼都不顯示。 */
export function InstallHint({ updates = false }: { updates?: boolean }) {
  const { install, updateReady } = usePwa();
  if (updates && updateReady) {
    return (
      <div className="install" role="status">
        <span>有新版本可以用了</span>
        <button className="btn btn-brass" onClick={() => pwa.applyUpdate()}>
          更新
        </button>
      </div>
    );
  }
  if (install === 'none') return null;
  return (
    <div className="install">
      <span>裝成 App,全螢幕、離線也能玩</span>
      <button className="btn btn-brass" onClick={() => (install === 'prompt' ? void pwa.install() : pwa.openSheet())}>
        安裝
      </button>
    </div>
  );
}

function IconShare() {
  return (
    <svg className="sheet-icon" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M12 15V3M8 6.5L12 3l4 3.5M7.5 10H5v11h14V10h-2.5" />
    </svg>
  );
}

function IconAdd() {
  return (
    <svg className="sheet-icon" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
      <rect x="4" y="4" width="16" height="16" rx="4" />
      <path d="M12 8.5v7M8.5 12h7" />
    </svg>
  );
}

/** 安裝視窗:手機進大廳時自動跳出(按「先不要」後 7 天內不再跳),也能從大廳的「安裝」打開。 */
export function InstallSheet() {
  const { install, ios, line, sheet } = usePwa();
  const { room } = useGame();
  const [copied, setCopied] = useState(false);
  const open = sheet && install !== 'none' && !room;
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && pwa.dismissSheet();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [open]);
  if (!open) return null;

  return (
    <div className="scrim sheet-scrim" role="dialog" aria-modal="true" aria-labelledby="install-title">
      <div className="card sheet">
        <div className="sheet-head">
          <img src="./icons/icon-192.png" width="52" height="52" alt="" />
          <div>
            <h2 id="install-title">把「十六張」裝到手機</h2>
            <p>全螢幕、離線也能玩</p>
          </div>
        </div>
        {install === 'ios' && (
          <ol className="sheet-steps">
            <li>
              <IconShare />
              <span>
                點瀏覽器的<b>分享</b>(沒看到就先點「⋯」)
              </span>
            </li>
            <li>
              <IconAdd />
              <span>
                往下找,選<b>加入主畫面</b>,再點<b>加入</b>
              </span>
            </li>
          </ol>
        )}
        {install === 'in-app' && (
          <p className="sheet-note">
            這裡是 App 內建的瀏覽器,不能安裝。{line ? '按下面的按鈕改用手機瀏覽器開啟。' : `請複製網址,貼到 ${ios ? 'Safari' : 'Chrome'} 開啟。`}
          </p>
        )}
        <div className="dialog-row">
          <button className="btn btn-ghost" onClick={() => pwa.dismissSheet()}>
            {install === 'ios' ? '知道了' : '先不要'}
          </button>
          {install === 'prompt' && (
            <button className="btn btn-primary" onClick={() => void pwa.install()}>
              安裝
            </button>
          )}
          {install === 'in-app' && line && (
            <button className="btn btn-primary" onClick={() => pwa.openExternal()}>
              用瀏覽器開啟
            </button>
          )}
          {install === 'in-app' && !line && (
            <button className="btn btn-primary" onClick={() => void pwa.copyLink().then(setCopied)}>
              {copied ? '已複製' : '複製網址'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
