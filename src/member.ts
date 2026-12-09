import './style.css';
import { Conn, deviceId, esc, keepAwake, mmss, $ } from './net';
import { sfx, unlockAudio } from './sound';
import { BUNDLE, ING_NAME, ingsFor, type Ing, type QuestionOut, type RoomView, type ServerMsg } from './shared/types';

const app = $('#app');
const params = new URLSearchParams(location.search);
let conn: Conn | null = null;
let room: RoomView | null = null;
let team = 0;
let nick = '';
let ing: Ing | null = (localStorage.getItem('bp-ing') as Ing) || null;
let q: QuestionOut | null = null;
let view: 'join' | 'wait' | 'q' | 'ok' | 'no' | 'lock' | 'end' | 'basic' = 'join';
let lockUntil = 0;
let shownAt = 0;
let swapShown = 0;
let lastRound = 0;
let lastResult: Extract<ServerMsg, { t: 'result' }> | null = null;
let me: Extract<ServerMsg, { t: 'me' }> | null = null;

function joinForm(err = '') {
  view = 'join';
  const code = params.get('room') || localStorage.getItem('bp-room') || '';
  const savedTeam = Number(localStorage.getItem('bp-mteam') || 0);
  app.innerHTML = `
    <div class="card narrow">
      <h1>📚 재료 담당 참가</h1>
      <p class="muted">문제를 맞혀 우리 모둠 창고에 재료를 보내요.</p>
      ${err ? `<p class="err">${esc(err)}</p>` : ''}
      <label>방 번호</label>
      <input id="code" inputmode="numeric" maxlength="4" class="big-input" value="${esc(code)}" placeholder="1234" />
      <label>모둠 번호</label>
      <div class="team-grid">${[1, 2, 3, 4, 5, 6, 7, 8]
        .map((n) => `<button class="team-btn ${n === savedTeam ? 'on' : ''}" data-n="${n}">${n}</button>`)
        .join('')}</div>
      <label>별명 (1~6자, 실명 대신)</label>
      <input id="nick" maxlength="6" class="big-input" value="${esc(localStorage.getItem('bp-nick') || '')}" placeholder="예: 팥돌이" />
      <button id="go" class="btn primary wide">참가하기</button>
      <a class="link" href="/">처음으로</a>
    </div>`;
  let pick = savedTeam;
  app.querySelectorAll<HTMLButtonElement>('.team-btn').forEach((b) =>
    b.addEventListener('click', () => {
      pick = Number(b.dataset.n);
      app.querySelectorAll('.team-btn').forEach((x) => x.classList.toggle('on', x === b));
    }),
  );
  $('#go').addEventListener('click', () => {
    const c = $<HTMLInputElement>('#code').value.trim();
    const n = $<HTMLInputElement>('#nick').value.trim();
    if (!/^\d{4}$/.test(c)) return joinForm('방 번호 4자리를 넣어 주세요');
    if (!pick) return joinForm('모둠 번호를 골라 주세요');
    if (!n) return joinForm('별명을 적어 주세요');
    localStorage.setItem('bp-room', c);
    localStorage.setItem('bp-mteam', String(pick));
    localStorage.setItem('bp-nick', n);
    unlockAudio();
    void keepAwake();
    team = pick;
    nick = n;
    connect(c);
  });
}

function connect(code: string) {
  app.innerHTML = `<div class="card narrow"><h2>연결하는 중…</h2></div>`;
  conn?.close();
  conn = new Conn(
    code,
    () => ({ t: 'hello', role: 'member', team, nick, device: deviceId() }),
    onMsg,
    () => renderTop(),
  );
}

function onMsg(m: ServerMsg) {
  switch (m.t) {
    case 'reject':
      conn?.close();
      conn = null;
      return joinForm(m.reason);
    case 'welcome':
      return;
    case 'state': {
      const prev = room;
      room = m.room;
      if (room.round !== lastRound) {
        lastRound = room.round;
        swapShown = 0;
      }
      if (view === 'join') view = 'wait';
      if (prev?.phase !== room.phase && (view === 'wait' || view === 'basic' || view === 'end') && room.phase !== 'ended') render();
      else renderTop();
      return;
    }
    case 'q':
      q = m.q;
      view = 'q';
      shownAt = Date.now();
      return render();
    case 'noq':
      q = null;
      view = m.reason === 'ended' ? 'end' : m.reason === 'basic' ? 'basic' : 'wait';
      if (m.reason === 'empty') view = 'wait';
      return render();
    case 'result':
      lastResult = m;
      if (m.ok) {
        view = 'ok';
        sfx.correct();
        render();
        setTimeout(() => {
          if (view === 'ok') conn?.send({ t: 'next' });
        }, 800 + (m.bonus ? 500 : 0));
      } else {
        view = 'no';
        sfx.wrong();
        render();
      }
      return;
    case 'lock':
      lockUntil = m.until;
      return;
    case 'me':
      me = m;
      if (view === 'end') render();
      return;
  }
}

function allowed(): Ing[] {
  return room ? ingsFor(room.settings.level) : ['batter', 'redbean'];
}

function renderTop() {
  const top = document.getElementById('mtop');
  if (!top || !room) return;
  const st = room.stock[team] || { batter: 0, redbean: 0, cream: 0, cheese: 0 };
  const now = conn?.now() ?? Date.now();
  let phaseText = '';
  if (room.phase === 'collect') phaseText = `재료 모으기 ${mmss(room.phaseEnd - now)}`;
  else if (room.phase === 'countdown') phaseText = '곧 영업 시작!';
  else if (room.phase === 'business') phaseText = `영업 중 ${mmss(room.phaseEnd - now)} · 계속 풀어서 재료를 보내요`;
  else if (room.phase === 'ended') phaseText = '마감';
  else phaseText = '대기 중';
  const t = room.teams.find((x) => x.team === team);
  top.innerHTML = `
    <div class="m-top"><span>${team}모둠 ${esc(t?.shop || '')} · ${esc(nick)}</span><span class="muted">${phaseText}${
      conn?.status !== 'open' ? ' · <span class="err">다시 잇는 중…</span>' : ''
    }</span></div>
    <div class="ing-row">${(['batter', 'redbean', 'cream', 'cheese'] as Ing[])
      .map((k) => {
        const ok = allowed().includes(k);
        return `<button class="ing-btn ${ing === k ? 'on' : ''}" data-ing="${k}" ${ok ? '' : 'disabled'}>
          <img src="/art/${k}.png" alt=""><span>${ING_NAME[k]} +${BUNDLE[k]}</span><span class="cnt">창고 ${st[k]}</span></button>`;
      })
      .join('')}</div>`;
  top.querySelectorAll<HTMLButtonElement>('.ing-btn').forEach((b) =>
    b.addEventListener('click', () => {
      ing = b.dataset.ing as Ing;
      localStorage.setItem('bp-ing', ing);
      if (view === 'q') render();
      else renderTop();
    }),
  );
  // 교대 알림
  if (room.phase === 'business' && room.settings.swap) {
    const k = Math.floor((now - room.businessStart) / (room.settings.swap * 1000));
    if (k > swapShown) {
      swapShown = k;
      const el = document.createElement('div');
      el.className = 'swap-alert';
      el.textContent = '굽기 담당 바꾸기! 지금 문제는 그대로 남아 있어요';
      document.body.appendChild(el);
      sfx.swap();
      setTimeout(() => el.remove(), 3500);
    }
  }
}
setInterval(() => {
  if (view !== 'join') renderTop();
}, 1000);

function render() {
  if (view === 'join') return;
  if (ing && !allowed().includes(ing)) ing = null;
  let body = '';
  if (view === 'wait') {
    body = `<div class="q-card"><h2>⏳ 기다려요</h2><p>선생님이 시작하면 재료 모으기가 시작돼요.<br>위에서 우리 모둠 창고를 볼 수 있어요.</p></div>`;
  } else if (view === 'basic') {
    body = `<div class="q-card"><h2>🐟 이번 판은 기본 게임이에요</h2><p>재료가 무한해서 문제를 풀지 않아요. 굽기 차례를 기다려요!</p></div>`;
  } else if (view === 'q' && q) {
    if (!ing) {
      body = `<div class="q-card"><h2>👆 받을 재료를 먼저 골라요</h2><p>맞히면 고른 재료가 우리 모둠 창고로 가요.</p></div>`;
    } else if (lockUntil > Date.now()) {
      const left = Math.ceil((lockUntil - Date.now()) / 1000);
      body = `<div class="q-card"><h2>🐢 천천히 읽어 봐요</h2><p>너무 빨리 눌러서 ${left}초 쉬어요.</p></div>`;
      setTimeout(render, 500);
    } else {
      const tag = `${q.again ? '<span class="q-tag">다시 나온 문제</span> ' : ''}<span class="q-tag">맞히면 ${ING_NAME[ing]} +${BUNDLE[ing]}</span>`;
      if (q.type === 'choice') {
        body = `<div class="q-card">${tag}<div class="q-text">${esc(q.text)}</div>
          <div class="choices">${(q.choices || []).map((c, i) => `<button class="choice" data-i="${i}">${i + 1}. ${esc(c)}</button>`).join('')}</div>
          <div class="q-foot"><span></span><button class="btn" id="skip">다른 문제</button></div></div>`;
      } else {
        body = `<div class="q-card">${tag}<div class="q-text">${esc(q.text)}</div>
          <form class="short-row" id="sform"><input id="sans" autocomplete="off" placeholder="답을 적어요" /><button class="btn primary">확인</button></form>
          <div class="q-foot"><span class="muted">띄어쓰기는 상관없어요</span><button class="btn" id="skip" type="button">다른 문제</button></div></div>`;
      }
    }
  } else if (view === 'ok' && lastResult) {
    body = `<div class="q-card result-ok"><div class="fly">${ING_NAME[lastResult.ing]} +${lastResult.add}</div>${
      lastResult.bonus ? `<p class="fly" style="font-size:1.6rem">🔥 ${lastResult.streak}연속 정답! 한 묶음 더 +${lastResult.bonus}</p>` : `<p class="muted">연속 정답 ${lastResult.streak}</p>`
    }</div>`;
  } else if (view === 'no' && lastResult) {
    body = `<div class="q-card result-no"><h3>아쉬워요!</h3><div>정답은</div><div class="ans">${esc(lastResult.answer)}</div>
      ${lastResult.explain ? `<p>${esc(lastResult.explain)}</p>` : ''}
      <p class="muted">재료는 줄어들지 않아요. 이 문제는 조금 뒤에 다시 나와요.</p>
      <button class="btn primary wide" id="okBtn" disabled>확인</button></div>`;
  } else if (view === 'end') {
    body = `<div class="q-card"><h2>🏁 마감!</h2>${
      me
        ? `<div class="result-grid"><div><span>내가 푼 문제</span><b>${me.solved}</b></div><div><span>맞힌 문제</span><b>${me.correct}</b></div></div>
           ${me.wrong.length ? `<h3>틀린 문제 다시 보기</h3><ol class="wrong-list">${me.wrong.map((w) => `<li>${esc(w.text)}<br><b>정답: ${esc(w.answer)}</b>${w.explain ? `<br><span class="muted">${esc(w.explain)}</span>` : ''}</li>`).join('')}</ol>` : '<p>틀린 문제가 없어요! 👏</p>'}`
        : ''
    }<p class="muted">TV에서 순위를 확인해요.</p></div>`;
  }
  app.innerHTML = `<div id="mtop"></div>${body}`;
  renderTop();

  app.querySelectorAll<HTMLButtonElement>('.choice').forEach((b) =>
    b.addEventListener('click', () => {
      if (!q || !ing) return;
      app.querySelectorAll<HTMLButtonElement>('.choice').forEach((x) => (x.disabled = true));
      conn?.send({ t: 'answer', qid: q.id, value: Number(b.dataset.i), ing });
    }),
  );
  const form = document.getElementById('sform') as HTMLFormElement | null;
  if (form) {
    const input = $<HTMLInputElement>('#sans');
    setTimeout(() => input.focus(), 50);
    form.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const v = input.value.trim();
      if (!v || !q || !ing) return;
      input.blur();
      conn?.send({ t: 'answer', qid: q.id, value: v, ing });
    });
  }
  document.getElementById('skip')?.addEventListener('click', () => {
    if (q) conn?.send({ t: 'skip', qid: q.id });
  });
  const okBtn = document.getElementById('okBtn') as HTMLButtonElement | null;
  if (okBtn) {
    setTimeout(() => (okBtn.disabled = false), 2000);
    okBtn.addEventListener('click', () => {
      view = 'wait';
      conn?.send({ t: 'next' });
    });
  }
  void shownAt;
}

joinForm();
