import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';

/** 打包完成後掃描輸出資料夾,產生 sw.js(離線快取清單 + 依內容計算的版本)。 */
export function serviceWorker(): Plugin {
  let out = '';
  let template = '';
  return {
    name: 'mj16-service-worker',
    apply: 'build',
    configResolved(c) {
      out = path.resolve(c.root, c.build.outDir);
      template = path.resolve(c.root, 'pwa/sw.js');
    },
    closeBundle() {
      const files = (readdirSync(out, { recursive: true, withFileTypes: true }) as import('node:fs').Dirent[])
        .filter((d) => d.isFile() && !d.name.startsWith('.'))
        .map((d) => path.relative(out, path.join(d.parentPath, d.name)).split(path.sep).join('/'))
        .filter((f) => f !== 'sw.js' && !f.endsWith('.map') && !f.startsWith('screenshots/'))
        .sort();
      const voice = files.filter((f) => f.startsWith('voice/') && f.endsWith('.mp3'));
      const shell = files.filter((f) => !f.startsWith('voice/'));
      const sw = readFileSync(template, 'utf8');
      const hash = (list: string[], extra = '') => {
        const h = createHash('sha256').update(extra);
        for (const f of list) h.update(f).update(readFileSync(path.join(out, f)));
        return h.digest('hex').slice(0, 12);
      };
      writeFileSync(
        path.join(out, 'sw.js'),
        sw
          .replace('/*__SHELL__*/ []', JSON.stringify(shell))
          .replace('/*__VOICE__*/ []', JSON.stringify(voice))
          .replace('__SHELL_VERSION__', hash(shell, sw))
          .replace('__VOICE_VERSION__', hash(voice)),
      );
    },
  };
}
