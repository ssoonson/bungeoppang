import {
  ASK_TIP,
  ING_NAME,
  ITEM_HOW,
  ITEM_NAME,
  LOW_STOCK,
  PRICE,
  VIP_SECONDS,
  type Flavor,
  type Ing,
  type Item,
  type ItemKind,
  type LevelSetting,
  type Stock,
} from '../shared/types';
import { sfx } from '../sound';

export const W = 1280;
export const H = 800;

/** 문서 '단계별 값' */
export const LEVELS = {
  1: { molds: 2, cook: 8, flip: 6, guests: 1, flavors: ['redbean'] as Flavor[], patience: 40 },
  2: { molds: 4, cook: 6, flip: 4, guests: 2, flavors: ['redbean', 'cream'] as Flavor[], patience: 30 },
  3: { molds: 6, cook: 5, flip: 3, guests: 3, flavors: ['redbean', 'cream', 'cheese'] as Flavor[], patience: 25 },
};
type Lv = keyof typeof LEVELS;

const SMOKE = 2; // 뒤집을 시간이 지나면 2초 연기 경고
const DONE_LIMIT = 10; // 완성품은 10초 안에 꺼내기
const CLOSE_TIME = 0.6;
const TIP = 200;
const COMBO_BONUS = 500;

type MoldState = 'empty' | 'front' | 'ready1' | 'flipped' | 'open' | 'closing' | 'back' | 'ready2' | 'done' | 'burnt';

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Mold extends Rect {
  i: number;
  state: MoldState;
  t: number; // 이 상태에 들어온 시각(게임 초)
  filling: Flavor | null;
  flipAnim: number;
  smoked: boolean;
  flipHand: number; // 이 틀을 뒤집은 손(열림 판단에 씀)
  auto: boolean; // 자동 뒤집개
  golden: boolean; // 황금 반죽
}

interface Fish {
  flavor: Flavor;
  burnt: boolean;
  golden?: boolean;
}

type Origin = { type: 'mold'; i: number; state: MoldState; t: number } | { type: 'slot'; i: number } | { type: 'bin' };

type Held = { kind: 'ing'; ing: Ing } | { kind: 'fish'; fish: Fish; from: Origin } | { kind: 'item'; item: Item };

interface Guest {
  id: number;
  slot: number;
  avatar: number;
  order: Flavor[];
  total: number;
  patience: number;
  left: number;
  mood: 'wait' | 'shake' | 'happy' | 'sad';
  moodT: number;
  leaving: boolean;
  enter: number;
  say: string;
  /** 문제 손님: 재료 담당이 맞히면 주문이 보임 */
  ask?: { id: string; state: 'wait' | 'ok' | 'fail'; by?: string };
}

/** 왕관 손님(특별 손님) */
interface Vip {
  id: string;
  start: number;
  state: 'wait' | 'ok' | 'fail';
  at: number; // 결과가 난 시각
  item?: ItemKind;
  overflow?: boolean;
}

type FloatKind = 'money' | 'good' | 'info' | 'warn' | 'big';
interface Floater {
  text: string;
  x: number;
  y: number;
  t: number;
  kind: FloatKind;
}

export interface Stats {
  sales: number;
  sold: number;
  burnt: number;
  happy: number;
  streak: number;
  byFlavor: Record<Flavor, number>;
  recent: Flavor[];
}

export interface Input {
  x: number; // 논리 좌표(1280x800)
  y: number;
  present: boolean;
  down: boolean;
  flip: boolean;
  source: 'hand' | 'touch';
  hint: string;
}

export interface GameOpts {
  level: LevelSetting;
  learn: boolean;
  stock?: () => Stock;
  use?: (ing: Ing) => void;
  onStats?: (s: Stats) => void;
  /** 점점 어렵게: 지금 몇 초째인지(서버 시계 기준) */
  elapsed?: () => number;
  /** 문제 손님이 나올 확률(0이면 없음) */
  askRate?: number;
  /** 왕관 손님 간격(초, 0이면 없음) */
  vipEvery?: number;
  openAsk?: (id: string, kind: 'q' | 'vip') => void;
  cancelAsk?: (id: string) => void;
  items?: () => Item[];
  useItem?: (uid: string) => void;
}

/** 손 하나가 가진 상태(두 손이면 두 개) */
interface HandCtx {
  cursor: Input;
  held: Held | null;
  hover: Target | null;
  prevDown: boolean;
  lostSince: number;
  lastMove: { x: number; y: number; t: number };
}
const NO_INPUT: Input = { x: W / 2, y: H / 2, present: false, down: false, flip: false, source: 'touch', hint: '' };
function newHand(): HandCtx {
  return { cursor: { ...NO_INPUT }, held: null, hover: null, prevDown: false, lostSince: 0, lastMove: { x: 0, y: 0, t: 0 } };
}

type Target =
  | { type: 'mold'; i: number; r: Rect }
  | { type: 'bin'; ing: Ing; r: Rect }
  | { type: 'slot'; i: number; r: Rect }
  | { type: 'guest'; g: Guest; r: Rect }
  | { type: 'trash'; r: Rect }
  | { type: 'item'; item: Item; r: Rect };

const BINS: Ing[] = ['batter', 'redbean', 'cream', 'cheese'];
const FLAVOR_COLOR: Record<Flavor, string> = { redbean: '#5b1820', cream: '#f6e39a', cheese: '#f59e2a' };
const FLAVOR_SHORT: Record<Flavor, string> = { redbean: '팥', cream: '슈', cheese: '치' };

// ── 그림 불러오기 ──
const IMG: Record<string, HTMLImageElement> = {};
export function loadArt(): Promise<void> {
  const names = [
    'fish', 'mold-open', 'mold-closed', 'batter', 'redbean', 'cream', 'cheese', 'trash', 'guest1', 'guest2', 'guest3', 'guest4',
    'vip', 'itembox', 'item-flipper', 'item-ice', 'item-candy', 'item-golden', 'item-bigbatter',
  ];
  return Promise.all(
    names.map(
      (n) =>
        new Promise<void>((res) => {
          const im = new Image();
          im.onload = () => res();
          im.onerror = () => res();
          im.src = `/art/${n}.png`;
          IMG[n] = im;
        }),
    ),
  ).then(() => undefined);
}

export class Game {
  t = 0; // 게임 시간(초)
  running = false;
  ended = false;
  molds: Mold[] = [];
  guests: Guest[] = [];
  slots: (Fish | null)[] = [null, null, null];
  held: Held | null = null;
  stats: Stats = { sales: 0, sold: 0, burnt: 0, happy: 0, streak: 0, byFlavor: { redbean: 0, cream: 0, cheese: 0 }, recent: [] };
  floaters: Floater[] = [];
  private nextGuestAt: number[] = [0.8, 2.5, 4];
  private guestId = 0;
  private prevDown = false;
  private lostSince = 0;
  private lastMove = { x: 0, y: 0, t: 0 };
  private flash: { ing: Ing; t: number } | null = null;
  cursor: Input = { x: W / 2, y: H / 2, present: false, down: false, flip: false, source: 'touch', hint: '' };
  hover: Target | null = null;
  /** 두 손: 처리할 때마다 held/hover/cursor 등을 그 손의 것으로 바꿔 끼움 */
  hands: HandCtx[] = [newHand(), newHand()];
  vip: Vip | null = null;
  private nextVipAt = 0;
  private iceUntil = 0;
  private askSeq = 0;
  cur = 0;
  lv: Lv = 1;
  shake = 0;

  constructor(public opts: GameOpts) {
    this.lv = this.levelNow();
    this.layoutMolds();
  }

  levelNow(): Lv {
    const l = this.opts.level;
    if (l !== 'auto') return l;
    const e = this.opts.elapsed ? this.opts.elapsed() : this.t;
    return Math.min(3, 1 + Math.floor(Math.max(0, e) / 60)) as Lv;
  }

  get L() {
    return LEVELS[this.lv];
  }

  layoutMolds() {
    const n = this.L.molds;
    if (this.molds.length > n) this.molds.length = n;
    while (this.molds.length < n)
      this.molds.push({ i: this.molds.length, x: 0, y: 0, w: 0, h: 0, state: 'empty', t: this.t, filling: null, flipAnim: 0, smoked: false, flipHand: 0, auto: false, golden: false });
    const cols = n === 6 ? 3 : 2;
    const rows = Math.ceil(n / cols);
    const area = { x: 30, y: 92, w: 870, h: 490 };
    const cw = area.w / cols;
    const ch = area.h / rows;
    const mw = Math.min(cw - 30, (ch - 20) * 1.15, 270);
    const mh = mw / 1.15;
    this.molds.forEach((m, k) => {
      const c = k % cols;
      const r = Math.floor(k / cols);
      m.w = mw;
      m.h = mh;
      m.x = area.x + c * cw + (cw - mw) / 2;
      m.y = area.y + r * ch + (ch - mh) / 2;
    });
  }

  binRect(k: number): Rect {
    return { x: 24 + k * 146, y: 604, w: 136, h: 180 };
  }
  slotRect(k: number): Rect {
    return { x: 632 + k * 92, y: 640, w: 84, h: 84 };
  }
  itemRect(k: number): Rect {
    return { x: 742 + k * 84, y: 5, w: 76, h: 76 };
  }
  vipRect(): Rect {
    return { x: 918, y: 606, w: 224, h: 182 };
  }
  trashRect(): Rect {
    return { x: 1150, y: 620, w: 110, h: 165 };
  }
  guestRect(slot: number): Rect {
    return { x: 925, y: 92 + slot * 172, w: 345, h: 160 };
  }

  binAllowed(ing: Ing) {
    if (ing === 'batter') return true;
    return this.L.flavors.includes(ing as Flavor);
  }

  start() {
    this.running = true;
    this.ended = false;
  }

  stop() {
    this.running = false;
    this.ended = true;
    for (let i = 0; i < this.hands.length; i++) {
      this.useHand(i);
      if (this.held) this.returnHeld();
    }
    this.saveHand();
  }

  /** 지금 다루는 손을 바꿈 */
  useHand(i: number) {
    this.saveHand();
    const h = this.hands[i];
    this.cur = i;
    this.cursor = h.cursor;
    this.held = h.held;
    this.hover = h.hover;
    this.prevDown = h.prevDown;
    this.lostSince = h.lostSince;
    this.lastMove = h.lastMove;
  }

  saveHand() {
    const h = this.hands[this.cur];
    h.cursor = this.cursor;
    h.held = this.held;
    h.hover = this.hover;
    h.prevDown = this.prevDown;
    h.lostSince = this.lostSince;
    h.lastMove = this.lastMove;
  }

  /** 아이템 칸: 손에 든 것은 빼고 */
  itemList(): Item[] {
    const all = this.opts.items?.() ?? [];
    const held = new Set(this.hands.map((h, i) => (i === this.cur ? this.held : h.held)).filter((x): x is Extract<Held, { kind: 'item' }> => x?.kind === 'item').map((x) => x.item.uid));
    return all.filter((it) => !held.has(it.uid));
  }

  /** 누군가 반죽을 들고 있는지(빈 틀에 미리 보기) */
  anyHolding(ing: Ing) {
    this.saveHand();
    return this.hands.some((h) => h.held?.kind === 'ing' && h.held.ing === ing);
  }

  emit() {
    this.opts.onStats?.({ ...this.stats, byFlavor: { ...this.stats.byFlavor }, recent: [...this.stats.recent] });
  }

  float(text: string, x: number, y: number, kind: FloatKind = 'info') {
    this.floaters.push({ text, x, y, t: this.t, kind });
  }

  // ── 목표 찾기(마그네틱: 가까이만 가도 붙음) ──
  targets(): Target[] {
    const list: Target[] = [];
    this.molds.forEach((m, i) => list.push({ type: 'mold', i, r: m }));
    BINS.forEach((ing, k) => list.push({ type: 'bin', ing, r: this.binRect(k) }));
    this.slots.forEach((_, i) => list.push({ type: 'slot', i, r: this.slotRect(i) }));
    for (const g of this.guests) if (!g.leaving) list.push({ type: 'guest', g, r: this.guestRect(g.slot) });
    list.push({ type: 'trash', r: this.trashRect() });
    this.itemList().forEach((item, k) => list.push({ type: 'item', item, r: this.itemRect(k) }));
    return list;
  }

  findTarget(x: number, y: number): Target | null {
    const pad = this.cursor.source === 'hand' ? 34 : 8;
    let best: Target | null = null;
    let bestD = Infinity;
    for (const tg of this.targets()) {
      const r = tg.r;
      const dx = Math.max(r.x - x, 0, x - (r.x + r.w));
      const dy = Math.max(r.y - y, 0, y - (r.y + r.h));
      const d = Math.hypot(dx, dy);
      if (d > pad) continue;
      const dc = Math.hypot(x - (r.x + r.w / 2), y - (r.y + r.h / 2)) + d * 4;
      if (dc < bestD) {
        bestD = dc;
        best = tg;
      }
    }
    return best;
  }

  // ── 매 화면 갱신 ──
  update(dt: number, input: Input | Input[]) {
    const inputs = Array.isArray(input) ? input : [input];
    const lvNow = this.levelNow();
    if (lvNow !== this.lv) {
      this.lv = lvNow;
      this.layoutMolds();
      this.float(`${lvNow}단계!`, 465, 330, 'big');
      sfx.ready();
    }
    if (this.running) this.t += dt;
    for (let i = 0; i < this.hands.length; i++) {
      this.useHand(i);
      this.updateHand(inputs[i] ?? NO_INPUT);
    }
    this.saveHand();
    if (!this.running) {
      this.updateFloaters();
      return;
    }
    this.updateMolds(dt);
    this.updateGuests(dt);
    this.updateVip();
    this.updateFloaters();
    if (this.shake > 0) this.shake = Math.max(0, this.shake - dt);
  }

  /** 손 하나의 집기·놓기·뒤집기 */
  updateHand(input: Input) {
    this.cursor = input;
    if (!this.running) {
      this.hover = null;
      return;
    }
    if (Math.hypot(input.x - this.lastMove.x, input.y - this.lastMove.y) > 10) this.lastMove = { x: input.x, y: input.y, t: this.t };
    this.hover = input.present ? this.findTarget(input.x, input.y) : null;

    // 손을 놓치면 0.5초 뒤 집던 재료를 제자리로
    if (!input.present) {
      if (!this.lostSince) this.lostSince = this.t;
      if (this.held && this.t - this.lostSince > 0.5) this.returnHeld();
    } else this.lostSince = 0;

    if (input.present) {
      if (input.down && !this.prevDown) this.grab();
      if (!input.down && this.prevDown) this.release();
      if (input.flip) this.flipAt(input);
    }
    this.prevDown = input.down && input.present;
  }

  updateFloaters() {
    this.floaters = this.floaters.filter((f) => this.t - f.t < 1.4);
  }

  setMold(m: Mold, s: MoldState) {
    m.state = s;
    m.t = this.t;
    m.smoked = false;
  }

  burn(m: Mold) {
    this.setMold(m, 'burnt');
    this.stats.burnt++;
    sfx.burnt();
    this.float('탔어요!', m.x + m.w / 2, m.y + 10, 'warn');
    this.emit();
  }

  get iced() {
    return this.t < this.iceUntil;
  }

  updateMolds(dt = 0) {
    const L = this.L;
    for (const m of this.molds) {
      // 얼음 시계: 뒤집을 차례·완성 상태에서는 시간이 멈춰 타지 않음(익는 것은 계속)
      if (this.iced && (m.state === 'ready1' || m.state === 'ready2' || m.state === 'done')) m.t += dt;
      const e = this.t - m.t;
      // 자동 뒤집개: 뒤집을 차례가 되면 알아서
      if (m.auto && (m.state === 'ready1' || m.state === 'ready2') && e >= 0.4) {
        this.doFlip(m, -1);
        continue;
      }
      switch (m.state) {
        case 'front':
          if (e >= L.cook) {
            this.setMold(m, 'ready1');
            sfx.ready();
          }
          break;
        case 'back':
          if (e >= L.cook) {
            this.setMold(m, 'ready2');
            sfx.ready();
          }
          break;
        case 'ready1':
        case 'ready2':
          if (e >= L.flip && !m.smoked) {
            m.smoked = true;
            sfx.smoke();
          }
          if (e >= L.flip + SMOKE) this.burn(m);
          break;
        case 'flipped': {
          // 손이 틀 밖으로 나가거나 0.5초 멈추면 열림
          const h = this.hands[m.flipHand] ?? { cursor: NO_INPUT, hover: null, lastMove: { t: 0 } };
          const over = h.cursor.present && h.hover?.type === 'mold' && h.hover.i === m.i;
          const still = this.t - h.lastMove.t >= 0.5 && e >= 0.3;
          if (e >= 0.3 && (!over || still || h.cursor.source === 'touch' || e > 2)) {
            this.setMold(m, 'open');
            sfx.clack();
          }
          break;
        }
        case 'closing':
          if (e >= CLOSE_TIME) {
            if (m.filling) this.opts.use?.(m.filling);
            this.setMold(m, 'back');
            sfx.clack();
          }
          break;
        case 'done':
          if (e >= DONE_LIMIT) this.burn(m);
          break;
      }
      if (m.flipAnim > 0) m.flipAnim = Math.max(0, m.flipAnim - 1 / 60);
    }
  }

  updateGuests(dt: number) {
    const L = this.L;
    for (const g of this.guests) {
      if (g.leaving) continue;
      g.left -= dt;
      if (g.left <= 0) {
        if (g.ask?.state === 'wait') this.opts.cancelAsk?.(g.ask.id);
        g.leaving = true;
        g.mood = 'sad';
        g.moodT = this.t;
        this.stats.streak = 0;
        sfx.leave();
        this.float('떠났어요…', this.guestRect(g.slot).x + 170, this.guestRect(g.slot).y + 120, 'info');
      }
    }
    this.guests = this.guests.filter((g) => !(g.leaving && this.t - g.moodT > 1.2));
    for (let s = 0; s < 3; s++) {
      const busy = this.guests.some((g) => g.slot === s);
      if (busy) continue;
      if (s >= L.guests) continue;
      if (this.nextGuestAt[s] <= 0) this.nextGuestAt[s] = this.t + 1 + Math.random() * 1.5;
      if (this.t >= this.nextGuestAt[s]) {
        this.nextGuestAt[s] = 0;
        this.spawnGuest(s);
      }
    }
  }

  spawnGuest(slot: number) {
    const L = this.L;
    const n = 1 + Math.floor(Math.random() * 3);
    const order: Flavor[] = [];
    for (let i = 0; i < n; i++) order.push(L.flavors[Math.floor(Math.random() * L.flavors.length)]);
    order.sort();
    this.guests.push({
      id: ++this.guestId,
      slot,
      avatar: this.pickAvatar(),
      order,
      total: n,
      patience: L.patience,
      left: L.patience,
      mood: 'wait',
      moodT: this.t,
      leaving: false,
      enter: this.t,
      say: '',
    });
    // 문제 손님: 주문을 가리고 재료 담당 기기로 문제를 보냄
    const rate = this.opts.askRate ?? 0;
    if (rate > 0 && this.opts.openAsk && Math.random() < rate) {
      const g = this.guests[this.guests.length - 1];
      g.ask = { id: this.newAskId(), state: 'wait' };
      this.opts.openAsk(g.ask.id, 'q');
    }
  }

  /** 지금 서 있는 손님과 겹치지 않는 얼굴 */
  pickAvatar() {
    const used = new Set(this.guests.filter((g) => !g.leaving).map((g) => g.avatar));
    const free = [1, 2, 3, 4].filter((a) => !used.has(a));
    const pool = free.length ? free : [1, 2, 3, 4];
    return pool[Math.floor(Math.random() * pool.length)];
  }

  newAskId() {
    return `${Date.now().toString(36)}-${++this.askSeq}`;
  }

  /** 왕관 손님: 정해진 간격마다 나와서 20초 기다림 */
  updateVip() {
    const every = this.opts.vipEvery ?? 0;
    if (!every || !this.opts.openAsk) return;
    if (!this.nextVipAt) this.nextVipAt = Math.min(25, every * 0.6);
    const v = this.vip;
    if (!v) {
      if (this.t >= this.nextVipAt) {
        this.vip = { id: this.newAskId(), start: this.t, state: 'wait', at: 0 };
        this.opts.openAsk(this.vip.id, 'vip');
        sfx.ready();
      }
      return;
    }
    if (v.state === 'wait' && this.t - v.start >= VIP_SECONDS) {
      v.state = 'fail';
      v.at = this.t;
      this.opts.cancelAsk?.(v.id);
      sfx.leave();
    }
    if (v.state !== 'wait' && this.t - v.at > (v.state === 'ok' ? 2.6 : 1.4)) {
      this.vip = null;
      this.nextVipAt = this.t + every;
    }
  }

  /** 서버가 알려 준 손님 문제 결과 */
  resolveAsk(id: string, ok: boolean, by?: string, item?: ItemKind, overflow?: boolean) {
    const g = this.guests.find((x) => x.ask?.id === id);
    if (g?.ask && g.ask.state === 'wait') {
      g.ask.state = ok ? 'ok' : 'fail';
      g.ask.by = by;
      const r = this.guestRect(g.slot);
      if (ok) {
        this.stats.sales += ASK_TIP;
        this.float(`정답 팁 +${ASK_TIP}원`, r.x + 150, r.y + 120, 'money');
        sfx.tip();
        this.emit();
      } else this.float('주문을 알려 줄게요', r.x + 170, r.y + 120, 'info');
      return;
    }
    const v = this.vip;
    if (v && v.id === id && v.state === 'wait') {
      v.state = ok ? 'ok' : 'fail';
      v.at = this.t;
      v.item = item;
      v.overflow = overflow;
      const r = this.vipRect();
      if (ok && item) {
        sfx.tip();
        this.float(overflow ? '칸이 가득! 반죽 +3' : item === 'bigbatter' ? '큰 반죽통! 반죽 +6' : `${ITEM_NAME[item]}!`, r.x + r.w / 2, r.y - 10, 'money');
      } else if (!ok) sfx.leave();
    }
  }

  // ── 집기 ──
  grab() {
    const tg = this.hover;
    if (!tg || this.held) return;
    if (tg.type === 'bin') {
      if (!this.binAllowed(tg.ing)) {
        this.float(tg.ing === 'cream' ? '2단계부터' : '3단계부터', tg.r.x + tg.r.w / 2, tg.r.y, 'info');
        return;
      }
      if (this.opts.learn && (this.opts.stock?.()[tg.ing] ?? 0) <= 0) {
        this.flash = { ing: tg.ing, t: this.t };
        this.float(`${ING_NAME[tg.ing]} 부족!`, tg.r.x + tg.r.w / 2, tg.r.y, 'warn');
        sfx.wrong();
        return;
      }
      this.held = { kind: 'ing', ing: tg.ing };
      sfx.grab();
      return;
    }
    if (tg.type === 'mold') {
      const m = this.molds[tg.i];
      if (m.state === 'done' || m.state === 'burnt') {
        this.held = {
          kind: 'fish',
          fish: { flavor: m.filling || 'redbean', burnt: m.state === 'burnt', golden: m.golden && m.state !== 'burnt' },
          from: { type: 'mold', i: m.i, state: m.state, t: m.t },
        };
        this.setMold(m, 'empty');
        m.filling = null;
        m.golden = false;
        m.auto = false;
        sfx.grab();
      } else if (m.state === 'closing' && m.filling) {
        // 닫히는 중에 속을 다시 집으면 취소
        this.held = { kind: 'ing', ing: m.filling };
        m.filling = null;
        this.setMold(m, 'open');
        sfx.grab();
      }
      return;
    }
    if (tg.type === 'item') {
      this.held = { kind: 'item', item: tg.item };
      sfx.grab();
      return;
    }
    if (tg.type === 'slot') {
      const f = this.slots[tg.i];
      if (f) {
        this.held = { kind: 'fish', fish: f, from: { type: 'slot', i: tg.i } };
        this.slots[tg.i] = null;
        sfx.grab();
      }
    }
  }

  // ── 놓기 ──
  release() {
    const held = this.held;
    if (!held) return;
    const tg = this.hover;
    if (held.kind === 'ing') {
      if (tg?.type === 'mold') {
        const m = this.molds[tg.i];
        if (held.ing === 'batter' && m.state === 'empty') {
          if (this.opts.learn && (this.opts.stock?.().batter ?? 0) <= 0) {
            this.float('반죽 부족!', m.x + m.w / 2, m.y, 'warn');
          } else {
            this.opts.use?.('batter');
            this.setMold(m, 'front');
            m.filling = null;
            sfx.pour();
          }
        } else if (held.ing !== 'batter' && m.state === 'open') {
          m.filling = held.ing as Flavor;
          this.setMold(m, 'closing');
          sfx.drop();
        } else if (held.ing === 'batter' && m.state !== 'empty') {
          this.float('빈 틀에 부어요', m.x + m.w / 2, m.y + 20, 'info');
        } else if (held.ing !== 'batter') {
          this.float(m.state === 'empty' ? '반죽 먼저!' : '뒤집어서 열면 넣어요', m.x + m.w / 2, m.y + 20, 'info');
        }
      }
      this.held = null;
      return;
    }
    if (held.kind === 'item') {
      this.held = null;
      if (this.applyItem(held.item, tg)) {
        this.opts.useItem?.(held.item.uid);
        sfx.tip();
      } else this.float(ITEM_HOW[held.item.kind], this.cursor.x, this.cursor.y - 40, 'info');
      return;
    }
    // 붕어빵을 들고 있을 때
    const fish = held.fish;
    if (tg?.type === 'guest') {
      const g = tg.g;
      if (g.ask?.state === 'wait') {
        g.mood = 'shake';
        g.moodT = this.t;
        g.say = '문제를 맞혀야 알려 줘요';
        sfx.wrong();
        this.returnHeld();
        return;
      }
      const k = fish.burnt ? -1 : g.order.indexOf(fish.flavor);
      if (k < 0) {
        g.mood = 'shake';
        g.moodT = this.t;
        g.say = fish.burnt ? '탄 건 싫어요!' : '이 맛 아니에요';
        sfx.wrong();
        this.returnHeld();
        return;
      }
      g.order.splice(k, 1);
      const price = PRICE[fish.flavor] * (fish.golden ? 2 : 1);
      this.stats.sales += price;
      this.stats.sold++;
      this.stats.byFlavor[fish.flavor]++;
      this.stats.recent = [...this.stats.recent, fish.flavor].slice(-20);
      this.float(`+${price.toLocaleString()}원`, tg.r.x + 70, tg.r.y + 118, 'money');
      sfx.coin();
      if (!g.order.length) {
        let bonus = 0;
        if (g.left / g.patience >= 0.5) bonus += TIP;
        this.stats.happy++;
        this.stats.streak++;
        if (this.stats.streak % 3 === 0) bonus += COMBO_BONUS;
        if (bonus) {
          this.stats.sales += bonus;
          setTimeout(() => sfx.tip(), 150);
          this.float(
            this.stats.streak % 3 === 0 ? `연속 만족 +${bonus}원` : `팁 +${bonus}원`,
            tg.r.x + 170,
            tg.r.y + 150,
            'good',
          );
        }
        g.leaving = true;
        g.mood = 'happy';
        g.moodT = this.t;
      }
      this.held = null;
      this.emit();
      return;
    }
    if (tg?.type === 'slot' && !this.slots[tg.i]) {
      this.slots[tg.i] = fish;
      this.held = null;
      sfx.drop();
      return;
    }
    if (tg?.type === 'trash') {
      this.held = null;
      sfx.drop();
      if (!fish.burnt) this.float('버렸어요', tg.r.x + 50, tg.r.y, 'info');
      return;
    }
    this.returnHeld();
  }

  returnHeld() {
    const held = this.held;
    this.held = null;
    if (!held || held.kind === 'ing' || held.kind === 'item') return;
    const from = held.from;
    if (from.type === 'mold') {
      const m = this.molds[from.i];
      if (m && m.state === 'empty') {
        m.state = from.state;
        m.t = from.t;
        m.filling = held.fish.flavor;
        m.golden = !!held.fish.golden;
        return;
      }
    }
    if (from.type === 'slot' && !this.slots[from.i]) {
      this.slots[from.i] = held.fish;
      return;
    }
    const free = this.slots.findIndex((s) => !s);
    if (free >= 0) this.slots[free] = held.fish;
    // 자리가 없으면(드묾) 그대로 사라짐
  }

  /** 아이템 쓰기: 놓은 곳이 맞으면 true */
  applyItem(item: Item, tg: Target | null): boolean {
    const c = this.cursor;
    if (item.kind === 'flipper' && tg?.type === 'mold') {
      const m = this.molds[tg.i];
      if (m.state === 'burnt' || m.state === 'done') return false;
      m.auto = true;
      this.float('자동 뒤집개!', m.x + m.w / 2, m.y + 20, 'good');
      return true;
    }
    if (item.kind === 'ice' && (tg?.type === 'mold' || (c.x < 905 && c.y > 86 && c.y < 596))) {
      this.iceUntil = this.t + 10;
      this.float('얼음 시계! 10초 동안 안 타요', 465, 330, 'good');
      return true;
    }
    if (item.kind === 'candy' && tg?.type === 'guest' && !tg.g.leaving) {
      tg.g.left = tg.g.patience;
      tg.g.mood = 'wait';
      this.float('사탕 고마워요!', tg.r.x + 170, tg.r.y + 120, 'good');
      return true;
    }
    if (item.kind === 'golden' && tg?.type === 'mold' && this.molds[tg.i].state === 'empty') {
      const m = this.molds[tg.i];
      this.setMold(m, 'front');
      m.filling = null;
      m.golden = true;
      sfx.pour();
      this.float('황금 붕어빵 값 두 배!', m.x + m.w / 2, m.y + 20, 'good');
      return true;
    }
    return false;
  }

  /** 뒤집기(hand = 뒤집은 손, -1이면 자동 뒤집개) */
  doFlip(m: Mold, hand: number) {
    if (m.state === 'ready1') {
      this.setMold(m, 'flipped');
      m.flipHand = hand;
      m.flipAnim = 0.35;
      sfx.flip();
    } else if (m.state === 'ready2') {
      this.setMold(m, 'done');
      m.flipAnim = 0.35;
      m.auto = false;
      sfx.flip();
      this.float('완성!', m.x + m.w / 2, m.y + 10, 'good');
    }
  }

  flipAt(input: Input) {
    const tg = this.findTarget(input.x, input.y);
    if (tg?.type !== 'mold') return;
    const m = this.molds[tg.i];
    if (m.state === 'ready1' || m.state === 'ready2') this.doFlip(m, this.cur);
    else if (m.state === 'front' || m.state === 'back') {
      this.float('아직 덜 익었어요', m.x + m.w / 2, m.y + 20, 'info');
    }
  }

  // ── 그리기: 봉투 종이 위에 그린 가게 ──
  draw(ctx: CanvasRenderingContext2D) {
    ctx.save();
    if (this.shake > 0) ctx.translate(Math.sin(this.t * 60) * 6, 0);
    drawKraft(ctx);
    // 봉투 접는 선이 곧 구역 나눔
    foldLine(ctx, 12, 86, W - 12, 86);
    foldLine(ctx, 912, 92, 912, H - 12);
    foldLine(ctx, 12, 596, 900, 596);
    label(ctx, '굽는 판', 30, 112, 22, INK);
    label(ctx, '재료 통', 30, 622, 22, INK);

    if (this.iced) {
      ctx.save();
      rr(ctx, 18, 92, 884, 500, 22);
      ctx.fillStyle = 'rgba(150, 210, 255, 0.22)';
      ctx.fill();
      ctx.restore();
    }
    this.molds.forEach((m) => this.drawMold(ctx, m));
    if (this.iced) {
      drawImgFit(ctx, 'item-ice', 470, 128, 60);
      chip(ctx, `얼음 시계 ${Math.ceil(this.iceUntil - this.t)}초`, 560, 128, 22, PAPER, INK);
    }
    this.drawItems(ctx);
    this.drawVip(ctx);
    BINS.forEach((ing, k) => this.drawBin(ctx, ing, k));
    this.drawSlots(ctx);
    this.drawTrash(ctx);
    this.guests.forEach((g) => this.drawGuest(ctx, g));
    for (let i = 0; i < this.hands.length; i++) {
      this.useHand(i);
      this.drawHover(ctx);
    }
    this.drawFloaters(ctx);
    for (let i = 0; i < this.hands.length; i++) {
      this.useHand(i);
      this.drawCursor(ctx);
    }
    this.saveHand();
    ctx.restore();
  }

  /** 위쪽 아이템 칸 3개 */
  drawItems(ctx: CanvasRenderingContext2D) {
    const all = this.opts.items ? this.itemList() : null;
    if (!all) return;
    ctx.save();
    for (let k = 0; k < 3; k++) {
      const r = this.itemRect(k);
      rr(ctx, r.x, r.y, r.w, r.h, 14);
      ctx.fillStyle = all[k] ? PAPER : 'rgba(251, 249, 242, 0.25)';
      ctx.fill();
      ctx.setLineDash(all[k] ? [] : [6, 5]);
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = KRAFT_DEEP;
      ctx.stroke();
      ctx.setLineDash([]);
      if (all[k]) drawImgFit(ctx, `item-${all[k].kind}`, r.x + r.w / 2, r.y + r.h / 2, r.w - 14);
    }
    if (!all.length) {
      ctx.fillStyle = INK;
      ctx.font = `15px ${MARK}`;
      ctx.textAlign = 'center';
      ctx.fillText('아이템 칸', this.itemRect(1).x + 38, this.itemRect(1).y + 42);
    }
    ctx.restore();
  }

  /** 왕관 손님: 재료 담당이 문제를 맞히면 아이템 상자 */
  drawVip(ctx: CanvasRenderingContext2D) {
    const v = this.vip;
    if (!v) return;
    const r = this.vipRect();
    const enter = Math.min(1, (this.t - v.start) / 0.35);
    const out = v.state !== 'wait' ? Math.min(1, (this.t - v.at) / (v.state === 'ok' ? 2.6 : 1.4)) : 0;
    ctx.save();
    ctx.globalAlpha = enter * (1 - Math.max(0, out - 0.6) / 0.4);
    paperShadow(ctx, r.x, r.y, r.w, r.h, 16);
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#d9a514';
    rr(ctx, r.x, r.y, r.w, r.h, 16);
    ctx.stroke();
    drawImgFit(ctx, 'vip', r.x + 58, r.y + 78, 104, v.state === 'fail' ? 'grayscale(0.8)' : 'none');
    ctx.fillStyle = INK;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    if (v.state === 'wait') {
      ctx.font = `20px ${MARK}`;
      ctx.fillText('왕관 손님', r.x + 116, r.y + 28);
      ctx.font = `16px ${MARK}`;
      ctx.fillText('재료 담당이', r.x + 116, r.y + 58);
      ctx.fillText('어려운 문제를', r.x + 116, r.y + 80);
      ctx.fillText('맞히면 선물!', r.x + 116, r.y + 102);
      drawImgFit(ctx, 'itembox', r.x + 170, r.y + 134, 40);
      const p = Math.max(0, 1 - (this.t - v.start) / VIP_SECONDS);
      rr(ctx, r.x + 12, r.y + r.h - 26, r.w - 24, 16, 8);
      ctx.fillStyle = 'rgba(29,19,11,0.12)';
      ctx.fill();
      rr(ctx, r.x + 12, r.y + r.h - 26, Math.max(16, (r.w - 24) * p), 16, 8);
      ctx.fillStyle = p > 0.3 ? NOTE : INK;
      ctx.fill();
    } else if (v.state === 'ok') {
      const k = Math.min(1, (this.t - v.at) / 0.5);
      const kind = v.overflow ? 'batter' : v.item ? `item-${v.item}` : 'itembox';
      drawImgFit(ctx, k < 1 ? 'itembox' : kind, r.x + 168, r.y + 82, 70 + 20 * Math.sin(k * Math.PI));
      ctx.font = `18px ${MARK}`;
      ctx.textAlign = 'center';
      ctx.fillText(k < 1 ? '상자를 여는 중…' : v.overflow ? '반죽 +3' : v.item ? ITEM_NAME[v.item] : '', r.x + 168, r.y + 150);
    } else {
      ctx.font = `20px ${MARK}`;
      ctx.fillText('아쉽게 떠났어요', r.x + 112, r.y + 82);
    }
    ctx.restore();
  }

  drawHover(ctx: CanvasRenderingContext2D) {
    const tg = this.hover;
    if (!tg) return;
    const r = tg.r;
    ctx.save();
    ctx.lineWidth = 6;
    ctx.strokeStyle = this.held ? RED : INK;
    ctx.setLineDash([16, 10]);
    ctx.lineDashOffset = -this.t * 40;
    rr(ctx, r.x - 8, r.y - 8, r.w + 16, r.h + 16, 20);
    ctx.stroke();
    ctx.restore();
  }

  drawFishImg(ctx: CanvasRenderingContext2D, cx: number, cy: number, w: number, filter = 'none', alpha = 1) {
    const im = IMG.fish;
    if (!im?.naturalWidth) return;
    const h = (w * im.naturalHeight) / im.naturalWidth;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.filter = filter;
    ctx.drawImage(im, cx - w / 2, cy - h / 2, w, h);
    ctx.restore();
  }

  /** 맛 표시: 매직으로 쓴 글자 딱지(색만으로 구분하지 않음) */
  drawBadge(ctx: CanvasRenderingContext2D, flavor: Flavor, x: number, y: number, r = 16) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(-0.12);
    rr(ctx, -r * 1.05, -r * 0.85, r * 2.1, r * 1.7, r * 0.45);
    ctx.fillStyle = FLAVOR_COLOR[flavor];
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = PAPER;
    ctx.stroke();
    ctx.fillStyle = flavor === 'redbean' ? PAPER : INK;
    ctx.font = `${Math.round(r * 1.15)}px ${MARK}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(FLAVOR_SHORT[flavor], 0, 2);
    ctx.restore();
  }

  drawMold(ctx: CanvasRenderingContext2D, m: Mold) {
    const L = this.L;
    const e = this.t - m.t;
    const cx = m.x + m.w / 2;
    const cy = m.y + m.h / 2;
    const closed = m.state === 'flipped' || m.state === 'closing' || m.state === 'back' || m.state === 'ready2';
    // 틀 아래 종이 그림자
    ctx.save();
    ctx.fillStyle = 'rgba(60, 30, 5, 0.22)';
    ctx.beginPath();
    ctx.ellipse(cx, m.y + m.h - 4, m.w * 0.46, 14, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.save();
    if (m.flipAnim > 0) {
      const k = Math.abs(Math.cos(((0.35 - m.flipAnim) / 0.35) * Math.PI));
      ctx.translate(cx, cy);
      ctx.scale(1, Math.max(0.15, k));
      ctx.translate(-cx, -cy);
    }
    const base = closed ? IMG['mold-closed'] : IMG['mold-open'];
    if (base?.naturalWidth) {
      const s = Math.min(m.w / base.naturalWidth, m.h / base.naturalHeight) * (closed ? 1.0 : 1.02);
      const bw = base.naturalWidth * s;
      const bh = base.naturalHeight * s;
      ctx.drawImage(base, cx - bw / 2, cy - bh / 2, bw, bh);
    }
    const fw = m.w * 0.68;
    if (m.state === 'front' || m.state === 'ready1') {
      const p = Math.min(1, e / L.cook);
      const filt = m.state === 'ready1' && e >= L.flip ? 'brightness(0.72) saturate(0.9)' : `saturate(${0.2 + 0.6 * p}) brightness(${1.45 - 0.35 * p})`;
      this.drawFishImg(ctx, cx, cy, fw, m.golden ? `${filt} sepia(0.6) saturate(2)` : filt);
    } else if (m.state === 'open') {
      this.drawFishImg(ctx, cx, cy, fw, 'saturate(0.85) brightness(1.08)');
      chip(ctx, '속을 넣어요', cx, m.y + m.h - 22, 22, PAPER, INK);
    } else if (m.state === 'done') {
      this.drawFishImg(ctx, cx, cy, fw, m.golden ? GOLD : 'none');
      if (m.golden) sparkle(ctx, cx, cy, fw * 0.45, this.t);
      if (m.filling) this.drawBadge(ctx, m.filling, cx + fw * 0.32, cy - m.h * 0.22, 18);
    } else if (m.state === 'burnt') {
      this.drawFishImg(ctx, cx, cy, fw, 'brightness(0.3) saturate(0.4)');
    }
    ctx.restore();
    if (m.auto) {
      drawImgFit(ctx, 'item-flipper', m.x + 22, m.y + m.h - 30, 54);
    }
    if (m.golden && m.state !== 'done' && m.state !== 'empty' && m.state !== 'burnt') chip(ctx, '황금', m.x + 40, m.y + 22, 18, NOTE, INK);

    const ring = (p: number, color: string) => timerDot(ctx, m.x + m.w - 18, m.y + 18, 21, p, color);
    if (m.state === 'front' || m.state === 'back') {
      ring(e / L.cook, INK);
      // 곧 뒤집을 차례: 1.2초 전에 노란 점선으로 미리 알림
      if (L.cook - e < 1.2) {
        ctx.save();
        ctx.lineWidth = 5;
        ctx.setLineDash([10, 8]);
        ctx.strokeStyle = Math.floor(this.t * 8) % 2 ? NOTE : 'rgba(255, 217, 74, 0.35)';
        rr(ctx, m.x - 4, m.y - 4, m.w + 8, m.h + 8, 20);
        ctx.stroke();
        ctx.restore();
      }
    }
    if (m.state === 'closing') ring(e / CLOSE_TIME, INK_SOFT);
    if (m.state === 'ready1' || m.state === 'ready2') {
      const smoke = e >= L.flip;
      ctx.save();
      ctx.lineWidth = 8;
      ctx.strokeStyle = smoke ? (Math.floor(this.t * 10) % 2 ? INK : NOTE) : NOTE;
      rr(ctx, m.x - 5, m.y - 5, m.w + 10, m.h + 10, 22);
      ctx.stroke();
      ctx.restore();
      if (smoke) this.drawSmoke(ctx, cx, m.y + 10, e - L.flip);
      const s = 1 + 0.07 * Math.sin(this.t * 12);
      noteLabel(ctx, smoke ? '타요! 뒤집어!' : m.state === 'ready1' ? '뒤집어!' : '다시 뒤집어!', cx, m.y - 2, 30 * s, smoke);
      ring(1 - e / (L.flip + SMOKE), smoke ? INK : '#c79a12');
    }
    if (m.state === 'done') {
      ring(1 - e / DONE_LIMIT, INK);
      if (e > DONE_LIMIT - 3) noteLabel(ctx, '꺼내요!', cx, m.y - 2, 30 * (1 + 0.07 * Math.sin(this.t * 12)), true);
    }
    if (m.state === 'burnt') {
      this.drawSmoke(ctx, cx, m.y + 10, 2);
      noteLabel(ctx, '쓰레기통에 버려요', cx, m.y - 2, 24, true);
    }
    if (m.state === 'empty' && this.anyHolding('batter')) {
      this.drawFishImg(ctx, cx, cy, fw, 'saturate(0.2) brightness(1.5)', 0.35 + 0.25 * Math.sin(this.t * 6));
    }
  }

  drawSmoke(ctx: CanvasRenderingContext2D, x: number, y: number, k: number) {
    ctx.save();
    for (let i = 0; i < 6; i++) {
      const ph = (this.t * 0.8 + i * 0.17) % 1;
      ctx.beginPath();
      ctx.arc(x + Math.sin(i * 2.1 + this.t * 2) * 34, y - ph * 70, 12 + ph * 18, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(55, 45, 40, ${(1 - ph) * 0.4 * Math.min(1, 0.4 + k)})`;
      ctx.fill();
    }
    ctx.restore();
  }

  drawBin(ctx: CanvasRenderingContext2D, ing: Ing, k: number) {
    const r = this.binRect(k);
    const ok = this.binAllowed(ing);
    const stock = this.opts.learn ? this.opts.stock?.()[ing] ?? 0 : null;
    const empty = stock !== null && stock <= 0;
    const flashing = this.flash?.ing === ing && this.t - this.flash.t < 1.2;
    ctx.save();
    ctx.translate(r.x + r.w / 2, r.y + r.h / 2);
    ctx.rotate([-0.02, 0.015, -0.01, 0.02][k]);
    ctx.translate(-r.w / 2, -r.h / 2);
    paperShadow(ctx, 0, 0, r.w, r.h, 16);
    rr(ctx, 0, 0, r.w, r.h, 16);
    ctx.fillStyle = flashing && Math.floor(this.t * 8) % 2 ? NOTE : ok ? PAPER : 'rgba(251,249,242,0.45)';
    ctx.fill();
    if (!ok) {
      ctx.save();
      rr(ctx, 0, 0, r.w, r.h, 16);
      ctx.clip();
      ctx.strokeStyle = 'rgba(90,53,24,0.18)';
      ctx.lineWidth = 6;
      for (let x = -r.h; x < r.w; x += 18) {
        ctx.beginPath();
        ctx.moveTo(x, r.h);
        ctx.lineTo(x + r.h, 0);
        ctx.stroke();
      }
      ctx.restore();
    }
    const im = IMG[ing];
    if (im?.naturalWidth) {
      ctx.globalAlpha = ok ? (empty ? 0.45 : 1) : 0.3;
      const s = Math.min((r.w - 20) / im.naturalWidth, (r.h - 62) / im.naturalHeight);
      ctx.drawImage(im, (r.w - im.naturalWidth * s) / 2, 12, im.naturalWidth * s, im.naturalHeight * s);
      ctx.globalAlpha = 1;
    }
    ctx.fillStyle = ok ? INK : INK_SOFT;
    ctx.font = `28px ${MARK}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(ok ? ING_NAME[ing] : ing === 'cream' ? '2단계부터' : '3단계부터', r.w / 2, r.h - 16);
    if (stock !== null && ok) {
      // 창고 개수: 검은 딱지, 바닥나면 노란 쪽지
      const label = empty ? '없음' : String(stock);
      ctx.font = empty ? `22px ${MARK}` : `bold 26px ${NUM}`;
      const tw = Math.max(44, ctx.measureText(label).width + 22);
      rr(ctx, r.w - tw + 8, -12, tw, 40, 10);
      ctx.fillStyle = empty ? NOTE : INK;
      ctx.fill();
      ctx.fillStyle = empty ? INK : NOTE;
      ctx.textBaseline = 'middle';
      ctx.fillText(label, r.w - tw / 2 + 8, 9);
      if (!empty && (stock as number) <= LOW_STOCK) {
        const blink = Math.floor(this.t * 3) % 2 === 0;
        noteLabel(ctx, '부족!', 40, -6, 20, blink);
      }
    }
    ctx.restore();
  }

  drawSlots(ctx: CanvasRenderingContext2D) {
    ctx.save();
    label(ctx, '대기 자리', 632, 622, 22, INK);
    this.slots.forEach((f, i) => {
      const r = this.slotRect(i);
      rr(ctx, r.x, r.y, r.w, r.h, 16);
      ctx.fillStyle = 'rgba(251, 249, 242, 0.35)';
      ctx.fill();
      ctx.setLineDash([9, 7]);
      ctx.lineWidth = 3;
      ctx.strokeStyle = KRAFT_DEEP;
      ctx.stroke();
      ctx.setLineDash([]);
      if (f) {
        this.drawFishImg(ctx, r.x + r.w / 2, r.y + r.h / 2, r.w * 0.95, f.burnt ? 'brightness(0.3)' : f.golden ? GOLD : 'none');
        if (!f.burnt) this.drawBadge(ctx, f.flavor, r.x + r.w - 10, r.y + 12, 14);
      }
    });
    ctx.restore();
  }

  drawTrash(ctx: CanvasRenderingContext2D) {
    const r = this.trashRect();
    const im = IMG.trash;
    if (im?.naturalWidth) {
      const s = Math.min(r.w / im.naturalWidth, (r.h - 28) / im.naturalHeight);
      ctx.drawImage(im, r.x + (r.w - im.naturalWidth * s) / 2, r.y, im.naturalWidth * s, im.naturalHeight * s);
    }
    ctx.save();
    ctx.fillStyle = INK;
    ctx.font = `22px ${MARK}`;
    ctx.textAlign = 'center';
    ctx.fillText('쓰레기통', r.x + r.w / 2, r.y + r.h);
    ctx.restore();
  }

  drawGuest(ctx: CanvasRenderingContext2D, g: Guest) {
    const r = this.guestRect(g.slot);
    const enter = Math.min(1, (this.t - g.enter) / 0.35);
    const leave = g.leaving ? Math.min(1, (this.t - g.moodT) / 1.0) : 0;
    ctx.save();
    ctx.globalAlpha = enter * (1 - Math.max(0, leave - 0.3) / 0.7);
    ctx.translate((1 - enter) * 140 + leave * 180, 0);
    if (g.mood === 'shake' && this.t - g.moodT < 0.5) ctx.translate(Math.sin((this.t - g.moodT) * 50) * 8, 0);

    // 손님 그림(종이 위에 바로)
    const im = IMG[`guest${g.avatar}`];
    if (im?.naturalWidth) {
      const s = (r.h - 18) / im.naturalHeight;
      ctx.save();
      ctx.shadowColor = 'rgba(60, 30, 5, 0.35)';
      ctx.shadowBlur = 12;
      ctx.shadowOffsetY = 6;
      if (g.mood === 'sad') ctx.filter = 'grayscale(0.85)';
      ctx.drawImage(im, r.x, r.y + 8, im.naturalWidth * s, im.naturalHeight * s);
      ctx.restore();
    }
    // 반응 말풍선
    const showShake = g.mood === 'shake' && this.t - g.moodT < 0.9;
    if (g.mood === 'happy') stampBubble(ctx, '맛있어!', r.x + 96, r.y + 24, Math.min(1, (this.t - g.moodT) / 0.25));
    else if (g.mood === 'sad') inkBubble(ctx, '너무 늦어…', r.x + 98, r.y + 22);
    else if (showShake) inkBubble(ctx, g.say || '아니에요', r.x + 104, r.y + 22);

    // 주문 쪽지(노란 포스트잇 + 테이프)
    const nx = r.x + 150;
    const ny = r.y + 8;
    const nw = r.w - 156;
    const nh = 104;
    ctx.save();
    ctx.translate(nx + nw / 2, ny + nh / 2);
    ctx.rotate(g.slot % 2 ? 0.018 : -0.022);
    ctx.translate(-nw / 2, -nh / 2);
    ctx.shadowColor = 'rgba(60, 30, 5, 0.4)';
    ctx.shadowBlur = 10;
    ctx.shadowOffsetY = 6;
    ctx.fillStyle = NOTE;
    ctx.fillRect(0, 0, nw, nh);
    ctx.shadowColor = 'transparent';
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.fillRect(nw / 2 - 34, -9, 68, 18);
    const counts: Partial<Record<Flavor, number>> = {};
    g.order.forEach((f) => (counts[f] = (counts[f] || 0) + 1));
    let x = 10;
    ctx.textBaseline = 'middle';
    const hidden = g.ask?.state === 'wait';
    if (hidden) {
      ctx.fillStyle = INK;
      ctx.font = `64px ${MARK}`;
      ctx.textAlign = 'left';
      ctx.fillText('?', 16, 46);
      ctx.font = `19px ${MARK}`;
      ctx.fillText('재료 담당이', 58, 32);
      ctx.fillText('맞히면 알려 줘요', 58, 58);
      ctx.font = `16px ${MARK}`;
      ctx.fillText(`정답 팁 +${ASK_TIP}원`, 58, 86);
    }
    if (g.ask?.state === 'ok' && g.order.length) {
      ctx.save();
      ctx.translate(nw - 30, nh - 18);
      ctx.rotate(-0.2);
      stampRect(ctx, '정답', 0, 0, 16);
      ctx.restore();
    }
    const kinds = hidden ? [] : (Object.entries(counts) as [Flavor, number][]);
    const step = kinds.length >= 3 ? 58 : 70;
    const fw = kinds.length >= 3 ? 50 : 58;
    for (const [f, n] of kinds) {
      this.drawFishImg(ctx, x + 27, 38, fw);
      this.drawBadge(ctx, f, x + 46, 20, 13);
      ctx.fillStyle = INK;
      ctx.font = `24px ${MARK}`;
      ctx.textAlign = 'center';
      ctx.fillText(`${n}개`, x + 27, 84);
      x += step;
    }
    if (!g.order.length) {
      ctx.fillStyle = INK;
      ctx.font = `30px ${MARK}`;
      ctx.textAlign = 'left';
      ctx.fillText('고마워요!', 14, 50);
    }
    ctx.restore();

    // 기다림 막대: 매직 테두리, 반 넘게 남으면 팁 구간
    const p = Math.max(0, g.left / g.patience);
    const bx = r.x + 150;
    const by = r.y + r.h - 34;
    const bw = r.w - 156;
    rr(ctx, bx, by, bw, 24, 12);
    ctx.fillStyle = 'rgba(251,249,242,0.7)';
    ctx.fill();
    if (p > 0) {
      ctx.save();
      rr(ctx, bx, by, bw, 24, 12);
      ctx.clip();
      ctx.fillStyle = p >= 0.5 ? NOTE : p > 0.25 ? KRAFT_LT : Math.floor(this.t * 6) % 2 ? INK : INK_SOFT;
      ctx.fillRect(bx, by, bw * p, 24);
      ctx.restore();
    }
    ctx.lineWidth = 3;
    ctx.strokeStyle = INK;
    rr(ctx, bx, by, bw, 24, 12);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(bx + bw / 2, by - 3);
    ctx.lineTo(bx + bw / 2, by + 27);
    ctx.stroke();
    if (p >= 0.5 && g.order.length) {
      ctx.fillStyle = INK;
      ctx.font = `17px ${MARK}`;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText('팁 +200', bx + bw - 10, by + 13);
    }
    ctx.restore();
  }

  drawFloaters(ctx: CanvasRenderingContext2D) {
    for (const f of this.floaters) {
      const k = (this.t - f.t) / 1.4;
      ctx.save();
      ctx.globalAlpha = k < 0.75 ? 1 : 1 - (k - 0.75) / 0.25;
      ctx.translate(f.x, f.y - k * 30);
      if (f.kind === 'money') {
        // 빨간 도장이 '쾅': 크게 시작해서 살짝 기울어 자리 잡음
        const s = k < 0.12 ? 2.2 - (k / 0.12) * 1.25 : 0.95 + 0.05 * Math.min(1, (k - 0.12) / 0.1);
        ctx.rotate(-0.16);
        ctx.scale(s, s);
        stampRect(ctx, f.text, 0, 0, 34);
      } else if (f.kind === 'big') {
        const s = Math.min(1, k * 6);
        ctx.scale(s, s);
        noteLabel(ctx, f.text, 0, 0, 64, false);
      } else {
        const sz = f.kind === 'good' ? 34 : f.kind === 'warn' ? 30 : 26;
        ctx.font = `${sz}px ${MARK}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const w = ctx.measureText(f.text).width + 26;
        rr(ctx, -w / 2, -sz * 0.75, w, sz * 1.5, 10);
        ctx.fillStyle = f.kind === 'warn' ? NOTE : f.kind === 'good' ? INK : PAPER;
        ctx.fill();
        ctx.fillStyle = f.kind === 'good' ? NOTE : INK;
        ctx.fillText(f.text, 0, 2);
      }
      ctx.restore();
    }
  }

  drawCursor(ctx: CanvasRenderingContext2D) {
    const c = this.cursor;
    if (!c.present) return;
    const held = this.held;
    if (held) {
      if (held.kind === 'ing') {
        if (held.ing === 'batter') this.drawFishImg(ctx, c.x, c.y + 6, 110, 'saturate(0.2) brightness(1.5)', 0.92);
        else {
          const im = IMG[held.ing];
          if (im?.naturalWidth) {
            const s = 96 / im.naturalWidth;
            ctx.drawImage(im, c.x - 48, c.y - (im.naturalHeight * s) / 2, 96, im.naturalHeight * s);
          }
        }
      } else if (held.kind === 'item') {
        drawImgFit(ctx, `item-${held.item.kind}`, c.x, c.y, 96);
      } else {
        this.drawFishImg(ctx, c.x, c.y + 6, 124, held.fish.burnt ? 'brightness(0.3)' : held.fish.golden ? GOLD : 'none');
        if (held.fish.golden) sparkle(ctx, c.x, c.y, 60, this.t);
        if (!held.fish.burnt) this.drawBadge(ctx, held.fish.flavor, c.x + 42, c.y - 22, 15);
      }
    }
    if (c.source !== 'hand') return;
    drawHandCursor(ctx, c.x, c.y, c.down, this.cur);
  }
}

// ───────────── 그리기 도구 ─────────────
const GOLD = 'saturate(1.9) brightness(1.18) hue-rotate(-8deg)';

/** 그림을 가운데 맞춰 크기 안에 넣어 그리기 */
function drawImgFit(ctx: CanvasRenderingContext2D, name: string, cx: number, cy: number, size: number, filter = 'none') {
  const im = IMG[name];
  if (!im?.naturalWidth) return;
  const s = size / Math.max(im.naturalWidth, im.naturalHeight);
  const w = im.naturalWidth * s;
  const h = im.naturalHeight * s;
  ctx.save();
  ctx.filter = filter;
  ctx.drawImage(im, cx - w / 2, cy - h / 2, w, h);
  ctx.restore();
}

/** 황금 붕어빵 반짝이 */
function sparkle(ctx: CanvasRenderingContext2D, cx: number, cy: number, rad: number, t: number) {
  ctx.save();
  ctx.fillStyle = '#fff6c2';
  for (let i = 0; i < 4; i++) {
    const a = i * 1.7 + t * 1.3;
    const k = 0.5 + 0.5 * Math.sin(t * 6 + i * 2);
    const x = cx + Math.cos(a) * rad;
    const y = cy + Math.sin(a) * rad * 0.6;
    const r = 4 + 6 * k;
    ctx.beginPath();
    ctx.moveTo(x, y - r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.quadraticCurveTo(x, y, x, y + r);
    ctx.quadraticCurveTo(x, y, x - r, y);
    ctx.quadraticCurveTo(x, y, x, y - r);
    ctx.fill();
  }
  ctx.restore();
}
const INK = '#1d130b';
const INK_SOFT = '#4a3220';
const RED = '#d42a2f';
const PAPER = '#fbf9f2';
const NOTE = '#ffd94a';
const KRAFT = '#c18b55';
const KRAFT_LT = '#d6a873';
const KRAFT_DEEP = '#5a3518';
const MARK = 'Jua, "Gowun Dodum", sans-serif';
const NUM = '"Nanum Gothic Coding", monospace';

let kraftCache: HTMLCanvasElement | null = null;
/** 크라프트 봉투 종이: 한 번 만들어 두고 계속 씀 */
function drawKraft(ctx: CanvasRenderingContext2D) {
  if (!kraftCache) {
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const g = c.getContext('2d')!;
    g.fillStyle = KRAFT;
    g.fillRect(0, 0, W, H);
    // 섬유 결
    for (let i = 0; i < 2600; i++) {
      const x = Math.random() * W;
      const y = Math.random() * H;
      const len = 6 + Math.random() * 26;
      g.strokeStyle = Math.random() < 0.5 ? 'rgba(90, 53, 24, 0.10)' : 'rgba(255, 236, 200, 0.10)';
      g.lineWidth = 0.6 + Math.random();
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + len, y + (Math.random() - 0.5) * 3);
      g.stroke();
    }
    // 잔 얼룩
    const img = g.getImageData(0, 0, W, H);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const n = (Math.random() - 0.5) * 18;
      d[i] += n;
      d[i + 1] += n;
      d[i + 2] += n;
    }
    g.putImageData(img, 0, 0);
    const v = g.createRadialGradient(W / 2, H / 2, 200, W / 2, H / 2, 800);
    v.addColorStop(0, 'rgba(0,0,0,0)');
    v.addColorStop(1, 'rgba(60,30,5,0.22)');
    g.fillStyle = v;
    g.fillRect(0, 0, W, H);
    kraftCache = c;
  }
  ctx.drawImage(kraftCache, 0, 0, W, H);
}

function foldLine(ctx: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number) {
  ctx.save();
  ctx.lineCap = 'round';
  ctx.setLineDash([2, 10]);
  ctx.lineWidth = 3;
  ctx.strokeStyle = 'rgba(90, 53, 24, 0.55)';
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = 'rgba(255, 236, 200, 0.35)';
  ctx.beginPath();
  const dx = y1 === y2 ? 0 : 3;
  const dy = y1 === y2 ? 3 : 0;
  ctx.moveTo(x1 + dx, y1 + dy);
  ctx.lineTo(x2 + dx, y2 + dy);
  ctx.stroke();
  ctx.restore();
}

function label(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, color: string) {
  ctx.save();
  ctx.fillStyle = color;
  ctx.font = `${size}px ${MARK}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(text, x, y);
  ctx.restore();
}

function chip(ctx: CanvasRenderingContext2D, text: string, cx: number, cy: number, size: number, bg: string, fg: string) {
  ctx.save();
  ctx.font = `${size}px ${MARK}`;
  const w = ctx.measureText(text).width + 26;
  rr(ctx, cx - w / 2, cy - size * 0.8, w, size * 1.6, 10);
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, cx, cy + 2);
  ctx.restore();
}

/** 노란 쪽지 알림(뒤집어!) — urgent면 검은 바탕에 노란 글씨 */
function noteLabel(ctx: CanvasRenderingContext2D, text: string, cx: number, cy: number, size: number, urgent: boolean) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-0.04);
  ctx.font = `${size}px ${MARK}`;
  const w = ctx.measureText(text).width + size * 1.1;
  const h = size * 1.55;
  ctx.shadowColor = 'rgba(40, 15, 0, 0.45)';
  ctx.shadowBlur = 10;
  ctx.shadowOffsetY = 5;
  rr(ctx, -w / 2, -h / 2, w, h, 8);
  ctx.fillStyle = urgent ? INK : NOTE;
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.fillStyle = urgent ? NOTE : INK;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 0, 2);
  ctx.restore();
}

/** 종이 위 작은 시계: 흰 동그라미에 매직으로 채워 가는 부채꼴 */
function timerDot(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, p: number, color: string) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = PAPER;
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = INK;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.arc(x, y, r - 5, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0, Math.min(1, p)));
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
}

function paperShadow(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.save();
  ctx.shadowColor = 'rgba(60, 30, 5, 0.35)';
  ctx.shadowBlur = 14;
  ctx.shadowOffsetY = 7;
  rr(ctx, x, y, w, h, r);
  ctx.fillStyle = PAPER;
  ctx.fill();
  ctx.restore();
}

let speckleCache: HTMLCanvasElement | null = null;
/** 고무 도장 잉크의 빈 자국(군데군데 덜 묻은 곳) */
function speckle(): HTMLCanvasElement {
  if (speckleCache) return speckleCache;
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  for (let i = 0; i < 900; i++) {
    g.fillStyle = `rgba(0,0,0,${0.4 + Math.random() * 0.6})`;
    g.beginPath();
    g.arc(Math.random() * 256, Math.random() * 256, 0.6 + Math.random() * 1.8, 0, Math.PI * 2);
    g.fill();
  }
  for (let i = 0; i < 14; i++) {
    g.fillStyle = 'rgba(0,0,0,0.55)';
    g.beginPath();
    g.ellipse(Math.random() * 256, Math.random() * 256, 4 + Math.random() * 10, 1.5 + Math.random() * 3, Math.random() * 3, 0, Math.PI * 2);
    g.fill();
  }
  speckleCache = c;
  return c;
}

const inkCache = new Map<string, HTMLCanvasElement>();
/** 도장 모양을 한 번 그려 잉크 자국을 낸 뒤 재사용 */
function inked(key: string, w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): HTMLCanvasElement {
  let c = inkCache.get(key);
  if (c) return c;
  c = document.createElement('canvas');
  c.width = w * 2;
  c.height = h * 2;
  const g = c.getContext('2d')!;
  g.scale(2, 2);
  draw(g);
  g.globalCompositeOperation = 'destination-out';
  g.fillStyle = g.createPattern(speckle(), 'repeat')!;
  g.fillRect(0, 0, w, h);
  inkCache.set(key, c);
  return c;
}

/** 빨간 고무 도장(네모): 테두리 두 줄 + 글자 */
function stampRect(ctx: CanvasRenderingContext2D, text: string, cx: number, cy: number, size: number) {
  ctx.save();
  ctx.font = `${size}px ${MARK}`;
  const w = ctx.measureText(text).width + size * 0.9;
  const h = size * 1.5;
  const pad = 6;
  const img = inked(`r|${text}|${size}`, w + pad * 2, h + pad * 2, (g) => {
    g.font = `${size}px ${MARK}`;
    rr(g, pad, pad, w, h, 10);
    g.lineWidth = 5;
    g.strokeStyle = RED;
    g.stroke();
    rr(g, pad + 6, pad + 6, w - 12, h - 12, 6);
    g.lineWidth = 2;
    g.stroke();
    g.fillStyle = RED;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text, pad + w / 2, pad + h / 2 + 2);
  });
  // 종이 위에 찍힌 느낌: 옅은 종이 바탕 + 잉크
  rr(ctx, cx - w / 2, cy - h / 2, w, h, 10);
  ctx.fillStyle = 'rgba(251, 249, 242, 0.88)';
  ctx.fill();
  ctx.drawImage(img, cx - w / 2 - pad, cy - h / 2 - pad, w + pad * 2, h + pad * 2);
  ctx.restore();
}

/** 동그란 빨간 도장 말풍선(손님이 기뻐함) */
function stampBubble(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, k: number) {
  ctx.save();
  ctx.translate(x, y);
  const s = k < 1 ? 1.8 - 0.8 * k : 1;
  ctx.scale(s, s);
  ctx.rotate(-0.25);
  ctx.beginPath();
  ctx.arc(0, 0, 34, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(251, 249, 242, 0.92)';
  ctx.fill();
  const img = inked(`c|${text}`, 80, 80, (g) => {
    g.translate(40, 40);
    g.beginPath();
    g.arc(0, 0, 34, 0, Math.PI * 2);
    g.lineWidth = 4;
    g.strokeStyle = RED;
    g.stroke();
    g.beginPath();
    g.arc(0, 0, 28, 0, Math.PI * 2);
    g.lineWidth = 1.5;
    g.stroke();
    g.fillStyle = RED;
    g.font = `18px ${MARK}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text, 0, 1);
  });
  ctx.drawImage(img, -40, -40, 80, 80);
  ctx.restore();
}

function inkBubble(ctx: CanvasRenderingContext2D, text: string, x: number, y: number) {
  ctx.save();
  ctx.font = `20px ${MARK}`;
  const w = ctx.measureText(text).width + 22;
  rr(ctx, x - w / 2, y - 18, w, 36, 18);
  ctx.fillStyle = INK;
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(x - 14, y + 14);
  ctx.lineTo(x - 24, y + 30);
  ctx.lineTo(x - 2, y + 16);
  ctx.fill();
  ctx.fillStyle = PAPER;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y + 1);
  ctx.restore();
}

const HAND_OPEN = new Path2D(
  'M8 13V5.5a1.5 1.5 0 0 1 3 0V11m0-6.5V4a1.5 1.5 0 0 1 3 0v7m0-5.5a1.5 1.5 0 0 1 3 0V12m0-3a1.5 1.5 0 0 1 3 0v5.5c0 4-3 6.5-6.5 6.5-2.6 0-4.2-1.2-5.6-3.3L4.6 14.5a1.6 1.6 0 0 1 2.6-1.8L8 14',
);
const HAND_PINCH = new Path2D(
  'M6.5 13.5c0-3 2-5.5 5-5.5h3.5a3 3 0 0 1 3 3v4c0 3.6-2.6 6.5-6.2 6.5-3 0-5.3-2.4-5.3-5.5ZM9.5 8.5V6a1.5 1.5 0 0 1 3 0v2M12.5 8V5a1.5 1.5 0 0 1 3 0v3M9 13.5c1.5-1 3.5-1 5 0',
);

/** 손 표시: 펼친 손 / 집은 손 (직접 그린 모양) */
export function drawHandCursor(ctx: CanvasRenderingContext2D, x: number, y: number, down: boolean, side = 0) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, 34, 0, Math.PI * 2);
  ctx.fillStyle = down ? RED : PAPER;
  ctx.shadowColor = 'rgba(30, 10, 0, 0.45)';
  ctx.shadowBlur = 10;
  ctx.shadowOffsetY = 4;
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.lineWidth = 4;
  ctx.strokeStyle = down ? PAPER : INK;
  ctx.stroke();
  ctx.translate(x - 19, y - 20);
  // 왼쪽 손 표시는 좌우를 뒤집어 왼손 모양으로
  if (side === 0) {
    ctx.translate(38, 0);
    ctx.scale(-1, 1);
  }
  ctx.scale(1.6, 1.6);
  ctx.lineWidth = 2.2;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = down ? PAPER : INK;
  ctx.stroke(down ? HAND_PINCH : HAND_OPEN);
  ctx.restore();
}

export function rr(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
