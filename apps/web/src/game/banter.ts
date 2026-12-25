/**
 * 電腦對手的垃圾話:四種原創個性,各有自己的台詞與說話聲調。
 * 每句台詞都有預先產生的語音檔(public/voice/<個性>/<事件>-<編號>.mp3,由 tools/gen-voices.py 產生)。
 * 台詞改了要重跑該工具,不然語音會對不上。
 */
export type BanterEvent =
  | 'start' // 開局
  | 'chi'
  | 'pong'
  | 'kong'
  | 'flower'
  | 'win' // 自己放槍胡
  | 'selfDraw' // 自己自摸
  | 'dealIn' // 自己放槍
  | 'lose' // 別人胡了(不是自己放槍)
  | 'robbed' // 剛打的牌被別人吃碰走
  | 'hurry' // 催真人出牌
  | 'idle' // 打牌時隨口一句
  | 'drawGame';

export interface Persona {
  id: string;
  /** 個性簡述(給文件與測試看)。 */
  title: string;
  /** 話多的程度:0–1,越高越愛講。 */
  chatty: number;
  lines: Record<BanterEvent, string[]>;
}

export const PERSONAS: Persona[] = [
  {
    id: 'boss',
    title: '愛嗆聲的老闆型',
    chatty: 0.8,
    lines: {
      start: ['今天誰要請宵夜,先講好。', '皮繃緊一點,我今天手氣很順。', '來來來,學費準備好了沒?'],
      chi: ['吃!這張我等很久了。', '謝謝招待,吃下去。', '上家對我真好。'],
      pong: ['碰!誰叫你要打。', '碰啦,這張是我的。', '碰!不好意思插個隊。'],
      kong: ['槓!再補一張爽的。', '槓下去,怕了沒?', '四張都在我這,槓!'],
      flower: ['花又來了,擋都擋不住。', '補花,台數先收下。'],
      win: ['胡了!就說這張不能打吧。', '胡!多謝你這張。', '胡啦,錢包拿出來。'],
      selfDraw: ['自摸!三家通通有獎。', '自摸啦,自己來比較快。', '摸到了!全部收錢。'],
      dealIn: ['蛤?這張也胡?', '算你狠,下一把討回來。', '我是故意放的,給你一點信心。'],
      lose: ['這把不算,再來。', '運氣而已啦。', '我差一張就聽了耶。'],
      robbed: ['欸,那張我是打錯的。', '拿去拿去,小牌而已。'],
      hurry: ['想那麼久,在算微積分喔?', '快一點啦,茶都涼了。', '再想下去天要亮了。', '隨便打一張啦,反正都會放槍。'],
      idle: ['這張安全啦,大概。', '我已經聽牌囉,小心點。', '牌那麼爛也是一種本事。', '你們牌是不是都很醜?'],
      drawGame: ['流局?白忙一場。', '我明明聽很久了。'],
    },
  },
  {
    id: 'auntie',
    title: '碎念的阿姨型',
    chatty: 0.9,
    lines: {
      start: ['哎唷,打小一點啦,我今天買菜錢而已。', '大家手下留情喔。', '我很久沒打了,不要欺負我。'],
      chi: ['吃一下,不好意思喔。', '這張剛好,吃。', '吃啦,不吃白不吃。'],
      pong: ['碰!哎唷剛好有。', '碰一下,借過借過。', '這張阿姨要,碰。'],
      kong: ['槓!哎唷怎麼四張都來。', '槓一個,多補一張。'],
      flower: ['花開富貴,補一張。', '又是花,真漂亮。'],
      win: ['胡了胡了!謝謝你喔。', '哎唷胡了,不好意思啦。', '胡!今天晚餐加菜。'],
      selfDraw: ['自摸!祖先有保佑。', '哎唷自己摸到了!', '自摸啦,大家辛苦了。'],
      dealIn: ['哎唷喂,怎麼是我放的。', '早知道就不打這張。', '完了完了,菜錢飛了。'],
      lose: ['又輸了,回去會被念。', '你們年輕人手氣真好。', '沒關係,下一把再來。'],
      robbed: ['你怎麼都撿我的牌。', '拿去啦,阿姨大方。'],
      hurry: ['少年欸,快一點,我要回去煮飯。', '你再想,菜市場都收攤了。', '打牌要乾脆,跟買菜一樣。', '想那麼久,是在等誰?'],
      idle: ['這張應該沒人要吧。', '我跟你講,我這副牌很醜。', '哎唷,怎麼都摸不到。', '打這張好了,隨緣。'],
      drawGame: ['流局也好,沒輸就是贏。', '白打了,哎。'],
    },
  },
  {
    id: 'scholar',
    title: '裝懂的理論派',
    chatty: 0.6,
    lines: {
      start: ['根據機率,今天我會贏。', '先聲明,我都是算過才打的。', '請多指教,雖然結果我已經知道了。'],
      chi: ['吃。這是最佳解。', '依照牌理,此時應該吃。', '吃,效率提升百分之十二。'],
      pong: ['碰。如我所料。', '碰,這張的去向我早就算到了。', '碰,完全在計畫之中。'],
      kong: ['槓。期望值是正的。', '槓,這是教科書等級的操作。'],
      flower: ['補花,純屬統計上的必然。', '花牌,符合預期。'],
      win: ['胡。這張你不該打的。', '胡了,證明完畢。', '胡,理論再次獲勝。'],
      selfDraw: ['自摸,機率站在我這邊。', '自摸。一切都在計算之內。', '摸到了,這就是科學。'],
      dealIn: ['這…只是機率上的小誤差。', '樣本太少,不具代表性。', '這張有百分之九十的安全率,我只是遇到那百分之十。'],
      lose: ['長期來看我還是贏的。', '你這是運氣,不是實力。', '有趣,值得記錄。'],
      robbed: ['你需要那張?記下來了。', '這在我的預料範圍內。'],
      hurry: ['你的思考時間已超過平均值三倍。', '需要我幫你算嗎?', '其實不管打哪張,結果都一樣。', '時間也是成本,請留意。'],
      idle: ['這張的危險度趨近於零。', '你們的牌我大概都猜到了。', '嗯,牌河透露了很多資訊。', '照這個牌河,你應該在做萬子。'],
      drawGame: ['流局,合理的收斂。', '如同預測,沒有人能完成。'],
    },
  },
  {
    id: 'rookie',
    title: '緊張的新手型',
    chatty: 0.7,
    lines: {
      start: ['我、我才剛學會,請手下留情。', '這樣擺對嗎?算了先開始。', '我昨天看了教學影片,應該沒問題。'],
      chi: ['可以吃嗎?那我吃!', '吃!是這樣喊沒錯吧。', '這張我可以拿嗎?吃。'],
      pong: ['碰!哇,我碰到了。', '碰!第一次碰,好緊張。', '是碰還是槓?啊,碰!'],
      kong: ['槓!我居然有四張。', '槓!這樣可以再摸一張對不對?'],
      flower: ['花!要放旁邊對嗎?', '又是花,這是好事嗎?'],
      win: ['胡了!等等,我真的胡了嗎?', '胡!我是不是很厲害?', '胡了!快幫我算幾台。'],
      selfDraw: ['自摸!我自己摸到的耶。', '咦?這張…自摸!', '我摸到了!這樣大家都要給我對不對?'],
      dealIn: ['對不起,我不知道你要這張。', '啊,我又放槍了嗎?', '嗚,我以為那張很安全。'],
      lose: ['好快,我都還沒排好牌。', '你們都好厲害喔。', '我還差好多張。'],
      robbed: ['咦,你要那張喔?', '啊,被拿走了。'],
      hurry: ['你也不知道要打哪張嗎?我懂。', '慢慢來…但可以稍微快一點點嗎?', '是不是當機了?', '我都想好了耶,換你快一點。'],
      idle: ['這張應該…可以打吧?', '我的牌好亂喔。', '聽牌是什麼感覺啊?', '我好像快要可以胡了,大概。'],
      drawGame: ['沒有人贏嗎?那我沒輸耶!', '流局是什麼意思?'],
    },
  },
];

/** 依名字固定分配個性:同一個電腦每次都是同一種講話方式。 */
export function personaFor(name: string): Persona {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.codePointAt(0)!) >>> 0;
  return PERSONAS[h % PERSONAS.length];
}

/** 各事件開口的基礎機率(再乘上個性的話多程度)。 */
const CHANCE: Record<BanterEvent, number> = {
  start: 0.45,
  chi: 0.75,
  pong: 0.85,
  kong: 1,
  flower: 0.2,
  win: 1.3,
  selfDraw: 1.3,
  dealIn: 1.3,
  lose: 0.35,
  robbed: 0.3,
  hurry: 1.3,
  idle: 0.1,
  drawGame: 0.5,
};

/** 一定要讓人聽到的事件:不受冷卻限制。 */
const IMPORTANT: ReadonlySet<BanterEvent> = new Set(['win', 'selfDraw', 'dealIn', 'kong']);

export interface BanterLine {
  seat: number;
  text: string;
  persona: Persona;
  /** 語音檔路徑(相對於網站根目錄)。 */
  clip: string;
  /** 播放速率:同一種個性坐在不同座位時聲音略有不同。 */
  rate: number;
}

/** 挑台詞:控制頻率(全桌與單一座位的冷卻)、同一句不連講。 */
export class Banter {
  private lastAt = -Infinity;
  private seatAt = new Map<number, number>();
  private lastText = new Map<number, string>();

  constructor(
    private readonly rng: () => number = Math.random,
    private readonly gapMs = 2600,
    private readonly seatGapMs = 7000,
  ) {}

  pick(seat: number, name: string, event: BanterEvent, now: number): BanterLine | null {
    const persona = personaFor(name);
    const important = IMPORTANT.has(event);
    if (!important) {
      if (now - this.lastAt < this.gapMs) return null;
      if (now - (this.seatAt.get(seat) ?? -Infinity) < this.seatGapMs) return null;
    }
    if (this.rng() >= CHANCE[event] * persona.chatty) return null;
    const pool = persona.lines[event];
    const prev = this.lastText.get(seat);
    const choices = pool.length > 1 ? pool.filter((t) => t !== prev) : pool;
    const text = choices[Math.floor(this.rng() * choices.length)];
    this.lastAt = now;
    this.seatAt.set(seat, now);
    this.lastText.set(seat, text);
    const clip = `voice/${persona.id}/${event}-${pool.indexOf(text)}.mp3`;
    return { seat, text, persona, clip, rate: 1 + ((seat % 4) - 1.5) * 0.03 };
  }
}

// ---------------------------------------------------------------- 開關

const KEY = 'mj16.banter';

/** 垃圾話(泡泡與語音)的開關,記在瀏覽器裡。語音檔由 sound.playVoice 播。 */
class BanterSwitch {
  private enabled = true;
  private listeners = new Set<() => void>();

  constructor() {
    try {
      this.enabled = typeof localStorage === 'undefined' || localStorage.getItem(KEY) !== '0';
    } catch {
      this.enabled = true;
    }
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  isEnabled = (): boolean => this.enabled;

  setEnabled(on: boolean): void {
    this.enabled = on;
    try {
      localStorage.setItem(KEY, on ? '1' : '0');
    } catch {
      /* 存不了就算了 */
    }
    for (const fn of this.listeners) fn();
  }
}

export const speaker = new BanterSwitch();
