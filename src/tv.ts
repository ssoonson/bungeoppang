import './fonts';
import './style.css';
import { icon } from './icons';
import QRCode from 'qrcode';
import { Conn, esc, h, mmss, won, $ } from './net';
import { sfx, unlockAudio } from './sound';
import { BUILTIN } from './shared/builtin';
import { parseCsv, rowsToQuestions, type ParseResult } from './shared/questions';
import {
  FLAVOR_NAME,
  ING_NAME,
  ITEM_NAME,
  PRICE,
  ingsFor,
  type Ing,
  type Live,
  type Question,
  type ReportRow,
  type RoomView,
  type Settings,
} from './shared/types';

const app = $('#app');
let conn: Conn | null = null;
let room: RoomView | null = null;
let shownPhase = '';
let lastSales: Record<number, number> = {};
let lastSold: Record<number, number> = {};
let pending: { name: string; result: ParseResult } | null = null;
let qTab: 'sheet' | 'file' | 'builtin' = 'builtin';
let lastTickSec = -1;

const params = new URLSearchParams(location.search);

async function boot() {
  let code = params.get('room');
  if (!code || !/^\d{4}$/.test(code)) {
    app.innerHTML = `<div class="sheet-page"><div class="sheet note"><h2>가게 문을 여는 중…</h2></div></div>`;
    try {
      const r = await fetch('/api/rooms', { method: 'POST' });
      const j = (await r.json()) as { code?: string; error?: string };
      if (!j.code) throw new Error(j.error || '방을 열지 못했어요');
      code = j.code as string;
      history.replaceState(null, '', `?room=${code}`);
    } catch (e) {
      app.innerHTML = `<div class="sheet-page"><div class="sheet note"><h2>방을 열지 못했어요</h2><p>${esc((e as Error).message)}</p><button class="stamp-btn" onclick="location.reload()">다시 시도</button></div></div>`;
      return;
    }
  }
  conn = new Conn(
    code!,
    () => ({ t: 'hello', role: 'tv' }),
    (m) => {
      if (m.t === 'state') onState(m.room);
      if (m.t === 'report' && room && m.round === room.round) {
        report = m.rows;
        if (room.phase === 'ended' && endPage > 0) renderEnded();
      }
      if (m.t === 'reject') {
        app.innerHTML = `<div class="sheet-page"><div class="sheet note"><h2>${esc(m.reason)}</h2><a class="stamp-btn" href="/tv.html">새 방 열기</a></div></div>`;
      }
    },
  );
  setInterval(tickTimers, 250);
}

function joinUrl() {
  return `${location.origin}/?room=${room?.code ?? ''}`;
}

function onState(r: RoomView) {
  room = r;
  const key = `${r.phase}`;
  if (key !== shownPhase) {
    shownPhase = key;
    if (r.phase === 'lobby') renderLobby();
    else if (r.phase === 'collect') renderCollect();
    else if (r.phase === 'countdown' || r.phase === 'business') renderBusiness();
    else if (r.phase === 'ended') renderEndedOnce();
    if (r.phase === 'ended') sfx.end();
    if (r.phase === 'business') sfx.go();
  }
  if (r.phase === 'lobby') updateLobby();
  else if (r.phase === 'collect') updateCollect();
  else if (r.phase === 'countdown' || r.phase === 'business') updateBusiness();
  else if (r.phase === 'ended') renderEndedOnce();
}

let endedKey = '';
function renderEndedOnce() {
  const key = JSON.stringify([room!.round, room!.live, room!.teams.map((t) => t.shop)]);
  if (key === endedKey && document.getElementById('again')) return;
  endedKey = key;
  renderEnded();
}

function tickTimers() {
  if (!room || !conn) return;
  const now = conn.now();
  const el = document.getElementById('bigTime');
  if (!el) return;
  if (room.phase === 'collect') {
    el.textContent = mmss(room.phaseEnd - now);
  } else if (room.phase === 'countdown') {
    const s = Math.ceil((room.businessStart - now) / 1000);
    el.textContent = s > 0 ? String(s) : '시작!';
    if (s !== lastTickSec && s > 0) sfx.tick();
    lastTickSec = s;
  } else if (room.phase === 'business') {
    const left = room.phaseEnd - now;
    el.textContent = mmss(left);
    el.classList.toggle('warn', left <= 30000);
    const s = Math.ceil(left / 1000);
    if (left <= 30000 && s !== lastTickSec && s % 1 === 0 && s > 0 && s <= 10) sfx.tick();
    lastTickSec = s;
  }
}

// ───────────────────── 공통 머리 ─────────────────────
function head(phase: string, right = '') {
  return `<div class="bag-edge" aria-hidden="true"></div>
    <header class="tv-head">
      <div class="tv-brand"><img src="/art/fish.png" alt="">붕어빵 타이쿤 <span class="phase">${phase}</span></div>
      ${right}
    </header>`;
}

// ───────────────────── 대기실 ─────────────────────
function renderLobby() {
  const r = room!;
  app.innerHTML = `
    ${head(
      '대기실',
      `<div class="code-tag"><div class="label">방<br>번호</div><div class="code-digits">${r.code
        .split('')
        .map((c) => `<span>${c}</span>`)
        .join('')}</div></div>`,
    )}
    <main class="tv-body lobby">
      <div class="side-stack">
        <div class="note join-note">
          <canvas id="qr" aria-label="참가 QR"></canvas>
          <div>
            <h2>이렇게 들어와요</h2>
            <ol>
              <li>QR을 찍거나 <b>${esc(location.host)}</b> 열기</li>
              <li>모둠 태블릿은 <b>굽기 탭</b>, 내 기기는 <b>재료 담당</b></li>
              <li>방 번호 <b class="num">${r.code}</b>, 모둠 번호, 이름 적기</li>
            </ol>
          </div>
        </div>
        <div class="receipt-shadow"><div class="receipt">
          <h2>오늘의 영업 설정</h2>
          <div id="settings"></div>
        </div></div>
        <div id="qpanel" class="receipt-shadow"></div>
      </div>
      <div>
        <h2 style="font-size:2rem;margin-top:6px">우리 반 가게들</h2>
        <div class="teams" id="teams"></div>
        <div class="start-row">
          <button class="stamp-btn big" id="start">${icon('play', 34)}영업 시작!</button>
          <button class="stamp-btn line sm" id="fs">${icon('sound', 22)}전체화면 · 소리 켜기</button>
          <a class="stamp-btn line sm" href="/">${icon('home', 22)}처음으로</a>
        </div>
        <p class="note-line" id="startNote"></p>
      </div>
    </main>`;
  void QRCode.toCanvas($<HTMLCanvasElement>('#qr'), joinUrl(), { width: 200, margin: 1, color: { dark: '#1d130b', light: '#ffffff' } });
  $('#start').addEventListener('click', () => {
    unlockAudio();
    // 학습용인데 문제를 아직 안 정했으면, 고르던 문제(없으면 지난번·내장 문제)로 정하고 시작
    if (room?.settings.mode === 'learn' && !room.questionSet) {
      const set = fallbackSet();
      conn?.send({ t: 'questions', name: set.name, list: set.list });
      saveLastSet(set.name, set.list);
      pending = null;
    }
    conn?.send({ t: 'start' });
  });
  $('#fs').addEventListener('click', () => {
    unlockAudio();
    void document.documentElement.requestFullscreen?.().catch(() => {});
  });
  renderQPanel();
}

function updateLobby() {
  const r = room!;
  const teams = document.getElementById('teams');
  if (!teams) return;
  teams.innerHTML = Array.from({ length: 8 }, (_, i) => i + 1)
    .map((n) => {
      const t = r.teams.find((x) => x.team === n);
      if (!t) return `<div class="slot empty"><div class="n">${n}모둠</div><div class="shop">빈자리</div></div>`;
      const tab =
        t.tab === 'on'
          ? '<span class="dot on"></span>굽기 탭 준비됨'
          : t.tab === 'off'
            ? '<span class="dot off"></span>굽기 탭 끊김'
            : '<span class="dot off"></span>굽기 탭 기다리는 중';
      const on = t.members.filter((m) => m.on).length;
      return `<div class="slot note"><div class="n">${n}모둠</div><div class="shop">${esc(t.shop || '이름 없는 가게')}</div><div class="st">${tab}</div>${
        r.settings.mode === 'learn'
          ? `<div class="mem">재료 담당 ${on}명${t.members.length ? ' · ' + t.members.map((m) => esc(m.nick)).join(', ') : ''}</div>`
          : ''
      }</div>`;
    })
    .join('');
  renderSettings();
  const note = document.getElementById('startNote');
  if (note) {
    note.textContent =
      r.settings.mode === 'learn' && !r.questionSet
        ? `문제를 따로 정하지 않으면 '${fallbackSet().name}' 문제로 시작해요.`
        : r.teams.some((t) => t.tab === 'on')
          ? ''
          : '아직 굽기 탭이 없어요. 모둠 태블릿에서 굽기 탭으로 들어와요.';
  }
  updateQStatus();
}

const OPTS: { key: keyof Settings; label: string; opts: [Settings[keyof Settings], string][]; learnOnly?: boolean }[] = [
  { key: 'mode', label: '게임 방식', opts: [['learn', '학습용 · 문제 풀어 재료'], ['basic', '기본 · 재료 무한']] },
  { key: 'collectMin', label: '재료 모으기', opts: [[1, '1분'], [2, '2분'], [3, '3분']], learnOnly: true },
  { key: 'minutes', label: '영업 시간', opts: [[2, '2분'], [3, '3분'], [5, '5분']] },
  { key: 'level', label: '난이도', opts: [[1, '1단계'], [2, '2단계'], [3, '3단계'], ['auto', '점점 어렵게']] },
  { key: 'swap', label: '교대 알림', opts: [[0, '끄기'], [60, '1분마다'], [30, '30초마다']] },
  { key: 'askGuests', label: '문제 손님', opts: [[0, '끄기'], [1, '보통'], [2, '자주']], learnOnly: true },
  { key: 'vip', label: '왕관 손님', opts: [[0, '끄기'], [60, '1분마다'], [30, '30초마다']], learnOnly: true },
];

function renderSettings() {
  const r = room!;
  const box = document.getElementById('settings');
  if (!box) return;
  box.innerHTML = OPTS.filter((o) => !o.learnOnly || r.settings.mode === 'learn')
    .map(
      (o) => `<div class="opt-row"><b>${o.label}</b><div class="opts">${o.opts
        .map(([v, l]) => `<button class="opt" data-k="${o.key}" data-v="${v}" aria-pressed="${r.settings[o.key] === v}">${l}</button>`)
        .join('')}</div></div>`,
    )
    .join('');
  box.querySelectorAll<HTMLButtonElement>('button').forEach((b) =>
    b.addEventListener('click', () => {
      const k = b.dataset.k as keyof Settings;
      const raw = b.dataset.v!;
      const v = /^\d+$/.test(raw) ? Number(raw) : raw;
      conn?.send({ t: 'settings', settings: { ...room!.settings, [k]: v } as Settings });
    }),
  );
  const qp = document.getElementById('qpanel');
  if (qp) qp.hidden = r.settings.mode !== 'learn';
}

// ── 문제 불러오기 ──
function renderQPanel() {
  const qp = $('#qpanel');
  const last = loadLastSet();
  qp.innerHTML = `
    <div class="receipt qbox">
      <h2>문제 불러오기 <span id="qstatus"></span></h2>
      <div class="qtabs">
        <button class="opt" data-tab="builtin">${icon('box', 20)} 내장 문제</button>
        <button class="opt" data-tab="sheet">${icon('sheet', 20)} 구글 시트</button>
        <button class="opt" data-tab="file">${icon('file', 20)} CSV·엑셀</button>
        ${last ? `<button class="opt" data-tab="last">${icon('again', 20)} 지난번 문제</button>` : ''}
      </div>
      <div id="qbody" class="qbody"></div>
      <div id="qcheck"></div>
    </div>`;
  qp.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((b) =>
    b.addEventListener('click', () => {
      if (b.dataset.tab === 'last') {
        const l = loadLastSet();
        if (l) pending = { name: l.name, result: { questions: l.list, errors: [] } };
        renderCheck();
        return;
      }
      qTab = b.dataset.tab as typeof qTab;
      renderQBody();
    }),
  );
  renderQBody();
  renderCheck();
}

function renderQBody() {
  const body = $('#qbody');
  document.querySelectorAll<HTMLButtonElement>('.qbox [data-tab]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tab === qTab)));
  if (qTab === 'builtin') {
    body.innerHTML = `
      <div class="row">
        <select id="bset">${BUILTIN.map((s) => `<option value="${s.id}">${esc(`${s.grade} · ${s.subject} · ${s.unit}`)} (${s.rows.length}문제)</option>`).join('')}</select>
        <button class="stamp-btn sm" id="bload">불러오기</button>
      </div>`;
    $('#bload').addEventListener('click', () => {
      const s = BUILTIN.find((x) => x.id === $<HTMLSelectElement>('#bset').value)!;
      pending = { name: `${s.grade} ${s.subject} ${s.unit}`, result: rowsToQuestions(s.rows) };
      renderCheck();
    });
  } else if (qTab === 'sheet') {
    body.innerHTML = `
      <p class="mute" style="margin:0 0 8px;font-size:1rem">시트에서 <b>파일 → 공유 → 웹에 게시 → CSV</b>로 게시한 링크를 붙여 넣어요.</p>
      <div class="row"><input type="url" id="surl" placeholder="https://docs.google.com/spreadsheets/..." value="${esc(localStorage.getItem('bp-sheet') || '')}" />
      <button class="stamp-btn sm" id="sload">불러오기</button></div>`;
    $('#sload').addEventListener('click', async () => {
      const url = $<HTMLInputElement>('#surl').value.trim();
      localStorage.setItem('bp-sheet', url);
      const btn = $<HTMLButtonElement>('#sload');
      btn.disabled = true;
      btn.textContent = '읽는 중…';
      try {
        const r = await fetch(`/api/sheet?url=${encodeURIComponent(url)}`);
        if (!r.ok) throw new Error(((await r.json()) as { error?: string }).error || '시트를 읽지 못했어요');
        pending = { name: '구글 시트', result: rowsToQuestions(parseCsv(await r.text())) };
      } catch (e) {
        pending = { name: '구글 시트', result: { questions: [], errors: [(e as Error).message] } };
      }
      btn.disabled = false;
      btn.textContent = '불러오기';
      renderCheck();
    });
  } else {
    body.innerHTML = `
      <p class="mute" style="margin:0 0 8px;font-size:1rem">열 순서: 유형, 문제, 보기1~4, 정답, 해설, 난이도 · <a href="/sample.csv" download>양식 내려받기</a></p>
      <input type="file" id="qfile" accept=".csv,.xlsx,.xls,text/csv" />`;
    $('#qfile').addEventListener('change', async (ev) => {
      const f = (ev.target as HTMLInputElement).files?.[0];
      if (!f) return;
      try {
        let rows: string[][];
        if (/\.xlsx?$/i.test(f.name)) {
          const XLSX = await import('xlsx');
          const wb = XLSX.read(await f.arrayBuffer(), { type: 'array' });
          const ws = wb.Sheets[wb.SheetNames[0]];
          rows = (XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: false }) as unknown[][]).map((r) => r.map((c) => String(c ?? '')));
        } else {
          rows = parseCsv(await readText(f));
        }
        pending = { name: f.name.replace(/\.[^.]+$/, '').slice(0, 30), result: rowsToQuestions(rows) };
      } catch {
        pending = { name: f.name, result: { questions: [], errors: ['파일을 읽지 못했어요'] } };
      }
      renderCheck();
    });
  }
}

/** 한글 엑셀에서 저장한 CSV(EUC-KR)도 읽기 */
async function readText(f: File): Promise<string> {
  const buf = await f.arrayBuffer();
  const utf = new TextDecoder('utf-8', { fatal: false }).decode(buf);
  if (!utf.includes('�')) return utf;
  try {
    return new TextDecoder('euc-kr').decode(buf);
  } catch {
    return utf;
  }
}

function renderCheck() {
  const box = document.getElementById('qcheck');
  if (!box) return;
  if (!pending) {
    box.innerHTML = '';
    return;
  }
  const { questions, errors } = pending.result;
  const choice = questions.filter((q) => q.type === 'choice').length;
  const short = questions.length - choice;
  const hard = questions.filter((q) => q.hard).length;
  box.innerHTML = `
    <div class="qcheck">
      <b style="font-family:var(--f-mark);font-weight:400;font-size:1.2rem">${esc(pending.name)}</b>
      <div>문제 <b class="num">${questions.length}</b>개 · 객관식 ${choice} · 단답 ${short} · 어려움 ${hard}</div>
      ${questions.length < 15 && questions.length ? '<div>한 판에 15문제 이상을 권해요(30문제 이상이면 더 좋아요).</div>' : ''}
      ${errors.length ? `<ul>${errors.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>` : ''}
      ${
        questions.length
          ? `<div class="start-row" style="margin-top:10px"><button class="stamp-btn sm" id="quse">${icon('check', 20)}${errors.length ? '잘못된 줄은 빼고 ' : ''}이 문제로 정하기</button>
             <button class="stamp-btn line sm" id="qpeek">문제 보기</button></div><div id="qlist"></div>`
          : ''
      }
    </div>`;
  document.getElementById('quse')?.addEventListener('click', () => {
    conn?.send({ t: 'questions', name: pending!.name, list: questions });
    saveLastSet(pending!.name, questions);
    pending = null;
    renderCheck();
  });
  document.getElementById('qpeek')?.addEventListener('click', () => {
    $('#qlist').innerHTML = `<ol class="qlist">${questions
      .map((q) => `<li>${esc(q.text)} <span class="mute">→ ${esc(q.type === 'choice' ? q.choices[q.answer as number] : (q.answer as string[]).join(' / '))}</span></li>`)
      .join('')}</ol>`;
  });
}

function updateQStatus() {
  const s = document.getElementById('qstatus');
  if (!s || !room) return;
  const q = room.questionSet;
  s.className = q ? 'qready' : 'qready none';
  s.innerHTML = q ? `${esc(q.name)} · ${q.count}문제 준비됨` : '아직 정하지 않았어요';
}

/** 문제를 따로 정하지 않았을 때 쓸 문제: 불러와 둔 것 → 지난번 문제 → 고른(없으면 첫) 내장 문제 */
function fallbackSet(): { name: string; list: Question[] } {
  if (pending?.result.questions.length) return { name: pending.name, list: pending.result.questions };
  const last = loadLastSet();
  if (last?.list?.length) return last;
  const id = (document.getElementById('bset') as HTMLSelectElement | null)?.value;
  const b = BUILTIN.find((x) => x.id === id) || BUILTIN[0];
  return { name: `${b.grade} ${b.subject} ${b.unit}`, list: rowsToQuestions(b.rows).questions };
}

function saveLastSet(name: string, list: Question[]) {
  try {
    localStorage.setItem('bp-last-qset', JSON.stringify({ name, list }));
  } catch {
    /* 저장 공간 부족 */
  }
}
function loadLastSet(): { name: string; list: Question[] } | null {
  try {
    return JSON.parse(localStorage.getItem('bp-last-qset') || 'null');
  } catch {
    return null;
  }
}

// ───────────────────── 재료 모으기 ─────────────────────
function renderCollect() {
  app.innerHTML = `
    ${head('재료 모으기', '<div class="bigclock" id="bigTime"></div>')}
    <main class="tv-body">
      <h1 style="font-size:2.6rem">문제를 맞혀 우리 가게 창고를 채워요!</h1>
      <p class="mute" style="font-family:var(--f-mark);font-size:1.3rem">순위는 아직 없어요. 영업이 시작되면 모은 재료로만 구울 수 있어요.</p>
      <div class="stockboard" id="stockboard"></div>
    </main>`;
}

function updateCollect() {
  const r = room!;
  const box = document.getElementById('stockboard');
  if (!box) return;
  const ings = ingsFor(r.settings.level);
  box.style.setProperty('--n', String(Math.max(4, r.teams.length > 4 ? Math.ceil(r.teams.length / 2) : r.teams.length)));
  box.innerHTML = r.teams
    .map((t) => {
      const st = r.stock[t.team] || { batter: 0, redbean: 0, cream: 0, cheese: 0 };
      const lv = r.live[t.team];
      return `<div class="receipt-shadow"><div class="receipt stock-receipt">
        <div class="head">${t.team}모둠 ${esc(t.shop)}</div><hr class="dash">
        ${ings.map((k: Ing) => `<div class="rline"><span><img src="/art/${k}.png" alt="">${ING_NAME[k]}</span><b class="num">${st[k]}</b></div>`).join('')}
        <hr class="dash"><div class="rline correct"><span>정답</span><b class="num">${lv?.correct ?? 0}</b></div>
      </div></div>`;
    })
    .join('');
}

// ───────────────────── 영업 중: 영수증 경주 ─────────────────────
function renderBusiness() {
  lastSales = {};
  lastSold = {};
  app.innerHTML = `
    ${head('영업 중', '<div class="bigclock" id="bigTime"></div>')}
    <main class="tv-body">
      <p class="mute" id="lvNow" style="font-family:var(--f-mark);font-size:1.4rem;margin:0 0 14px"></p>
      <div class="race" id="race"></div>
    </main>`;
}

function sorted(r: RoomView) {
  return r.teams
    .map((t) => ({ t, l: r.live[t.team] || ({ sales: 0, sold: 0, burnt: 0, happy: 0, correct: 0, answered: 0 } as Live) }))
    .sort((a, b) => b.l.sales - a.l.sales || b.l.sold - a.l.sold);
}

function ranks(list: ReturnType<typeof sorted>) {
  const out = new Map<number, number>();
  let rank = 0;
  let prev = -1;
  list.forEach(({ t, l }, i) => {
    if (l.sales !== prev) rank = i + 1;
    prev = l.sales;
    out.set(t.team, rank);
  });
  return out;
}

/** 모둠 번호 순서로 세워 두고, 매출만큼 영수증이 길어집니다(자리가 바뀌지 않아 TV에서 따라 보기 쉬움). */
function raceHtml(r: RoomView) {
  const learn = r.settings.mode === 'learn' && !!r.questionSet;
  const list = sorted(r);
  const rk = ranks(list);
  const top = Math.max(1, list[0]?.l.sales ?? 0);
  const lanes = r.teams.filter((t) => t.shop);
  return lanes
    .map((t) => {
      const l = r.live[t.team] || ({ sales: 0, sold: 0, burnt: 0, correct: 0 } as Live);
      const pct = 22 + 58 * (l.sales / top);
      const first = rk.get(t.team) === 1 && l.sales > 0;
      const bump = lastSales[t.team] !== undefined && lastSales[t.team] !== l.sales;
      lastSales[t.team] = l.sales;
      const before = lastSold[t.team] ?? l.sold;
      lastSold[t.team] = l.sold;
      // 판 붕어빵마다 영수증 한 줄(최근 것이 아래, 넘치면 위가 잘림)
      // 영수증 칸 높이에 들어가는 줄 수만큼만 인쇄(최근 것)
      const stripPx = Math.max(236, (pct / 100) * window.innerHeight * 0.64);
      const fixed = 230 + (learn ? 34 : 0);
      const all = (l.recent || '').split('');
      const fit = Math.max(all.length ? Math.min(all.length, 2) : 0, Math.floor((stripPx - fixed) / 31));
      const recent = fit ? all.slice(-fit) : [];
      const minH = fixed + recent.length * 31;
      const fresh = Math.max(0, Math.min(recent.length, l.sold - before));
      const lines = recent
        .map((c, k) => {
          const f = c === 'r' ? 'redbean' : c === 'c' ? 'cream' : 'cheese';
          return `<div class="pline ${k >= recent.length - fresh ? 'print' : ''}"><span>${FLAVOR_NAME[f]} 붕어빵</span><span>${PRICE[f].toLocaleString('ko-KR')}</span></div>`;
        })
        .join('');
      return `<div class="lane ${first ? 'first' : ''}">
        <div class="lane-head">${itemFlash(r, t.team)}<div class="rank num">${rk.get(t.team)}</div><div>${esc(t.shop)}</div></div>
        <div class="receipt-shadow" style="height:${pct}%;min-height:${minH}px;display:flex"><div class="receipt lane-strip" style="flex:1">
          <div class="rhead">${t.team}모둠 · ${esc(t.shop)}</div>
          <div class="plines ${recent.length > 5 ? 'many' : ''} ${recent.length ? '' : 'none'}">${lines}</div>
          <div class="rline"><span>판 개수</span><b class="num">${l.sold}</b></div>
          <div class="rline"><span>탄 개수</span><b class="num">${l.burnt}</b></div>
          ${learn ? `<div class="rline"><span>정답</span><b class="num">${l.correct}</b></div>` : ''}
          <div class="total ${bump ? 'bump' : ''}">${won(l.sales)}</div>
        </div></div>
      </div>`;
    })
    .join('');
}

/** 왕관 손님 문제를 맞혀 아이템을 받은 모둠: 6초 동안 아이템 그림(다시 그려도 이어서 사라지게) */
function itemFlash(r: RoomView, team: number) {
  const f = r.itemFlash?.[team];
  const now = conn?.now() ?? Date.now();
  if (!f || now - f.at > 6000) return '';
  return `<div class="item-flash" style="animation-delay:-${Math.max(0, now - f.at)}ms"><img src="/art/item-${f.kind}.png" alt=""><span>${ITEM_NAME[f.kind]}</span></div>`;
}

function updateBusiness() {
  const r = room!;
  const race = document.getElementById('race');
  if (race) {
    race.style.setProperty('--n', String(Math.max(1, r.teams.filter((t) => t.shop).length)));
    race.innerHTML = raceHtml(r);
  }
  const lv = document.getElementById('lvNow');
  if (lv && conn) {
    const e = (conn.now() - r.businessStart) / 1000;
    const cur = r.settings.level === 'auto' ? Math.min(3, 1 + Math.floor(Math.max(0, e) / 60)) : r.settings.level;
    lv.textContent = r.phase === 'countdown' ? '곧 영업을 시작해요! 굽기 담당은 탭 앞에 서요.' : `지금 ${cur}단계${r.settings.level === 'auto' ? ' · 1분마다 어려워져요' : ''}`;
  }
}

// ───────────────────── 마감 ─────────────────────
let endPage = 0;
let reviewIdx = 0;
let report: ReportRow[] | null = null;
let reportRound = -1;

function renderEnded() {
  const r = room!;
  const learn = r.settings.mode === 'learn' && !!r.questionSet;
  if (learn && reportRound !== r.round) {
    reportRound = r.round;
    report = null;
    endPage = 0;
    reviewIdx = 0;
    conn?.send({ t: 'report' });
  }
  if (!learn) endPage = 0;
  const pages = learn ? ['최종 순위', '우리 반 정답률', '다시 보기'] : ['최종 순위'];
  const nav = learn
    ? `<nav class="end-nav" aria-label="마감 화면">${pages
        .map((p, k) => `<button class="opt" data-page="${k}" aria-pressed="${k === endPage}">${k + 1}. ${p}</button>`)
        .join('')}</nav>`
    : '';
  const body = endPage === 0 ? endRanking(r, learn) : endPage === 1 ? endRates(r) : endReview();
  app.innerHTML = `
    ${head(`마감 · ${r.round}번째 판`, nav)}
    <main class="tv-body">
      ${body}
      <div class="start-row">
        ${
          learn && endPage < 2
            ? `<button class="stamp-btn big" id="nextPage">${icon('skip', 30)}다음: ${pages[endPage + 1]}</button>`
            : `<button class="stamp-btn big" id="again">${icon('again', 32)}한 판 더</button>`
        }
        ${learn && endPage === 2 ? '' : learn ? `<button class="stamp-btn line sm" id="again2">${icon('again', 22)}한 판 더</button>` : ''}
        <button class="stamp-btn line sm" id="toLobby">${icon('gear', 22)}설정 바꾸기</button>
        ${learn ? `<button class="stamp-btn line sm" id="csv">${icon('file', 22)}결과 CSV 내려받기</button>` : ''}
        <a class="stamp-btn line sm" href="/">${icon('home', 22)}처음으로</a>
      </div>
    </main>`;
  const race = document.getElementById('race');
  if (race) {
    const n = sorted(r).filter((x) => x.t.shop).length;
    race.style.setProperty('--n', String(Math.max(1, n)));
    race.innerHTML = raceHtml(r);
  }
  app.querySelectorAll<HTMLButtonElement>('[data-page]').forEach((b) =>
    b.addEventListener('click', () => {
      endPage = Number(b.dataset.page);
      renderEnded();
    }),
  );
  document.getElementById('nextPage')?.addEventListener('click', () => {
    endPage++;
    renderEnded();
  });
  for (const id of ['again', 'again2']) document.getElementById(id)?.addEventListener('click', () => conn?.send({ t: 'again' }));
  $('#toLobby').addEventListener('click', () => conn?.send({ t: 'lobby' }));
  document.getElementById('csv')?.addEventListener('click', downloadCsv);
  app.querySelectorAll<HTMLButtonElement>('[data-review]').forEach((b) =>
    b.addEventListener('click', () => {
      reviewIdx = Number(b.dataset.review);
      renderEnded();
    }),
  );
}

function endRanking(r: RoomView, learn: boolean) {
  const list = sorted(r).filter((x) => x.t.shop);
  const best = (f: (x: (typeof list)[0]) => number, low = false) => {
    if (!list.length) return [];
    const vals = list.map(f);
    const target = low ? Math.min(...vals) : Math.max(...vals);
    if (!low && target <= 0) return [];
    return list.filter((x) => f(x) === target);
  };
  const names = (xs: typeof list) => (xs.length ? xs.map((x) => esc(x.t.shop)).join(', ') : '아직 없음');
  const salesKing = best((x) => x.l.sales);
  const second = learn ? best((x) => x.l.correct) : best((x) => x.l.sold);
  const master = best((x) => x.l.burnt, true);
  const award = (mark: string, title: string, who: string) =>
    `<div class="receipt-shadow"><div class="receipt award"><div class="stamp-mark slam">${mark}</div><div><small>${title}</small><b>${who}</b></div></div></div>`;
  lastSales = {};
  return `<div class="awards">
      ${award('매출<br>왕', '매출이 가장 많은 가게', names(salesKing))}
      ${award(learn ? '공부<br>왕' : '판매<br>왕', learn ? '정답을 가장 많이 맞힌 가게' : '가장 많이 판 가게', names(second))}
      ${award('장인<br>상', '탄 붕어빵이 가장 적은 가게', names(master))}
    </div>
    <div class="race race-short" id="race"></div>`;
}

const pct = (ok: number, n: number) => (n ? Math.round((ok / n) * 100) : 0);

/** 2장: 모둠별 정답률 막대와 반 전체 정답률 */
function endRates(r: RoomView) {
  if (!report) return `<div class="note wait-card"><h2>기록을 모으는 중…</h2></div>`;
  const byTeam = new Map<number, { n: number; ok: number }>();
  for (const row of report) {
    const t = byTeam.get(row.team) || { n: 0, ok: 0 };
    t.n += row.n;
    t.ok += row.ok;
    byTeam.set(row.team, t);
  }
  const all = [...byTeam.values()].reduce((a, b) => ({ n: a.n + b.n, ok: a.ok + b.ok }), { n: 0, ok: 0 });
  const teams = r.teams.filter((t) => t.shop || byTeam.has(t.team));
  return `<div class="rates">
    <div class="receipt-shadow"><div class="receipt rate-board">
      <h2>모둠별 정답률</h2>
      ${teams
        .map((t) => {
          const v = byTeam.get(t.team) || { n: 0, ok: 0 };
          const p = pct(v.ok, v.n);
          return `<div class="rate-row"><span class="nm">${t.team}모둠 ${esc(t.shop)}</span>
            <span class="track"><span class="fill" style="width:${p}%"></span></span>
            <b class="num">${p}%</b><small class="num">${v.ok}/${v.n}</small></div>`;
        })
        .join('')}
    </div></div>
    <div class="class-rate">
      <div class="stamp-mark slam"><small>우리 반</small><span class="num">${pct(all.ok, all.n)}%</span></div>
      <p>모두 <b class="num">${all.n}</b>번 풀어서 <b class="num">${all.ok}</b>번 맞혔어요</p>
    </div>
  </div>`;
}

interface QAgg {
  qid: string;
  text: string;
  answer: string;
  explain: string;
  n: number;
  ok: number;
  wrong: Record<string, number>;
}
function aggregate(): QAgg[] {
  const m = new Map<string, QAgg>();
  for (const row of report || []) {
    const a = m.get(row.qid) || { qid: row.qid, text: row.text, answer: row.answer, explain: row.explain, n: 0, ok: 0, wrong: {} };
    a.n += row.n;
    a.ok += row.ok;
    for (const [w, c] of Object.entries(row.wrong)) a.wrong[w] = (a.wrong[w] || 0) + c;
    m.set(row.qid, a);
  }
  return [...m.values()].sort((a, b) => a.ok / a.n - b.ok / b.n || b.n - a.n);
}
function topWrong(w: Record<string, number>) {
  return Object.entries(w).sort((a, b) => b[1] - a[1])[0];
}

/** 3장: 정답률이 낮은 문제 3개를 크게 */
function endReview() {
  if (!report) return `<div class="note wait-card"><h2>기록을 모으는 중…</h2></div>`;
  const worst = aggregate()
    .filter((a) => a.ok < a.n)
    .slice(0, 3);
  if (!worst.length) return `<div class="note wait-card"><h2>틀린 문제가 하나도 없어요!</h2><p>모두 잘했어요.</p></div>`;
  const k = Math.min(reviewIdx, worst.length - 1);
  const a = worst[k];
  const w = topWrong(a.wrong);
  return `<div class="review">
    <div class="review-tabs">${worst
      .map((x, i) => `<button class="opt" data-review="${i}" aria-pressed="${i === k}">다시 보기 ${i + 1} · 정답률 ${pct(x.ok, x.n)}%</button>`)
      .join('')}</div>
    <div class="qsheet review-sheet">
      <span class="qno">${k + 1}</span>
      <p class="qtext">${esc(a.text)}</p>
      <div class="review-grid">
        <div><small>정답</small><b class="ans">${esc(a.answer)}</b></div>
        <div><small>가장 많이 고른 오답</small><b>${w ? `${esc(w[0])} <span class="num">(${w[1]}번)</span>` : '-'}</b></div>
        <div><small>정답률</small><b class="num">${pct(a.ok, a.n)}% (${a.ok}/${a.n})</b></div>
      </div>
      ${a.explain ? `<p class="review-explain">${esc(a.explain)}</p>` : ''}
    </div>
  </div>`;
}

/** 결과 내려받기: 문제별 · 모둠별 푼 횟수, 정답률, 많이 고른 오답(학생 이름 없음) */
function downloadCsv() {
  if (!report || !room) {
    conn?.send({ t: 'report' });
    return;
  }
  const cell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [['문제', '정답', '모둠', '푼 횟수', '맞힌 횟수', '정답률(%)', '많이 고른 오답', '그 오답 횟수'].map(cell).join(',')];
  for (const a of aggregate()) {
    const w = topWrong(a.wrong);
    lines.push([a.text, a.answer, '전체', a.n, a.ok, pct(a.ok, a.n), w?.[0] ?? '', w?.[1] ?? ''].map(cell).join(','));
    for (const row of report.filter((x) => x.qid === a.qid).sort((x, y) => x.team - y.team)) {
      const tw = topWrong(row.wrong);
      lines.push([a.text, a.answer, `${row.team}모둠`, row.n, row.ok, pct(row.ok, row.n), tw?.[0] ?? '', tw?.[1] ?? ''].map(cell).join(','));
    }
  }
  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `붕어빵타이쿤_결과_방${room.code}_${room.round}번째판.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

void h;
void boot();
