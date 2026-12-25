// 把垃圾話台詞倒成 JSON,給 tools/gen-voices.py 產生語音檔用。
import { PERSONAS } from '../apps/web/src/game/banter';

const out = PERSONAS.flatMap((p) =>
  Object.entries(p.lines).flatMap(([event, lines]) => lines.map((text, i) => ({ persona: p.id, event, i, text }))),
);
process.stdout.write(JSON.stringify(out));
