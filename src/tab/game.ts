import { FLAVOR_NAME, ING_NAME, PRICE, type Flavor, type Ing, type LevelSetting, type Stock } from '../shared/types';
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
}

interface Fish {
  flavor: Flavor;
  burnt: boolean;
}

type Origin = { type: 'mold'; i: number; state: MoldState; t: number } | { type: 'slot'; i: number } | { type: 'bin' };

type Held = { kind: 'ing'; ing: Ing } | { kind: 'fish'; fish: Fish; from: Origin };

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
}

interface Floater {
  text: string;
  x: number;
  y: number;
  t: number;
  color: string;
  size: number;
}

export interface Stats {
  sales: number;
  sold: number;
  burnt: number;
  happy: number;
  streak: number;
  byFlavor: Record<Flavor, number>;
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
}

type Target =
  | { type: 'mold'; i: number; r: Rect }
  | { type: 'bin'; ing: Ing; r: Rect }
  | { type: 'slot'; i: number; r: Rect }
  | { type: 'guest'; g: Guest; r: Rect }
  | { type: 'trash'; r: Rect };

const BINS: Ing[] = ['batter', 'redbean', 'cream', 'cheese'];
const FLAVOR_COLOR: Record<Flavor, string> = { redbean: '#7a1f2b', cream: '#f2b705', cheese: '#ff7a1a' };
const FLAVOR_SHORT: Record<Flavor, string> = { redbean: '팥', cream: '슈', cheese: '치' };

// ── 그림 불러오기 ──
const IMG: Record<string, HTMLImageElement> = {};
export function loadArt(): Promise<void> {
  const names = ['fish', 'mold-open', 'mold-closed', 'batter', 'redbean', 'cream', 'cheese', 'trash', 'guest1', 'guest2', 'guest3', 'guest4'];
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
  stats: Stats = { sales: 0, sold: 0, burnt: 0, happy: 0, streak: 0, byFlavor: { redbean: 0, cream: 0, cheese: 0 } };
  floaters: Floater[] = [];
  private nextGuestAt: number[] = [0.8, 2.5, 4];
  private guestId = 0;
  private prevDown = false;
  private lostSince = 0;
  private lastMove = { x: 0, y: 0, t: 0 };
  private flash: { ing: Ing; t: number } | null = null;
  cursor: Input = { x: W / 2, y: H / 2, present: false, down: false, flip: false, source: 'touch', hint: '' };
  hover: Target | null = null;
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
      this.molds.push({ i: this.molds.length, x: 0, y: 0, w: 0, h: 0, state: 'empty', t: this.t, filling: null, flipAnim: 0, smoked: false });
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
    if (this.held) this.returnHeld();
  }

  emit() {
    this.opts.onStats?.({ ...this.stats, byFlavor: { ...this.stats.byFlavor } });
  }

  float(text: string, x: number, y: number, color = '#2b1a0f', size = 30) {
    this.floaters.push({ text, x, y, t: this.t, color, size });
  }

  // ── 목표 찾기(마그네틱: 가까이만 가도 붙음) ──
  targets(): Target[] {
    const list: Target[] = [];
    this.molds.forEach((m, i) => list.push({ type: 'mold', i, r: m }));
    BINS.forEach((ing, k) => list.push({ type: 'bin', ing, r: this.binRect(k) }));
    this.slots.forEach((_, i) => list.push({ type: 'slot', i, r: this.slotRect(i) }));
    for (const g of this.guests) if (!g.leaving) list.push({ type: 'guest', g, r: this.guestRect(g.slot) });
    list.push({ type: 'trash', r: this.trashRect() });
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
  update(dt: number, input: Input) {
    this.cursor = input;
    const lvNow = this.levelNow();
    if (lvNow !== this.lv) {
      this.lv = lvNow;
      this.layoutMolds();
      this.float(`${lvNow}단계!`, 465, 330, '#d9480f', 64);
      sfx.ready();
    }
    if (!this.running) {
      this.updateFloaters();
      return;
    }
    this.t += dt;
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

    this.updateMolds();
    this.updateGuests(dt);
    this.updateFloaters();
    if (this.shake > 0) this.shake = Math.max(0, this.shake - dt);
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
    this.float('탔어요!', m.x + m.w / 2, m.y + 10, '#c92a2a', 34);
    this.emit();
  }

  updateMolds() {
    const L = this.L;
    for (const m of this.molds) {
      const e = this.t - m.t;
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
          const over = this.cursor.present && this.hover?.type === 'mold' && this.hover.i === m.i;
          const still = this.t - this.lastMove.t >= 0.5 && e >= 0.3;
          if (e >= 0.3 && (!over || still || this.cursor.source === 'touch' || e > 2)) {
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
        g.leaving = true;
        g.mood = 'sad';
        g.moodT = this.t;
        this.stats.streak = 0;
        sfx.leave();
        this.float('떠났어요…', this.guestRect(g.slot).x + 100, this.guestRect(g.slot).y + 40, '#868e96', 28);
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
      avatar: 1 + Math.floor(Math.random() * 4),
      order,
      total: n,
      patience: L.patience,
      left: L.patience,
      mood: 'wait',
      moodT: this.t,
      leaving: false,
      enter: this.t,
    });
  }

  // ── 집기 ──
  grab() {
    const tg = this.hover;
    if (!tg || this.held) return;
    if (tg.type === 'bin') {
      if (!this.binAllowed(tg.ing)) {
        this.float(tg.ing === 'cream' ? '2단계부터' : '3단계부터', tg.r.x + tg.r.w / 2, tg.r.y, '#868e96', 24);
        return;
      }
      if (this.opts.learn && (this.opts.stock?.()[tg.ing] ?? 0) <= 0) {
        this.flash = { ing: tg.ing, t: this.t };
        this.float(`${ING_NAME[tg.ing]} 부족!`, tg.r.x + tg.r.w / 2, tg.r.y, '#c92a2a', 28);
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
          fish: { flavor: m.filling || 'redbean', burnt: m.state === 'burnt' },
          from: { type: 'mold', i: m.i, state: m.state, t: m.t },
        };
        this.setMold(m, 'empty');
        m.filling = null;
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
            this.float('반죽 부족!', m.x + m.w / 2, m.y, '#c92a2a', 28);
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
          this.float('빈 틀에 부어요', m.x + m.w / 2, m.y + 20, '#868e96', 24);
        } else if (held.ing !== 'batter') {
          this.float(m.state === 'empty' ? '반죽 먼저!' : '뒤집어서 열면 넣어요', m.x + m.w / 2, m.y + 20, '#868e96', 24);
        }
      }
      this.held = null;
      return;
    }
    // 붕어빵을 들고 있을 때
    const fish = held.fish;
    if (tg?.type === 'guest') {
      const g = tg.g;
      const k = fish.burnt ? -1 : g.order.indexOf(fish.flavor);
      if (k < 0) {
        g.mood = 'shake';
        g.moodT = this.t;
        sfx.wrong();
        this.float(fish.burnt ? '탄 건 싫어요!' : '이 맛 아니에요', tg.r.x + 110, tg.r.y + 20, '#c92a2a', 26);
        this.returnHeld();
        return;
      }
      g.order.splice(k, 1);
      const price = PRICE[fish.flavor];
      this.stats.sales += price;
      this.stats.sold++;
      this.stats.byFlavor[fish.flavor]++;
      this.float(`+${price.toLocaleString()}원`, tg.r.x + 110, tg.r.y + 30, '#2b8a3e', 32);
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
            tg.r.y + 90,
            '#e67700',
            28,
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
      if (!fish.burnt) this.float('버렸어요', tg.r.x + 50, tg.r.y, '#868e96', 24);
      return;
    }
    this.returnHeld();
  }

  returnHeld() {
    const held = this.held;
    this.held = null;
    if (!held || held.kind === 'ing') return;
    const from = held.from;
    if (from.type === 'mold') {
      const m = this.molds[from.i];
      if (m && m.state === 'empty') {
        m.state = from.state;
        m.t = from.t;
        m.filling = held.fish.flavor;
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

  flipAt(input: Input) {
    const tg = this.findTarget(input.x, input.y);
    if (tg?.type !== 'mold') return;
    const m = this.molds[tg.i];
    if (m.state === 'ready1') {
      this.setMold(m, 'flipped');
      m.flipAnim = 0.35;
      sfx.flip();
    } else if (m.state === 'ready2') {
      this.setMold(m, 'done');
      m.flipAnim = 0.35;
      sfx.flip();
      this.float('완성!', m.x + m.w / 2, m.y + 10, '#2b8a3e', 32);
    } else if (m.state === 'front' || m.state === 'back') {
      this.float('아직 덜 익었어요', m.x + m.w / 2, m.y + 20, '#868e96', 24);
    }
  }

  // ── 그리기 ──
  draw(ctx: CanvasRenderingContext2D) {
    ctx.save();
    if (this.shake > 0) ctx.translate(Math.sin(this.t * 60) * 6, 0);
    // 바닥 판
    ctx.fillStyle = 'rgba(255, 243, 222, 0.86)';
    ctx.fillRect(0, 0, W, H);
    // 포장마차 판(틀 놓는 곳)
    rr(ctx, 18, 84, 892, 506, 24);
    ctx.fillStyle = 'rgba(120, 72, 40, 0.18)';
    ctx.fill();
    rr(ctx, 14, 596, 600, 196, 20);
    ctx.fillStyle = 'rgba(120, 72, 40, 0.12)';
    ctx.fill();

    this.molds.forEach((m) => this.drawMold(ctx, m));
    BINS.forEach((ing, k) => this.drawBin(ctx, ing, k));
    this.drawSlots(ctx);
    this.drawTrash(ctx);
    this.guests.forEach((g) => this.drawGuest(ctx, g));
    this.drawHover(ctx);
    this.drawFloaters(ctx);
    this.drawCursor(ctx);
    ctx.restore();
  }

  drawHover(ctx: CanvasRenderingContext2D) {
    const tg = this.hover;
    if (!tg) return;
    const r = tg.r;
    ctx.save();
    ctx.lineWidth = 5;
    ctx.strokeStyle = this.held ? 'rgba(47, 158, 68, 0.9)' : 'rgba(255, 146, 43, 0.9)';
    ctx.setLineDash([12, 8]);
    rr(ctx, r.x - 6, r.y - 6, r.w + 12, r.h + 12, 18);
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

  drawBadge(ctx: CanvasRenderingContext2D, flavor: Flavor, x: number, y: number, r = 16) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = FLAVOR_COLOR[flavor];
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#fff';
    ctx.stroke();
    ctx.fillStyle = '#fff';
    ctx.font = `bold ${Math.round(r * 1.1)}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(FLAVOR_SHORT[flavor], x, y + 1);
    ctx.restore();
  }

  drawMold(ctx: CanvasRenderingContext2D, m: Mold) {
    const L = this.L;
    const e = this.t - m.t;
    const cx = m.x + m.w / 2;
    const cy = m.y + m.h / 2;
    const closed = m.state === 'flipped' || m.state === 'closing' || m.state === 'back' || m.state === 'ready2';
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
    } else {
      rr(ctx, m.x, m.y, m.w, m.h, 16);
      ctx.fillStyle = '#333';
      ctx.fill();
    }
    const fw = m.w * 0.68;
    if (m.state === 'front' || m.state === 'ready1') {
      const p = Math.min(1, e / L.cook);
      const filt = m.state === 'ready1' && e >= L.flip ? 'brightness(0.75) saturate(0.9)' : `saturate(${0.2 + 0.6 * p}) brightness(${1.45 - 0.35 * p})`;
      this.drawFishImg(ctx, cx, cy, fw, filt);
    } else if (m.state === 'open') {
      this.drawFishImg(ctx, cx, cy, fw, 'saturate(0.85) brightness(1.08)');
      // 속을 기다려요
      const allowed = L.flavors;
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      rr(ctx, cx - 70, m.y + m.h - 40, 140, 34, 17);
      ctx.fill();
      ctx.fillStyle = '#5c3a1e';
      ctx.font = 'bold 20px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('속을 넣어요', cx, m.y + m.h - 16);
      void allowed;
    } else if (m.state === 'done') {
      this.drawFishImg(ctx, cx, cy, fw);
      if (m.filling) this.drawBadge(ctx, m.filling, cx + fw * 0.32, cy - m.h * 0.22, 18);
    } else if (m.state === 'burnt') {
      this.drawFishImg(ctx, cx, cy, fw, 'brightness(0.32) saturate(0.4)');
    }
    ctx.restore();

    // 진행 표시
    const ring = (p: number, color: string) => {
      ctx.save();
      ctx.beginPath();
      ctx.arc(m.x + m.w - 18, m.y + 18, 20, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(m.x + m.w - 18, m.y + 18);
      ctx.arc(m.x + m.w - 18, m.y + 18, 17, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, p));
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
      ctx.restore();
    };
    const label = (text: string, bg: string, fg = '#fff', pulse = false) => {
      ctx.save();
      const s = pulse ? 1 + 0.08 * Math.sin(this.t * 12) : 1;
      ctx.translate(cx, m.y - 4);
      ctx.scale(s, s);
      ctx.font = 'bold 26px sans-serif';
      const tw = ctx.measureText(text).width + 28;
      rr(ctx, -tw / 2, -20, tw, 40, 20);
      ctx.fillStyle = bg;
      ctx.fill();
      ctx.fillStyle = fg;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, 0, 1);
      ctx.restore();
    };
    if (m.state === 'front' || m.state === 'back') ring(e / L.cook, '#ffa94d');
    if (m.state === 'closing') ring(e / CLOSE_TIME, '#74c0fc');
    if (m.state === 'ready1' || m.state === 'ready2') {
      const smoke = e >= L.flip;
      ctx.save();
      ctx.lineWidth = 7;
      ctx.strokeStyle = smoke ? `rgba(201,42,42,${0.5 + 0.5 * Math.sin(this.t * 18)})` : '#fcc419';
      rr(ctx, m.x - 4, m.y - 4, m.w + 8, m.h + 8, 20);
      ctx.stroke();
      ctx.restore();
      if (smoke) this.drawSmoke(ctx, cx, m.y + 10, e - L.flip);
      label(smoke ? '타요! 뒤집어!' : m.state === 'ready1' ? '뒤집어!' : '다시 뒤집어!', smoke ? '#c92a2a' : '#f59f00', '#fff', true);
      ring(1 - (e / (L.flip + SMOKE)), smoke ? '#fa5252' : '#fcc419');
    }
    if (m.state === 'done') {
      ring(1 - e / DONE_LIMIT, e > DONE_LIMIT - 3 ? '#fa5252' : '#51cf66');
      if (e > DONE_LIMIT - 3) label('꺼내요!', '#e8590c', '#fff', true);
    }
    if (m.state === 'burnt') {
      this.drawSmoke(ctx, cx, m.y + 10, 2);
      label('쓰레기통에 버려요', '#495057');
    }
    if (m.state === 'empty' && this.held?.kind === 'ing' && this.held.ing === 'batter') {
      ctx.save();
      ctx.globalAlpha = 0.35 + 0.25 * Math.sin(this.t * 6);
      this.drawFishImg(ctx, cx, cy, fw, 'saturate(0.2) brightness(1.5)');
      ctx.restore();
    }
  }

  drawSmoke(ctx: CanvasRenderingContext2D, x: number, y: number, k: number) {
    ctx.save();
    for (let i = 0; i < 5; i++) {
      const ph = (this.t * 0.8 + i * 0.2) % 1;
      ctx.beginPath();
      ctx.arc(x + Math.sin(i * 2.1 + this.t * 2) * 30, y - ph * 60, 12 + ph * 16, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(80,80,80,${(1 - ph) * 0.35 * Math.min(1, 0.4 + k)})`;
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
    rr(ctx, r.x, r.y, r.w, r.h, 18);
    ctx.fillStyle = flashing && Math.floor(this.t * 8) % 2 ? '#ffc9c9' : ok ? '#fffaf0' : '#e9ecef';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = empty && ok ? '#fa5252' : '#c08552';
    ctx.stroke();
    if (!ok) ctx.globalAlpha = 0.35;
    const im = IMG[ing];
    if (im?.naturalWidth) {
      const s = Math.min((r.w - 16) / im.naturalWidth, (r.h - 56) / im.naturalHeight);
      ctx.drawImage(im, r.x + (r.w - im.naturalWidth * s) / 2, r.y + 8, im.naturalWidth * s, im.naturalHeight * s);
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = ok ? '#5c3a1e' : '#868e96';
    ctx.font = 'bold 24px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(ok ? ING_NAME[ing] : ing === 'cream' ? '2단계' : '3단계', r.x + r.w / 2, r.y + r.h - 16);
    if (stock !== null && ok) {
      ctx.beginPath();
      ctx.arc(r.x + r.w - 14, r.y + 14, 24, 0, Math.PI * 2);
      ctx.fillStyle = empty ? '#fa5252' : stock <= 2 ? '#fd7e14' : '#2f9e44';
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 24px sans-serif';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(stock), r.x + r.w - 14, r.y + 15);
    }
    ctx.restore();
  }

  drawSlots(ctx: CanvasRenderingContext2D) {
    ctx.save();
    ctx.fillStyle = '#5c3a1e';
    ctx.font = 'bold 20px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('대기 자리', 634, 628);
    this.slots.forEach((f, i) => {
      const r = this.slotRect(i);
      rr(ctx, r.x, r.y, r.w, r.h, 16);
      ctx.fillStyle = '#fff';
      ctx.fill();
      ctx.setLineDash([8, 6]);
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#c08552';
      ctx.stroke();
      ctx.setLineDash([]);
      if (f) {
        this.drawFishImg(ctx, r.x + r.w / 2, r.y + r.h / 2, r.w * 0.9, f.burnt ? 'brightness(0.32)' : 'none');
        if (!f.burnt) this.drawBadge(ctx, f.flavor, r.x + r.w - 10, r.y + 12, 14);
      }
    });
    ctx.restore();
  }

  drawTrash(ctx: CanvasRenderingContext2D) {
    const r = this.trashRect();
    const im = IMG.trash;
    if (im?.naturalWidth) {
      const s = Math.min(r.w / im.naturalWidth, (r.h - 26) / im.naturalHeight);
      ctx.drawImage(im, r.x + (r.w - im.naturalWidth * s) / 2, r.y, im.naturalWidth * s, im.naturalHeight * s);
    }
    ctx.save();
    ctx.fillStyle = '#5c3a1e';
    ctx.font = 'bold 20px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('쓰레기통', r.x + r.w / 2, r.y + r.h - 2);
    ctx.restore();
  }

  drawGuest(ctx: CanvasRenderingContext2D, g: Guest) {
    const r = this.guestRect(g.slot);
    const enter = Math.min(1, (this.t - g.enter) / 0.35);
    const leave = g.leaving ? Math.min(1, (this.t - g.moodT) / 1.0) : 0;
    ctx.save();
    ctx.globalAlpha = enter * (1 - Math.max(0, leave - 0.3) / 0.7);
    ctx.translate((1 - enter) * 120 + leave * 160, 0);
    if (g.mood === 'shake' && this.t - g.moodT < 0.5) ctx.translate(Math.sin((this.t - g.moodT) * 50) * 8, 0);
    // 카드
    rr(ctx, r.x, r.y, r.w, r.h, 20);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#e8c39e';
    ctx.stroke();
    const im = IMG[`guest${g.avatar}`];
    if (im?.naturalWidth) {
      const s = (r.h - 36) / im.naturalHeight;
      ctx.save();
      if (g.mood === 'sad') ctx.filter = 'grayscale(0.8)';
      ctx.drawImage(im, r.x + 8, r.y + 6, im.naturalWidth * s, im.naturalHeight * s);
      ctx.restore();
    }
    const face = g.mood === 'happy' ? '😋' : g.mood === 'sad' ? '😢' : g.mood === 'shake' && this.t - g.moodT < 0.8 ? '🙅' : '';
    if (face) {
      ctx.font = '40px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(face, r.x + 115, r.y + 48);
    }
    // 말풍선: 남은 주문
    const bx = r.x + 140;
    const by = r.y + 12;
    rr(ctx, bx, by, r.w - 152, 92, 16);
    ctx.fillStyle = '#fff8e6';
    ctx.fill();
    ctx.strokeStyle = '#f0a860';
    ctx.lineWidth = 2;
    ctx.stroke();
    const counts: Partial<Record<Flavor, number>> = {};
    g.order.forEach((f) => (counts[f] = (counts[f] || 0) + 1));
    let x = bx + 12;
    ctx.textBaseline = 'middle';
    for (const [f, n] of Object.entries(counts) as [Flavor, number][]) {
      this.drawFishImg(ctx, x + 30, by + 34, 58);
      this.drawBadge(ctx, f, x + 52, by + 18, 13);
      ctx.fillStyle = '#2b1a0f';
      ctx.font = 'bold 20px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`${FLAVOR_NAME[f]} ${n}`, x + 30, by + 74);
      x += 66;
    }
    if (!g.order.length) {
      ctx.fillStyle = '#2b8a3e';
      ctx.font = 'bold 26px sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText('고마워요!', bx + 14, by + 46);
    }
    // 기다림 막대
    const p = Math.max(0, g.left / g.patience);
    const barX = r.x + 140;
    const barY = r.y + r.h - 40;
    const barW = r.w - 152;
    rr(ctx, barX, barY, barW, 22, 11);
    ctx.fillStyle = '#f1f3f5';
    ctx.fill();
    if (p > 0) {
      rr(ctx, barX, barY, Math.max(22, barW * p), 22, 11);
      ctx.fillStyle = p > 0.5 ? '#51cf66' : p > 0.25 ? '#fcc419' : '#ff6b6b';
      ctx.fill();
    }
    if (p >= 0.5 && g.order.length) {
      ctx.fillStyle = '#e67700';
      ctx.font = 'bold 16px sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText('팁 +200', barX + barW - 8, barY + 12);
    }
    ctx.restore();
  }

  drawFloaters(ctx: CanvasRenderingContext2D) {
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const f of this.floaters) {
      const k = (this.t - f.t) / 1.4;
      ctx.globalAlpha = 1 - k * k;
      ctx.font = `bold ${f.size}px sans-serif`;
      ctx.lineWidth = 6;
      ctx.strokeStyle = '#fff';
      ctx.strokeText(f.text, f.x, f.y - k * 50);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, f.x, f.y - k * 50);
    }
    ctx.restore();
  }

  drawCursor(ctx: CanvasRenderingContext2D) {
    const c = this.cursor;
    if (!c.present) return;
    const held = this.held;
    if (held) {
      if (held.kind === 'ing') {
        if (held.ing === 'batter') this.drawFishImg(ctx, c.x, c.y + 6, 110, 'saturate(0.2) brightness(1.5)', 0.9);
        else {
          const im = IMG[held.ing];
          if (im?.naturalWidth) {
            const s = 90 / im.naturalWidth;
            ctx.drawImage(im, c.x - 45, c.y - (im.naturalHeight * s) / 2, 90, im.naturalHeight * s);
          }
        }
      } else {
        this.drawFishImg(ctx, c.x, c.y + 6, 120, held.fish.burnt ? 'brightness(0.32)' : 'none');
        if (!held.fish.burnt) this.drawBadge(ctx, held.fish.flavor, c.x + 40, c.y - 20, 15);
      }
    }
    if (c.source !== 'hand') return;
    ctx.save();
    ctx.beginPath();
    ctx.arc(c.x, c.y, 30, 0, Math.PI * 2);
    ctx.fillStyle = c.down ? 'rgba(255, 146, 43, 0.85)' : 'rgba(255,255,255,0.8)';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#e8590c';
    ctx.stroke();
    ctx.font = '34px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(c.down ? '✊' : '✋', c.x, c.y + 2);
    ctx.restore();
  }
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
