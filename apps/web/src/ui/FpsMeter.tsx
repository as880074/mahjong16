import { useEffect, useState } from 'react';
import { fpsProbe } from '../scene/fpsProbe';
import type { FpsStats } from '../scene/fpsProbe';

export const showFps = (): boolean => new URLSearchParams(location.search).get('fps') === '1';

/** 網址帶 ?fps=1 時顯示牌桌動畫的實測幀率(驗收手機流暢度用)。 */
export function FpsMeter() {
  const [stats, setStats] = useState<FpsStats | null>(null);
  useEffect(() => {
    const id = setInterval(() => setStats(fpsProbe.stats()), 500);
    const hide = () => fpsProbe.pause();
    document.addEventListener('visibilitychange', hide);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', hide);
    };
  }, []);
  return (
    <div className="fps">
      {stats ? `動畫 平均 ${stats.avg.toFixed(0)} fps・最慢 5% ${stats.low.toFixed(0)} fps・${stats.frames} 幀` : '動畫幀率量測中…'}
    </div>
  );
}
