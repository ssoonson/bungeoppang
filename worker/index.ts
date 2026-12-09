import { DurableObject } from 'cloudflare:workers';
import {
  BUNDLE,
  DEFAULT_SETTINGS,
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
}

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
    await this.save();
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
  async save() {
    if (this.s) await this.ctx.storage.put('state', this.s);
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
      settings: s.settings,
      round: s.round,
      phaseStart: s.phaseStart,
      phaseEnd: s.phaseEnd,
      businessStart: s.businessStart,
      teams,
      live: s.live,
      stock: s.stock,
      useSeq: s.useSeq || {},
      questionSet: s.questionSet,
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
    const key = `${s.round}|${m.team}|${q.id}`;
    const st = (this.stats[key] ||= { n: 0, ok: 0, wrong: {} });
    st.n++;
    if (ok) st.ok++;
    else if (picked) st.wrong[picked] = (st.wrong[picked] || 0) + 1;

    const live = (s.live[m.team] ||= { ...EMPTY_LIVE });
    live.answered++;
    m.solved++;
    let add = 0;
    let bonus = 0;
    if (ok) {
      m.correct++;
      live.correct++;
      m.streak++;
      m.fastWrong = 0;
      add = BUNDLE[ing];
      if (m.streak % 3 === 0) bonus = BUNDLE[ing];
      const stock = (s.stock[m.team] ||= { ...EMPTY_STOCK });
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
    });
    if (m.lockUntil > now) this.send(ws, { t: 'lock', until: m.lockUntil });
    await this.ctx.storage.put('stats', this.stats);
    await this.commit();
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
  }

  async webSocketError(ws: WebSocket) {
    ws.serializeAttachment(null);
    this.broadcast();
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
