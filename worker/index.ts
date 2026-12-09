import { DurableObject } from 'cloudflare:workers';
import {
  BUNDLE,
  DEFAULT_SETTINGS,
  ITEM_SLOTS,
  LOW_STOCK,
  VIP_SECONDS,
  type AskOut,
  type Item,
  type ItemKind,
  type ReportRow,
  EMPTY_LIVE,
  EMPTY_STOCK,
  ingsFor,
  type ClientMsg,
  type Ing,
  type Live,
  type Phase,
  type Question,
  type RoomView,
  type ServerMsg,
  type Settings,
  type Stock,
} from '../src/shared/types';
import { answerText, normalizeAnswer, sanitizeQuestions } from '../src/shared/questions';

export interface Env {
  ROOM: DurableObjectNamespace<Room>;
  ASSETS: Fetcher;
}

const ROOM_TTL = 12 * 60 * 60 * 1000; // 12시간 뒤 방 지우기
const COUNTDOWN_MS = 3500;
const MAX_TEAMS = 8;
const MAX_MEMBERS = 5;
/** 방 상태를 저장소에 모아서 쓰는 간격(무료 요금제 '하루 쓰기 10만 줄'을 아끼려고) */
const FLUSH_MS = 4000;

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);

    // 방 만들기: 쓰지 않는 4자리 번호를 찾아서 돌려줌
    if (url.pathname === '/api/rooms' && req.method === 'POST') {
      for (let i = 0; i < 30; i++) {
        const code = String(1000 + Math.floor(Math.random() * 9000));
        const stub = env.ROOM.get(env.ROOM.idFromName(code));
        if (await stub.init(code)) return Response.json({ code });
      }
      return Response.json({ error: '빈 방 번호를 찾지 못했어요' }, { status: 503 });
    }

    // 방 접속(WebSocket)
    const m = url.pathname.match(/^\/api\/rooms\/(\d{4})\/ws$/);
    if (m) {
      if (req.headers.get('Upgrade') !== 'websocket') return new Response('websocket only', { status: 426 });
      const stub = env.ROOM.get(env.ROOM.idFromName(m[1]));
      return stub.fetch(req);
    }

    // 구글 시트 CSV 대신 받아 오기(브라우저 CORS 회피)
    if (url.pathname === '/api/sheet') {
      const target = toSheetCsvUrl(url.searchParams.get('url') || '');
      if (!target) return Response.json({ error: '구글 시트 주소가 아니에요' }, { status: 400 });
      const r = await fetch(target, { redirect: 'follow' });
      const text = await r.text();
      if (!r.ok || /<html/i.test(text.slice(0, 200))) {
        return Response.json(
          { error: "시트를 읽지 못했어요. '파일 → 공유 → 웹에 게시'에서 CSV로 게시했는지 확인해 주세요." },
          { status: 400 },
        );
      }
      return new Response(text.slice(0, 500_000), { headers: { 'content-type': 'text/csv; charset=utf-8' } });
    }

    if (url.pathname.startsWith('/api/')) return new Response('not found', { status: 404 });
    return env.ASSETS.fetch(req);
  },
} satisfies ExportedHandler<Env>;

function toSheetCsvUrl(raw: string): string | null {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || u.hostname !== 'docs.google.com') return null;
  if (!u.pathname.startsWith('/spreadsheets/')) return null;
  // 웹에 게시한 링크(/pub, /pubhtml)는 CSV로
  if (/\/pub(html)?$/.test(u.pathname)) {
    u.pathname = u.pathname.replace(/\/pubhtml$/, '/pub');
    u.searchParams.set('output', 'csv');
    return u.toString();
  }
  // 일반 편집 링크는 export 주소로 (링크가 있는 모든 사용자에게 공유된 경우)
  const id = u.pathname.match(/\/spreadsheets\/d\/([^/]+)/)?.[1];
  if (!id) return null;
  const gid = (u.hash.match(/gid=(\d+)/) || u.search.match(/gid=(\d+)/))?.[1] || '0';
  return `https://docs.google.com/spreadsheets/d/${id}/export?format=csv&gid=${gid}`;
}

// ───────────────────────────── 방(Durable Object) ─────────────────────────────

interface MemberRec {
  team: number;
  nick: string;
  idx: number; // 모둠 안에서 들어온 순서(문제 순서 어긋나게 하기)
  queue: string[];
  again: { qid: string; at: number }[];
  served: number;
  cur: { qid: string; order: number[]; at: number; again: boolean } | null;
  streak: number;
  fastWrong: number;
  lockUntil: number;
  solved: number;
  correct: number;
  wrong: string[]; // 틀린 문제 id(마감 때 다시 보기)
}

interface TeamRec {
  shop: string;
  tabDevice: string | null;
}

interface StatRec {
  n: number;
  ok: number;
  wrong: Record<string, number>;
}

interface State {
  code: string;
  createdAt: number;
  phase: Phase;
  settings: Settings;
  round: number;
  phaseStart: number;
  phaseEnd: number;
  businessStart: number;
  teams: Record<number, TeamRec>;
  members: Record<string, MemberRec>;
  live: Record<number, Live>;
  stock: Record<number, Stock>;
  useSeq: Record<number, number>;
  questionSet: { name: string; count: number; hard: number } | null;
  items?: Record<number, Item[]>;
  itemFlash?: Record<number, { kind: ItemKind; at: number }>;
  asks?: Record<number, AskRec[]>;
}

/** 열린 손님 문제 */
interface AskRec {
  id: string;
  kind: 'q' | 'vip';
  qid: string;
  order: number[];
  tries: number;
  tried: string[]; // 왕관 손님: 이미 푼 기기
  until: number;
}

const ITEM_KINDS: ItemKind[] = ['flipper', 'ice', 'candy', 'golden', 'bigbatter'];

interface Attach {
  role: 'tv' | 'tab' | 'member';
  team?: number;
  device?: string;
}

export class Room extends DurableObject<Env> {
  s: State | null = null;
  questions: Question[] = [];
  qmap = new Map<string, Question>();
  stats: Record<string, StatRec> = {}; // key: 판|모둠|문제
  private dirty = false;
  private statsDirty = false;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.s = (await ctx.storage.get<State>('state')) || null;
      this.setQuestions((await ctx.storage.get<Question[]>('questions')) || []);
      this.stats = (await ctx.storage.get<Record<string, StatRec>>('stats')) || {};
    });
  }

  setQuestions(list: Question[]) {
    this.questions = list;
    this.qmap = new Map(list.map((q) => [q.id, q]));
  }

  /** 새 방으로 쓸 수 있으면 true */
  async init(code: string): Promise<boolean> {
    if (this.s && Date.now() - this.s.createdAt < ROOM_TTL) return false;
    await this.ctx.storage.deleteAll();
    this.s = {
      code,
      createdAt: Date.now(),
      phase: 'lobby',
      settings: { ...DEFAULT_SETTINGS },
      round: 1,
      phaseStart: Date.now(),
      phaseEnd: 0,
      businessStart: 0,
      teams: {},
      members: {},
      live: {},
      stock: {},
      useSeq: {},
      questionSet: null,
    };
    this.setQuestions([]);
    this.stats = {};
    await this.flush();
    await this.ctx.storage.setAlarm(this.s.createdAt + ROOM_TTL);
    return true;
  }

  async fetch(req: Request): Promise<Response> {
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    if (!this.s) {
      server.send(JSON.stringify({ t: 'reject', reason: '없는 방 번호예요' } satisfies ServerMsg));
      server.close(4004, 'no room');
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  // ── 저장과 알림 ──
  /**
   * 바뀐 것을 표시만 하고, 몇 초에 한 번 모아서 씀.
   * 화면에는 바로 알리고(broadcast) 저장만 늦추므로 게임은 그대로 빠름.
   * 타이머가 남아 있는 동안에는 방이 잠들지 않아 기록이 사라지지 않음.
   */
  async save() {
    this.dirty = true;
    if (!this.flushTimer) this.flushTimer = setTimeout(() => void this.flush(), FLUSH_MS);
  }

  saveStats() {
    this.statsDirty = true;
    void this.save();
  }

  async flush() {
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.flushTimer = null;
    if (!this.s) return;
    const entries: Record<string, unknown> = {};
    if (this.dirty) entries.state = this.s;
    if (this.statsDirty) entries.stats = this.stats;
    this.dirty = false;
    this.statsDirty = false;
    if (Object.keys(entries).length) await this.ctx.storage.put(entries);
  }

  view(): RoomView {
    const s = this.s!;
    const online = new Map<string, boolean>();
    let tvOn = false;
    for (const ws of this.ctx.getWebSockets()) {
      const a = ws.deserializeAttachment() as Attach | null;
      if (!a) continue;
      if (a.role === 'tv') tvOn = true;
      if (a.device) online.set(`${a.role}:${a.device}`, true);
    }
    void tvOn;
    const teams = Object.entries(s.teams).map(([k, t]) => {
      const team = Number(k);
      const members = Object.entries(s.members)
        .filter(([, m]) => m.team === team)
        .sort((a, b) => a[1].idx - b[1].idx)
        .map(([dev, m]) => ({ nick: m.nick, on: !!online.get(`member:${dev}`) }));
      return {
        team,
        shop: t.shop,
        tab: (!t.tabDevice ? 'none' : online.get(`tab:${t.tabDevice}`) ? 'on' : 'off') as 'none' | 'on' | 'off',
        members,
      };
    });
    teams.sort((a, b) => a.team - b.team);
    return {
      code: s.code,
      phase: s.phase,
      settings: { ...DEFAULT_SETTINGS, ...s.settings },
      round: s.round,
      phaseStart: s.phaseStart,
      phaseEnd: s.phaseEnd,
      businessStart: s.businessStart,
      teams,
      live: s.live,
      stock: s.stock,
      useSeq: s.useSeq || {},
      questionSet: s.questionSet,
      items: s.items || {},
      itemFlash: s.itemFlash || {},
      now: Date.now(),
    };
  }

  send(ws: WebSocket, msg: ServerMsg) {
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      /* 끊긴 연결 */
    }
  }

  broadcast() {
    if (!this.s) return;
    const msg = JSON.stringify({ t: 'state', room: this.view() } satisfies ServerMsg);
    for (const ws of this.ctx.getWebSockets()) {
      if (!ws.deserializeAttachment()) continue;
      try {
        ws.send(msg);
      } catch {
        /* 무시 */
      }
    }
  }

  async commit() {
    await this.save();
    this.broadcast();
  }

  // ── 단계 진행 ──
  async scheduleAlarm() {
    const s = this.s!;
    const times = [s.createdAt + ROOM_TTL];
    if (s.phase === 'collect' || s.phase === 'countdown' || s.phase === 'business') times.push(s.phaseEnd);
    await this.ctx.storage.setAlarm(Math.min(...times));
  }

  async alarm() {
    const s = this.s;
    if (!s) return;
    const now = Date.now();
    if (now >= s.createdAt + ROOM_TTL) {
      for (const ws of this.ctx.getWebSockets()) ws.close(4000, 'room expired');
      if (this.flushTimer) clearTimeout(this.flushTimer);
      this.flushTimer = null;
      await this.ctx.storage.deleteAll();
      this.s = null;
      return;
    }
    let changed = false;
    while ((s.phase === 'collect' || s.phase === 'countdown' || s.phase === 'business') && now >= s.phaseEnd - 50) {
      this.advance();
      changed = true;
    }
    if (changed) {
      await this.commit();
      this.pushNoQuestionIfEnded();
      // 마감 기록은 바로 저장
      if (s.phase === 'ended') await this.flush();
    }
    await this.scheduleAlarm();
  }

  advance() {
    const s = this.s!;
    if (s.phase === 'collect') {
      this.enter('countdown', COUNTDOWN_MS);
      s.businessStart = s.phaseEnd;
    } else if (s.phase === 'countdown') {
      this.enter('business', s.settings.minutes * 60_000);
      s.businessStart = s.phaseStart;
    } else if (s.phase === 'business') {
      s.phase = 'ended';
      s.phaseStart = s.phaseEnd;
      s.phaseEnd = 0;
    }
  }

  enter(phase: Phase, ms: number) {
    const s = this.s!;
    const start = s.phaseEnd && s.phaseEnd > Date.now() - 5000 ? s.phaseEnd : Date.now();
    s.phase = phase;
    s.phaseStart = start;
    s.phaseEnd = start + ms;
  }

  async startRound() {
    const s = this.s!;
    s.phaseEnd = 0;
    s.live = {};
    s.stock = {};
    s.useSeq = {};
    s.items = {};
    s.itemFlash = {};
    s.asks = {};
    for (const k of Object.keys(s.teams)) {
      s.live[+k] = { ...EMPTY_LIVE };
      s.stock[+k] = { ...EMPTY_STOCK };
    }
    for (const m of Object.values(s.members)) {
      m.cur = null;
      m.streak = 0;
      m.fastWrong = 0;
      m.lockUntil = 0;
      m.solved = 0;
      m.correct = 0;
      m.wrong = [];
    }
    if (s.settings.mode === 'learn' && this.questions.length) {
      this.enter('collect', s.settings.collectMin * 60_000);
      s.businessStart = s.phaseEnd + COUNTDOWN_MS;
    } else {
      this.enter('countdown', COUNTDOWN_MS);
      s.businessStart = s.phaseEnd;
    }
    await this.commit();
    await this.scheduleAlarm();
    // 재료 담당에게 첫 문제
    for (const ws of this.ctx.getWebSockets()) {
      const a = ws.deserializeAttachment() as Attach | null;
      if (a?.role === 'member' && a.device) this.serve(ws, a.device);
    }
  }

  pushNoQuestionIfEnded() {
    const s = this.s!;
    if (s.phase !== 'ended') return;
    // 남은 손님 문제는 모두 닫힘
    for (const team of Object.keys(s.asks || {})) {
      s.asks![+team] = [];
      this.pushAsks(+team);
    }
    for (const ws of this.ctx.getWebSockets()) {
      const a = ws.deserializeAttachment() as Attach | null;
      if (a?.role === 'member' && a.device) {
        this.send(ws, { t: 'noq', reason: 'ended' });
        this.sendMe(ws, a.device);
      }
    }
  }

  // ── 문제 내기와 채점 ──
  quizOpen(): boolean {
    const s = this.s!;
    return s.settings.mode === 'learn' && this.questions.length > 0 && (s.phase === 'collect' || s.phase === 'countdown' || s.phase === 'business');
  }

  refill(m: MemberRec, device: string) {
    const ids = this.questions.map((q) => q.id);
    // 같은 판, 같은 모둠은 같은 섞임 순서를 쓰고 사람마다 시작점을 달리함
    const seed = hash(`${this.s!.code}|${this.s!.round}|${m.team}|${m.served}|${m.idx === 0 ? '' : ''}`);
    const order = shuffle(ids, seed);
    const off = m.served === 0 ? Math.floor((order.length * m.idx) / MAX_MEMBERS) : 0;
    m.queue = order.slice(off).concat(order.slice(0, off));
    void device;
  }

  pickNext(m: MemberRec, device: string): { q: Question; again: boolean } | null {
    if (!this.questions.length) return null;
    const ai = m.again.findIndex((a) => a.at <= m.served);
    if (ai >= 0) {
      const [a] = m.again.splice(ai, 1);
      const q = this.qmap.get(a.qid);
      if (q) return { q, again: true };
    }
    for (let tries = 0; tries < 3; tries++) {
      if (!m.queue.length) this.refill(m, device);
      while (m.queue.length) {
        const q = this.qmap.get(m.queue.shift()!);
        if (q) return { q, again: false };
      }
    }
    return null;
  }

  serve(ws: WebSocket, device: string) {
    const s = this.s!;
    const m = s.members[device];
    if (!m) return;
    if (!this.quizOpen()) {
      this.send(ws, { t: 'noq', reason: s.phase === 'ended' ? 'ended' : s.settings.mode === 'learn' ? 'wait' : 'basic' });
      if (s.phase === 'ended') this.sendMe(ws, device);
      return;
    }
    if (m.lockUntil > Date.now()) this.send(ws, { t: 'lock', until: m.lockUntil });
    if (!m.cur) {
      const pick = this.pickNext(m, device);
      if (!pick) return this.send(ws, { t: 'noq', reason: 'empty' });
      m.served++;
      const order = pick.q.type === 'choice' ? shuffle([0, 1, 2, 3], Math.random() * 1e9) : [];
      m.cur = { qid: pick.q.id, order, at: Date.now(), again: pick.again };
    }
    const q = this.qmap.get(m.cur.qid)!;
    m.cur.at = Date.now();
    this.send(ws, {
      t: 'q',
      q: {
        id: q.id,
        type: q.type,
        text: q.text,
        choices: q.type === 'choice' ? m.cur.order.map((i) => q.choices[i]) : undefined,
        again: m.cur.again,
      },
    });
    void this.save();
  }

  sendMe(ws: WebSocket, device: string) {
    const m = this.s!.members[device];
    if (!m) return;
    this.send(ws, {
      t: 'me',
      solved: m.solved,
      correct: m.correct,
      wrong: [...new Set(m.wrong)]
        .map((id) => this.qmap.get(id))
        .filter((q): q is Question => !!q)
        .map((q) => ({ text: q.text, answer: answerText(q), explain: q.explain })),
    });
  }

  async answer(ws: WebSocket, device: string, msg: { qid: string; value: number | string; ing: Ing }) {
    const s = this.s!;
    const m = s.members[device];
    if (!m || !m.cur || m.cur.qid !== msg.qid || !this.quizOpen()) return;
    const now = Date.now();
    if (m.lockUntil > now) return this.send(ws, { t: 'lock', until: m.lockUntil });
    const q = this.qmap.get(m.cur.qid);
    if (!q) return;
    const ing: Ing = ingsFor(s.settings.level).includes(msg.ing) ? msg.ing : 'batter';

    let ok = false;
    let picked = '';
    if (q.type === 'choice') {
      const shown = Number(msg.value);
      const orig = m.cur.order[shown];
      ok = orig === q.answer;
      picked = q.choices[orig] ?? '';
    } else {
      const v = normalizeAnswer(String(msg.value).slice(0, 80));
      ok = v.length > 0 && (q.answer as string[]).some((a) => normalizeAnswer(a) === v);
      picked = String(msg.value).slice(0, 30).trim();
    }
    const quick = q.type === 'choice' && now - m.cur.at < 1000;

    // 통계(문제별 푸는 횟수, 정답, 고른 오답)
    this.record(m.team, q.id, ok, picked);

    const live = (s.live[m.team] ||= { ...EMPTY_LIVE });
    live.answered++;
    m.solved++;
    let add = 0;
    let bonus = 0;
    let rush = false;
    if (ok) {
      m.correct++;
      live.correct++;
      m.streak++;
      m.fastWrong = 0;
      const stock = (s.stock[m.team] ||= { ...EMPTY_STOCK });
      // 영업 중 재료 바닥(2개 이하)이면 급구 보너스로 두 배
      rush = s.phase === 'business' && stock[ing] <= LOW_STOCK;
      add = BUNDLE[ing] * (rush ? 2 : 1);
      if (m.streak % 3 === 0) bonus = BUNDLE[ing];
      stock[ing] = Math.min(999, stock[ing] + add + bonus);
    } else {
      m.streak = 0;
      m.wrong.push(q.id);
      m.again.push({ qid: q.id, at: m.served + 3 });
      if (quick) {
        m.fastWrong++;
        if (m.fastWrong >= 3) {
          m.fastWrong = 0;
          m.lockUntil = now + 5000;
        }
      } else m.fastWrong = 0;
    }
    m.cur = null;
    this.send(ws, {
      t: 'result',
      qid: q.id,
      ok,
      ing,
      add,
      bonus,
      streak: m.streak,
      answer: answerText(q),
      explain: q.explain,
      rush,
    });
    if (m.lockUntil > now) this.send(ws, { t: 'lock', until: m.lockUntil });
    this.saveStats();
    await this.commit();
  }

  grade(q: Question, order: number[], value: number | string) {
    if (q.type === 'choice') {
      const orig = order[Number(value)];
      return { ok: orig === q.answer, picked: q.choices[orig] ?? '' };
    }
    const v = normalizeAnswer(String(value).slice(0, 80));
    return {
      ok: v.length > 0 && (q.answer as string[]).some((a) => normalizeAnswer(a) === v),
      picked: String(value).slice(0, 30).trim(),
    };
  }

  record(team: number, qid: string, ok: boolean, picked: string) {
    const key = `${this.s!.round}|${team}|${qid}`;
    const st = (this.stats[key] ||= { n: 0, ok: 0, wrong: {} });
    st.n++;
    if (ok) st.ok++;
    else if (picked) st.wrong[picked] = (st.wrong[picked] || 0) + 1;
  }

  // ── 손님 문제(문제 손님·왕관 손님) ──
  pickAskQuestion(kind: 'q' | 'vip', not = ''): Question | null {
    const qs = this.questions.filter((q) => q.id !== not);
    if (!qs.length) return this.questions[0] ?? null;
    const pools =
      kind === 'vip'
        ? [qs.filter((q) => q.hard && q.type === 'short'), qs.filter((q) => q.hard), qs.filter((q) => q.type === 'short'), qs]
        : [qs.filter((q) => !q.hard), qs];
    const pool = pools.find((p) => p.length)!;
    return pool[Math.floor(Math.random() * pool.length)];
  }

  sockets(role: string, team: number) {
    return this.ctx.getWebSockets().filter((w) => {
      const a = w.deserializeAttachment() as Attach | null;
      return a?.role === role && a.team === team;
    });
  }

  askOut(r: AskRec, device: string): AskOut | null {
    const q = this.qmap.get(r.qid);
    if (!q) return null;
    return {
      id: r.id,
      kind: r.kind,
      q: { id: q.id, type: q.type, text: q.text, choices: q.type === 'choice' ? r.order.map((i) => q.choices[i]) : undefined },
      until: r.until,
      tried: r.tried.includes(device),
    };
  }

  pushAsks(team: number, only?: WebSocket) {
    const list = this.s!.asks?.[team] || [];
    for (const w of only ? [only] : this.sockets('member', team)) {
      const a = w.deserializeAttachment() as Attach;
      this.send(w, { t: 'asks', list: list.map((r) => this.askOut(r, a.device || '')).filter((x): x is AskOut => !!x) });
    }
  }

  closeAsk(team: number, id: string, done: Omit<Extract<ServerMsg, { t: 'askDone' }>, 't' | 'id'>) {
    const s = this.s!;
    s.asks ||= {};
    s.asks[team] = (s.asks[team] || []).filter((r) => r.id !== id);
    for (const w of this.sockets('tab', team)) this.send(w, { t: 'askDone', id, ...done });
    this.pushAsks(team);
  }

  /** 아이템 상자 열기: 큰 반죽통은 바로 창고로, 칸이 가득 차면 반죽 +3 */
  awardItem(team: number): { item: ItemKind; overflow: boolean } {
    const s = this.s!;
    const item = ITEM_KINDS[Math.floor(Math.random() * ITEM_KINDS.length)];
    const stock = (s.stock[team] ||= { ...EMPTY_STOCK });
    s.items ||= {};
    s.itemFlash ||= {};
    const list = (s.items[team] ||= []);
    let overflow = false;
    if (item === 'bigbatter') stock.batter = Math.min(999, stock.batter + 6);
    else if (list.length >= ITEM_SLOTS) {
      overflow = true;
      stock.batter = Math.min(999, stock.batter + 3);
    } else list.push({ uid: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, kind: item });
    s.itemFlash[team] = { kind: item, at: Date.now() };
    return { item, overflow };
  }

  async openAsk(ws: WebSocket, team: number, id: string, kind: 'q' | 'vip') {
    const s = this.s!;
    id = String(id || '').slice(0, 40);
    if (!id || (kind !== 'q' && kind !== 'vip')) return;
    const fail = (reason: string) => this.send(ws, { t: 'askDone', id, ok: false, reason });
    if (!this.quizOpen() || s.phase !== 'business') return fail('closed');
    const online = this.sockets('member', team).length;
    if (!online) return fail('nobody');
    s.asks ||= {};
    const list = (s.asks[team] ||= []);
    if (list.some((r) => r.id === id)) return;
    if (list.length >= 4) return fail('busy');
    const q = this.pickAskQuestion(kind);
    if (!q) return fail('empty');
    list.push({
      id,
      kind,
      qid: q.id,
      order: q.type === 'choice' ? shuffle([0, 1, 2, 3], Math.random() * 1e9) : [],
      tries: 0,
      tried: [],
      until: kind === 'vip' ? Date.now() + VIP_SECONDS * 1000 : 0,
    });
    this.pushAsks(team);
    await this.save();
  }

  async askAnswer(ws: WebSocket, device: string, id: string, value: number | string) {
    const s = this.s!;
    const m = s.members[device];
    if (!m) return;
    const r = (s.asks?.[m.team] || []).find((x) => x.id === id);
    if (!r) return this.pushAsks(m.team, ws);
    const now = Date.now();
    if (r.kind === 'vip' && now > r.until + 1500) {
      this.closeAsk(m.team, r.id, { ok: false, reason: 'timeout' });
      return this.commit();
    }
    if (r.tried.includes(device)) return;
    const q = this.qmap.get(r.qid);
    if (!q) return;
    const { ok, picked } = this.grade(q, r.order, value);
    this.record(m.team, q.id, ok, picked);
    const live = (s.live[m.team] ||= { ...EMPTY_LIVE });
    live.answered++;
    m.solved++;
    if (ok) {
      live.correct++;
      m.correct++;
      const award = r.kind === 'vip' ? this.awardItem(m.team) : null;
      this.send(ws, { t: 'askResult', id, ok, answer: answerText(q), explain: q.explain, closed: true, next: false, item: award?.item });
      this.closeAsk(m.team, r.id, { ok: true, by: m.nick, item: award?.item, overflow: award?.overflow });
    } else {
      m.wrong.push(q.id);
      if (r.kind === 'q') {
        r.tries++;
        if (r.tries >= 2) {
          this.send(ws, { t: 'askResult', id, ok, answer: answerText(q), explain: q.explain, closed: true, next: false });
          this.closeAsk(m.team, r.id, { ok: false, reason: 'wrong' });
        } else {
          // 다른 문제로 한 번 더
          const nq = this.pickAskQuestion('q', q.id);
          if (nq) {
            r.qid = nq.id;
            r.order = nq.type === 'choice' ? shuffle([0, 1, 2, 3], Math.random() * 1e9) : [];
          }
          this.send(ws, { t: 'askResult', id, ok, answer: answerText(q), explain: q.explain, closed: false, next: true });
          this.pushAsks(m.team);
        }
      } else {
        r.tried.push(device);
        this.send(ws, { t: 'askResult', id, ok, answer: answerText(q), explain: q.explain, closed: false, next: false });
        this.pushAsks(m.team);
      }
    }
    this.saveStats();
    await this.commit();
  }

  report(): ReportRow[] {
    const s = this.s!;
    const rows: ReportRow[] = [];
    for (const [key, st] of Object.entries(this.stats)) {
      const [round, team, qid] = key.split('|');
      if (Number(round) !== s.round) continue;
      const q = this.qmap.get(qid);
      if (!q) continue;
      rows.push({ qid, text: q.text, answer: answerText(q), explain: q.explain, team: Number(team), n: st.n, ok: st.ok, wrong: st.wrong });
    }
    return rows;
  }

  // ── 메시지 받기 ──
  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    if (!this.s) return;
    let msg: ClientMsg;
    try {
      msg = JSON.parse(typeof raw === 'string' ? raw : new TextDecoder().decode(raw));
    } catch {
      return;
    }
    const s = this.s;
    const a = ws.deserializeAttachment() as Attach | null;

    if (msg.t === 'ping') return this.send(ws, { t: 'pong', c: msg.c, s: Date.now() });

    if (msg.t === 'hello') return this.hello(ws, msg);
    if (!a) return;

    if (a.role === 'tv') {
      if (msg.t === 'settings' && (s.phase === 'lobby' || s.phase === 'ended')) {
        s.settings = cleanSettings(msg.settings);
        return this.commit();
      }
      if (msg.t === 'questions' && (s.phase === 'lobby' || s.phase === 'ended')) {
        const list = sanitizeQuestions(msg.list);
        this.setQuestions(list);
        for (const m of Object.values(s.members)) {
          m.queue = [];
          m.again = [];
          m.cur = null;
          m.served = 0;
        }
        s.questionSet = list.length
          ? { name: String(msg.name || '문제').slice(0, 40), count: list.length, hard: list.filter((q) => q.hard).length }
          : null;
        await this.ctx.storage.put('questions', list);
        return this.commit();
      }
      if ((msg.t === 'start' && s.phase === 'lobby') || (msg.t === 'again' && s.phase === 'ended')) {
        if (msg.t === 'again') s.round++;
        return this.startRound();
      }
      if (msg.t === 'report') return this.send(ws, { t: 'report', round: s.round, rows: this.report() });
      if (msg.t === 'lobby') {
        s.phase = 'lobby';
        s.phaseEnd = 0;
        if (s.round > 1 || Object.keys(s.live).length) s.round++;
        await this.commit();
        for (const ws2 of this.ctx.getWebSockets()) {
          const a2 = ws2.deserializeAttachment() as Attach | null;
          if (a2?.role === 'member' && a2.device) this.serve(ws2, a2.device);
        }
        return this.scheduleAlarm();
      }
      return;
    }

    if (a.role === 'tab' && a.team != null) {
      if (msg.t === 'live' && msg.round === s.round && (s.phase === 'business' || s.phase === 'ended')) {
        const live = (s.live[a.team] ||= { ...EMPTY_LIVE });
        live.sales = clamp(msg.sales, 0, 1_000_000);
        live.sold = clamp(msg.sold, 0, 9999);
        live.burnt = clamp(msg.burnt, 0, 9999);
        live.happy = clamp(msg.happy, 0, 9999);
        live.recent = String(msg.recent || '').replace(/[^rcz]/g, '').slice(-20);
        return this.commit();
      }
      if (msg.t === 'use' && s.settings.mode === 'learn' && s.phase === 'business') {
        const stock = (s.stock[a.team] ||= { ...EMPTY_STOCK });
        s.useSeq ||= {};
        const seq = Math.floor(Number(msg.seq)) || 0;
        if (!(msg.ing in stock) || seq <= (s.useSeq[a.team] || 0)) return; // 이미 처리한 것(다시 보낸 것)
        s.useSeq[a.team] = seq;
        if (stock[msg.ing] <= 0) {
          this.send(ws, { t: 'useFail', ing: msg.ing, seq });
          return this.commit();
        }
        stock[msg.ing]--;
        return this.commit();
      }
      if (msg.t === 'ask') return this.openAsk(ws, a.team, msg.id, msg.kind);
      if (msg.t === 'askCancel') {
        const has = (s.asks?.[a.team] || []).some((r) => r.id === msg.id);
        if (has) {
          s.asks![a.team] = s.asks![a.team].filter((r) => r.id !== msg.id);
          this.pushAsks(a.team);
          return this.save();
        }
        return;
      }
      if (msg.t === 'useItem') {
        const list = s.items?.[a.team];
        if (!list) return;
        const i = list.findIndex((it) => it.uid === msg.uid);
        if (i >= 0) {
          list.splice(i, 1);
          return this.commit();
        }
        return;
      }
      return;
    }

    if (a.role === 'member' && a.device) {
      if (msg.t === 'next') return this.serve(ws, a.device);
      if (msg.t === 'skip') {
        const m = s.members[a.device];
        if (m?.cur && m.cur.qid === msg.qid) {
          m.again.push({ qid: m.cur.qid, at: m.served + 5 });
          m.cur = null;
        }
        this.serve(ws, a.device);
        return this.save();
      }
      if (msg.t === 'answer') return this.answer(ws, a.device, msg);
      if (msg.t === 'askAnswer') return this.askAnswer(ws, a.device, String(msg.id), msg.value);
    }
  }

  async hello(ws: WebSocket, msg: Extract<ClientMsg, { t: 'hello' }>) {
    const s = this.s!;
    if (msg.role === 'tv') {
      ws.serializeAttachment({ role: 'tv' } satisfies Attach);
      this.send(ws, { t: 'welcome', role: 'tv' });
      return this.commit();
    }
    const team = Math.floor(Number(msg.team));
    if (!(team >= 1 && team <= MAX_TEAMS)) return this.send(ws, { t: 'reject', reason: '모둠 번호는 1~8이에요' });
    const device = String(msg.device || '').slice(0, 40);
    if (!device) return this.send(ws, { t: 'reject', reason: '기기 정보가 없어요' });

    if (msg.role === 'tab') {
      const shop = String(msg.shop || '').trim().slice(0, 8);
      if (!shop) return this.send(ws, { t: 'reject', reason: '가게 이름을 적어 주세요' });
      const cur = s.teams[team];
      if (cur?.tabDevice && cur.tabDevice !== device && this.isOnline('tab', cur.tabDevice)) {
        return this.send(ws, { t: 'reject', reason: `${team}모둠은 이미 다른 탭이 쓰고 있어요` });
      }
      // 같은 기기가 다른 모둠으로 옮기면 예전 모둠을 비움
      for (const [k, t] of Object.entries(s.teams)) {
        if (+k !== team && t.tabDevice === device) t.tabDevice = null;
      }
      s.teams[team] = { shop, tabDevice: device };
      s.live[team] ||= { ...EMPTY_LIVE };
      s.stock[team] ||= { ...EMPTY_STOCK };
      this.closeOthers('tab', device, ws);
      ws.serializeAttachment({ role: 'tab', team, device } satisfies Attach);
      this.send(ws, { t: 'welcome', role: 'tab', team });
      return this.commit();
    }

    // 재료 담당
    const nick = String(msg.nick || '').trim().slice(0, 6);
    if (!nick) return this.send(ws, { t: 'reject', reason: '별명을 적어 주세요' });
    const existing = s.members[device];
    if (!existing || existing.team !== team) {
      const count = Object.values(s.members).filter((m) => m.team === team).length;
      if (count >= MAX_MEMBERS) return this.send(ws, { t: 'reject', reason: `${team}모둠은 재료 담당이 이미 ${MAX_MEMBERS}명이에요` });
      const usedIdx = new Set(Object.values(s.members).filter((m) => m.team === team).map((m) => m.idx));
      let idx = 0;
      while (usedIdx.has(idx)) idx++;
      s.members[device] = {
        team,
        nick,
        idx,
        queue: [],
        again: [],
        served: 0,
        cur: null,
        streak: 0,
        fastWrong: 0,
        lockUntil: 0,
        solved: 0,
        correct: 0,
        wrong: [],
      };
    } else existing.nick = nick;
    s.teams[team] ||= { shop: '', tabDevice: null };
    s.live[team] ||= { ...EMPTY_LIVE };
    s.stock[team] ||= { ...EMPTY_STOCK };
    this.closeOthers('member', device, ws);
    ws.serializeAttachment({ role: 'member', team, device } satisfies Attach);
    this.send(ws, { t: 'welcome', role: 'member', team });
    this.pushAsks(team, ws);
    await this.commit();
    this.serve(ws, device);
  }

  isOnline(role: string, device: string) {
    return this.ctx.getWebSockets().some((w) => {
      const a = w.deserializeAttachment() as Attach | null;
      return a?.role === role && a.device === device;
    });
  }

  closeOthers(role: string, device: string, keep: WebSocket) {
    for (const w of this.ctx.getWebSockets()) {
      if (w === keep) continue;
      const a = w.deserializeAttachment() as Attach | null;
      if (a?.role === role && a.device === device) {
        w.serializeAttachment(null);
        try {
          w.close(4001, 'replaced');
        } catch {
          /* 무시 */
        }
      }
    }
  }

  async webSocketClose(ws: WebSocket) {
    ws.serializeAttachment(null);
    this.broadcast();
    await this.flushIfEmpty();
  }

  async webSocketError(ws: WebSocket) {
    ws.serializeAttachment(null);
    this.broadcast();
    await this.flushIfEmpty();
  }

  /** 모두 나가면 남은 것을 바로 저장 */
  async flushIfEmpty() {
    const left = this.ctx.getWebSockets().some((w) => w.deserializeAttachment());
    if (!left) await this.flush();
  }
}

function cleanSettings(x: Partial<Settings>): Settings {
  const pick = <T,>(v: unknown, ok: readonly T[], d: T): T => (ok.includes(v as T) ? (v as T) : d);
  return {
    mode: pick(x?.mode, ['basic', 'learn'] as const, DEFAULT_SETTINGS.mode),
    minutes: pick(x?.minutes, [2, 3, 5] as const, DEFAULT_SETTINGS.minutes),
    level: pick(x?.level, [1, 2, 3, 'auto'] as const, DEFAULT_SETTINGS.level),
    swap: pick(x?.swap, [0, 60, 30] as const, DEFAULT_SETTINGS.swap),
    collectMin: pick(x?.collectMin, [1, 2, 3] as const, DEFAULT_SETTINGS.collectMin),
    askGuests: pick(x?.askGuests, [0, 1, 2] as const, DEFAULT_SETTINGS.askGuests),
    vip: pick(x?.vip, [0, 60, 30] as const, DEFAULT_SETTINGS.vip),
  };
}

function clamp(v: unknown, lo: number, hi: number) {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : lo;
}

function hash(str: string) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  return h >>> 0;
}

function shuffle<T>(arr: T[], seed: number): T[] {
  const a = arr.slice();
  let x = Math.floor(seed) || 1;
  const rnd = () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return ((x >>> 0) % 100000) / 100000;
  };
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
