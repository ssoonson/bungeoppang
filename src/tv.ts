import './style.css';
import QRCode from 'qrcode';
import { Conn, esc, h, mmss, won, $ } from './net';
import { sfx, unlockAudio } from './sound';
import { BUILTIN } from './shared/builtin';
import { parseCsv, rowsToQuestions, type ParseResult } from './shared/questions';
import { ING_NAME, ingsFor, type Ing, type Live, type Question, type RoomView, type Settings } from './shared/types';

const app = $('#app');
let conn: Conn | null = null;
let room: RoomView | null = null;
let shownPhase = '';
let lastSales: Record<number, number> = {};
let pending: { name: string; result: ParseResult } | null = null;
let qTab: 'sheet' | 'file' | 'builtin' = 'builtin';
let lastTickSec = -1;

const params = new URLSearchParams(location.search);

async function boot() {
  let code = params.get('room');
  if (!code || !/^\d{4}$/.test(code)) {
    app.innerHTML = `<div class="card narrow"><h2>방을 여는 중…</h2></div>`;
    try {
      const r = await fetch('/api/rooms', { method: 'POST' });
      const j = (await r.json()) as { code?: string; error?: string };
      if (!j.code) throw new Error(j.error || '방을 열지 못했어요');
      code = j.code as string;
      history.replaceState(null, '', `?room=${code}`);
    } catch (e) {
      app.innerHTML = `<div class="card narrow"><h2>방을 열지 못했어요</h2><p class="err">${esc((e as Error).message)}</p><button class="btn" onclick="location.reload()">다시 시도</button></div>`;
      return;
    }
  }
  conn = new Conn(
    code!,
    () => ({ t: 'hello', role: 'tv' }),
    (m) => {
      if (m.t === 'state') onState(m.room);
      if (m.t === 'reject') {
        app.innerHTML = `<div class="card narrow"><h2>${esc(m.reason)}</h2><a class="btn primary" href="/tv.html">새 방 열기</a></div>`;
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
    else if (r.phase === 'ended') renderEnded();
    if (r.phase === 'ended') sfx.end();
    if (r.phase === 'business') sfx.go();
  }
  if (r.phase === 'lobby') updateLobby();
  else if (r.phase === 'collect') updateCollect();
  else if (r.phase === 'countdown' || r.phase === 'business') updateBusiness();
  else if (r.phase === 'ended') renderEnded();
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

// ───────────────────── 대기실 ─────────────────────
function renderLobby() {
  const r = room!;
  app.innerHTML = `
    <div class="tv-top">
      <div class="tv-title">🐟 붕어빵 타이쿤 <span class="muted" style="font-size:1rem">교실 TV</span></div>
      <div class="code-tiles">${r.code.split('').map((c) => `<span>${c}</span>`).join('')}</div>
    </div>
    <div class="lobby">
      <div>
        <div class="card join-box">
          <canvas id="qr"></canvas>
          <div>
            <h2>참가 방법</h2>
            <ol class="steps">
              <li>QR을 찍거나 <b>${esc(location.host)}</b>에서 방 번호 <b>${r.code}</b> 넣기</li>
              <li>모둠 태블릿은 <b>굽기 탭</b>, 내 기기는 <b>재료 담당</b></li>
              <li>모둠 번호 고르고 가게 이름(별명) 적기</li>
            </ol>
          </div>
        </div>
        <div class="card" style="margin-top:16px">
          <h2>설정</h2>
          <div class="settings" id="settings"></div>
        </div>
        <div id="qpanel" style="margin-top:16px"></div>
      </div>
      <div>
        <div class="card">
          <h2>참가 모둠</h2>
          <div class="teams" id="teams"></div>
        </div>
        <div class="tv-actions">
          <button class="btn primary wide" id="start" style="font-size:1.8rem">영업 시작!</button>
        </div>
        <div class="tv-actions">
          <button class="btn" id="fs">전체화면 · 소리 켬</button>
          <a class="btn" href="/">처음으로</a>
          <span class="muted" id="startNote"></span>
        </div>
      </div>
    </div>`;
  void QRCode.toCanvas($<HTMLCanvasElement>('#qr'), joinUrl(), { width: 220, margin: 1 });
  $('#start').addEventListener('click', () => {
    unlockAudio();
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
  const teams = $('#teams');
  if (!teams) return;
  teams.innerHTML = Array.from({ length: 8 }, (_, i) => i + 1)
    .map((n) => {
      const t = r.teams.find((x) => x.team === n);
      if (!t) return `<div class="team-slot"><div class="num">${n}모둠</div><div class="muted">비어 있음</div></div>`;
      const tab =
        t.tab === 'on' ? '<span class="dot on"></span>굽기 탭 연결' : t.tab === 'off' ? '<span class="dot off"></span>굽기 탭 끊김' : '<span class="dot"></span>굽기 탭 없음';
      const on = t.members.filter((m) => m.on).length;
      return `<div class="team-slot ${t.tab === 'on' ? 'on' : ''}"><div class="num">${n}모둠</div><div class="shop">${esc(t.shop || '(가게 이름 없음)')}</div><div>${tab}</div>${
        r.settings.mode === 'learn' ? `<div class="muted">재료 담당 ${on}명${t.members.length ? ': ' + t.members.map((m) => esc(m.nick)).join(', ') : ''}</div>` : ''
      }</div>`;
    })
    .join('');
  renderSettings();
  const note = $('#startNote');
  if (note) {
    note.textContent =
      r.settings.mode === 'learn' && !r.questionSet
        ? '문제를 정하지 않으면 재료 모으기 없이 기본 게임으로 시작해요'
        : r.teams.some((t) => t.tab === 'on')
          ? ''
          : '굽기 탭이 아직 없어요';
  }
  updateQStatus();
}

const OPTS: { key: keyof Settings; label: string; opts: [Settings[keyof Settings], string][]; learnOnly?: boolean }[] = [
  { key: 'mode', label: '게임 방식', opts: [['learn', '학습용(문제 풀어 재료 모으기)'], ['basic', '기본(재료 무한)']] },
  { key: 'collectMin', label: '재료 모으기', opts: [[1, '1분'], [2, '2분'], [3, '3분']], learnOnly: true },
  { key: 'minutes', label: '영업 시간', opts: [[2, '2분'], [3, '3분'], [5, '5분']] },
  { key: 'level', label: '난이도', opts: [[1, '1단계'], [2, '2단계'], [3, '3단계'], ['auto', '점점 어렵게']] },
  { key: 'swap', label: '교대 알림', opts: [[0, '끄기'], [60, '1분마다'], [30, '30초마다']] },
];

function renderSettings() {
  const r = room!;
  const box = $('#settings');
  if (!box) return;
  box.innerHTML = OPTS.filter((o) => !o.learnOnly || r.settings.mode === 'learn')
    .map(
      (o) => `<div class="set-row"><b>${o.label}</b><div class="seg">${o.opts
        .map(([v, l]) => `<button data-k="${o.key}" data-v="${v}" class="${r.settings[o.key] === v ? 'on' : ''}">${l}</button>`)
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
  const qp = $('#qpanel');
  if (qp) qp.hidden = r.settings.mode !== 'learn';
}

// ── 문제 불러오기 ──
function renderQPanel() {
  const qp = $('#qpanel');
  const last = loadLastSet();
  qp.innerHTML = `
    <div class="qset">
      <h2>📚 문제 불러오기 <span id="qstatus" class="muted" style="font-size:1rem"></span></h2>
      <div class="tabs seg">
        <button data-tab="builtin">내장 문제</button>
        <button data-tab="sheet">구글 시트</button>
        <button data-tab="file">CSV·엑셀 파일</button>
        ${last ? `<button data-tab="last">지난번 문제 (${esc(last.name)})</button>` : ''}
      </div>
      <div id="qbody"></div>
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
  document.querySelectorAll<HTMLButtonElement>('.qset [data-tab]').forEach((b) => b.classList.toggle('on', b.dataset.tab === qTab));
  if (qTab === 'builtin') {
    body.innerHTML = `
      <div class="choice-row">
        <select id="bset">${BUILTIN.map((s) => `<option value="${s.id}">${esc(`${s.grade} · ${s.subject} · ${s.unit}`)} (${s.rows.length}문제)</option>`).join('')}</select>
        <button class="btn" id="bload">불러오기</button>
      </div>`;
    $('#bload').addEventListener('click', () => {
      const s = BUILTIN.find((x) => x.id === $<HTMLSelectElement>('#bset').value)!;
      pending = { name: `${s.grade} ${s.subject} ${s.unit}`, result: rowsToQuestions(s.rows) };
      renderCheck();
    });
  } else if (qTab === 'sheet') {
    body.innerHTML = `
      <p class="muted" style="margin:0 0 6px">시트에서 <b>파일 → 공유 → 웹에 게시 → CSV</b>로 게시한 링크를 붙여 넣어요.</p>
      <div class="choice-row"><input type="url" id="surl" placeholder="https://docs.google.com/spreadsheets/..." value="${esc(localStorage.getItem('bp-sheet') || '')}" />
      <button class="btn" id="sload">불러오기</button></div>`;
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
      <p class="muted" style="margin:0 0 6px">열 순서: 유형, 문제, 보기1~4, 정답, 해설, 난이도 · <a href="/sample.csv" download>양식 내려받기</a></p>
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
  const box = $('#qcheck');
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
      <b>${esc(pending.name)}</b> · 문제 ${questions.length}개 (객관식 ${choice} · 단답 ${short} · 어려움 ${hard})
      ${questions.length < 15 && questions.length ? '<div class="err">한 판에 15문제 이상을 권해요(30문제 이상이면 더 좋아요)</div>' : ''}
      ${errors.length ? `<ul>${errors.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>` : ''}
      ${
        questions.length
          ? `<div class="tv-actions" style="margin-top:8px"><button class="btn primary" id="quse">${errors.length ? '잘못된 줄은 빼고 ' : ''}이 문제로 정하기</button>
             <button class="btn" id="qpeek">문제 보기</button></div><div id="qlist"></div>`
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
    $('#qlist').innerHTML = `<ol style="max-height:240px;overflow:auto">${questions
      .map((q) => `<li>${esc(q.text)} <span class="muted">→ ${esc(q.type === 'choice' ? q.choices[q.answer as number] : (q.answer as string[]).join(' / '))}</span></li>`)
      .join('')}</ol>`;
  });
}

function updateQStatus() {
  const s = document.getElementById('qstatus');
  if (!s || !room) return;
  const q = room.questionSet;
  s.innerHTML = q ? `✅ <b>${esc(q.name)}</b> ${q.count}문제 준비됨` : '아직 정하지 않았어요';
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
    <div class="tv-top">
      <div class="tv-title">📚 재료 모으기 <span class="muted" style="font-size:1.1rem">문제를 맞혀 우리 모둠 창고를 채워요</span></div>
      <div class="big-time" id="bigTime"></div>
    </div>
    <div class="stockbars" id="stockbars" style="margin-top:20px"></div>
    <p class="muted" style="text-align:center;font-size:1.2rem">순위는 아직 매기지 않아요. 영업이 시작되면 모은 재료로만 구울 수 있어요!</p>`;
}

function updateCollect() {
  const r = room!;
  const box = document.getElementById('stockbars');
  if (!box) return;
  const ings = ingsFor(r.settings.level);
  box.innerHTML = r.teams
    .map((t) => {
      const st = r.stock[t.team] || { batter: 0, redbean: 0, cream: 0, cheese: 0 };
      const lv = r.live[t.team];
      return `<div class="stockbar"><div>${t.team}모둠 ${esc(t.shop)}</div><div class="bars">${ings
        .map((k: Ing) => `<span><img src="/art/${k}.png" alt="${ING_NAME[k]}">${st[k]}</span>`)
        .join('')}</div><div>정답 ${lv?.correct ?? 0}개</div></div>`;
    })
    .join('');
}

// ───────────────────── 영업 중 ─────────────────────
function renderBusiness() {
  lastSales = {};
  app.innerHTML = `
    <div class="tv-top">
      <div class="tv-title">🔥 영업 중 <span class="muted" id="lvNow" style="font-size:1.1rem"></span></div>
      <div class="big-time" id="bigTime"></div>
    </div>
    <table class="rank" id="rank"></table>`;
}

function sorted(r: RoomView) {
  return r.teams
    .map((t) => ({ t, l: r.live[t.team] || ({ sales: 0, sold: 0, burnt: 0, happy: 0, correct: 0, answered: 0 } as Live) }))
    .sort((a, b) => b.l.sales - a.l.sales || b.l.sold - a.l.sold);
}

function rankRows(r: RoomView) {
  const learn = r.settings.mode === 'learn' && !!r.questionSet;
  const list = sorted(r);
  const top = list[0]?.l.sales ?? 0;
  let rank = 0;
  let prevSales = -1;
  return `<tr><th>순위</th><th>가게</th><th class="num">매출</th><th class="num">판 개수</th><th class="num">탄 개수</th>${learn ? '<th class="num">정답</th>' : ''}</tr>${list
    .map(({ t, l }, i) => {
      if (l.sales !== prevSales) rank = i + 1;
      prevSales = l.sales;
      const bump = lastSales[t.team] !== undefined && lastSales[t.team] !== l.sales;
      lastSales[t.team] = l.sales;
      return `<tr class="${l.sales === top && top > 0 ? 'first' : ''}"><td>${rank}</td><td>${t.team}모둠 ${esc(t.shop)}${t.tab === 'off' ? ' <span class="dot off"></span>' : ''}</td>
        <td class="num"><span class="${bump ? 'bump' : ''}">${won(l.sales)}</span></td><td class="num">${l.sold}</td><td class="num">${l.burnt}</td>${
          learn ? `<td class="num">${l.correct}</td>` : ''
        }</tr>`;
    })
    .join('')}`;
}

function updateBusiness() {
  const r = room!;
  const tb = document.getElementById('rank');
  if (tb) tb.innerHTML = rankRows(r);
  const lv = document.getElementById('lvNow');
  if (lv && conn) {
    const e = (conn.now() - r.businessStart) / 1000;
    const cur = r.settings.level === 'auto' ? Math.min(3, 1 + Math.floor(Math.max(0, e) / 60)) : r.settings.level;
    lv.textContent = `${cur}단계${r.settings.level === 'auto' ? ' (점점 어렵게)' : ''}`;
  }
}

// ───────────────────── 마감 ─────────────────────
function renderEnded() {
  const r = room!;
  const learn = r.settings.mode === 'learn' && !!r.questionSet;
  const list = sorted(r).filter((x) => x.t.shop);
  const best = (f: (x: (typeof list)[0]) => number, low = false) => {
    if (!list.length) return [];
    const vals = list.map(f);
    const target = low ? Math.min(...vals) : Math.max(...vals);
    if (!low && target <= 0) return [];
    return list.filter((x) => f(x) === target);
  };
  const names = (xs: typeof list) => (xs.length ? xs.map((x) => esc(x.t.shop)).join(', ') : '-');
  const salesKing = best((x) => x.l.sales);
  const second = learn ? best((x) => x.l.correct) : best((x) => x.l.sold);
  const master = best((x) => x.l.burnt, true);
  lastSales = {};
  app.innerHTML = `
    <div class="tv-top"><div class="tv-title">🏁 마감! 최종 순위 <span class="muted" style="font-size:1rem">${r.round}번째 판</span></div></div>
    <div class="awards">
      <div class="award"><div class="ic">👑</div>매출왕<b>${names(salesKing)}</b></div>
      <div class="award"><div class="ic">${learn ? '📚' : '🐟'}</div>${learn ? '공부왕(정답 수)' : '판매왕(판 개수)'}<b>${names(second)}</b></div>
      <div class="award"><div class="ic">🔥</div>장인상(탄 붕어빵 가장 적음)<b>${names(master)}</b></div>
    </div>
    <table class="rank">${rankRows(r)}</table>
    <div class="tv-actions">
      <button class="btn primary" id="again" style="font-size:1.5rem">한 판 더</button>
      <button class="btn" id="toLobby">설정 바꾸기</button>
      <a class="btn" href="/">처음으로</a>
    </div>`;
  $('#again').addEventListener('click', () => conn?.send({ t: 'again' }));
  $('#toLobby').addEventListener('click', () => conn?.send({ t: 'lobby' }));
}

void h;
void boot();
