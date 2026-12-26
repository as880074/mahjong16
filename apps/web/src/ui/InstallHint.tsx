import { useSyncExternalStore } from 'react';
import { pwa } from '../pwa';

/** 安裝成 App 的引導與新版提示;不需要時什麼都不顯示。只放在大廳與轉向提示,不打擾牌局。 */
export function InstallHint({ updates = false }: { updates?: boolean }) {
  const { install, ios, updateReady } = useSyncExternalStore(pwa.subscribe, pwa.getState);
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
  if (install === 'prompt') {
    return (
      <div className="install">
        <span>裝成 App,全螢幕、離線也能玩</span>
        <button className="btn btn-brass" onClick={() => void pwa.install()}>
          安裝
        </button>
      </div>
    );
  }
  if (install === 'ios') {
    return (
      <div className="install">
        <span>
          裝成 App:點瀏覽器的<b>分享</b>鈕(有時收在「⋯」裡),再選<b>加入主畫面</b>
        </span>
      </div>
    );
  }
  if (install === 'in-app') {
    return (
      <div className="install">
        <span>
          想裝成 App,請先用 <b>{ios ? 'Safari' : 'Chrome'}</b> 開啟這個網址
        </span>
      </div>
    );
  }
  return null;
}
