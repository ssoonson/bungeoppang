import './fonts';
import './style.css';
import { icon } from './icons';
import { joinForm as renderJoin } from './joinform';
import { Conn, deviceId, esc, keepAwake, mmss, $ } from './net';
import { sfx, unlockAudio } from './sound';
import {
  ASK_TIP,
  BUNDLE,
  ING_NAME,
  ITEM_NAME,
  LOW_STOCK,
  ingsFor,
  type AskOut,
  type Ing,
  type QuestionOut,
  type RoomView,
  type ServerMsg,
} from './shared/types';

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
let streak = 0;
// 손님 문제(문제 손님·왕관 손님)
let asks: AskOut[] = [];
let askView: string | null = null;
let askRes: Extract<ServerMsg, { t: 'askResult' }> | null = null;
let askNote = '';
let qNo = 0;

function joinForm(err = '') {
  view = 'join';
  renderJoin({
    root: app,
    icon: 'pencil',
    title: '재료 담당 참가',
    lead: '문제를 맞힐 때마다 우리 모둠 창고에 재료가 들어가요.',
    nameLabel: '별명 (1~6자, 실명 말고)',
    namePlaceholder: '예: 팥돌이',
    nameMax: 6,
    code: params.get('room') || localStorage.getItem('bp-room') || '',
    team: Number(localStorage.getItem('bp-mteam') || 0),
    name: localStorage.getItem('bp-nick') || '',
    err,
    submit: '참가하기',
    onSubmit: ({ code: c, team: pick, name: n }) => {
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
    },
  });
}

function connect(code: string) {
  app.innerHTML = `<div class="sheet-page"><div class="sheet note"><h2>가게에 연결하는 중…</h2></div></div>`;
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
      if (q?.id !== m.q.id) qNo++;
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
      streak = m.streak;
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
    case 'asks': {
      const before = new Set(asks.map((a) => a.id));
      asks = m.list;
      if (asks.some((a) => !before.has(a.id) && !a.tried) && view !== 'end') sfx.swap();
      if (askView && !asks.some((a) => a.id === askView) && !askRes) {
        askView = null;
        askNote = '다른 친구가 먼저 맞혔거나 손님이 떠났어요';
        setTimeout(() => {
          askNote = '';
          render();
        }, 1800);
        render();
      } else if (askView && !askRes) render();
      renderBanner();
      return;
    }
    case 'askResult':
      askRes = m;
      if (m.ok) {
        sfx.correct();
        setTimeout(() => {
          if (askRes === m) {
            askRes = null;
            askView = null;
            render();
          }
        }, 2200);
      } else sfx.wrong();
      render();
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
  let phaseText = '기다리는 중';
  if (room.phase === 'collect') phaseText = `재료 모으기 ${mmss(room.phaseEnd - now)}`;
  else if (room.phase === 'countdown') phaseText = '곧 영업 시작!';
  else if (room.phase === 'business') phaseText = `영업 중 ${mmss(room.phaseEnd - now)}`;
  else if (room.phase === 'ended') phaseText = '마감';
  const off = conn?.status !== 'open';
  const t = room.teams.find((x) => x.team === team);
  const holes = streak % 3 === 0 && streak > 0 ? 3 : streak % 3;
  top.innerHTML = `
    <div class="m-head"><span class="who">${team}모둠 ${esc(t?.shop || '')} · ${esc(nick)}</span>
      <span class="phase ${off ? 'off' : ''}">${off ? '다시 잇는 중…' : phaseText}</span></div>
    <div class="bins" role="group" aria-label="받을 재료">${(['batter', 'redbean', 'cream', 'cheese'] as Ing[])
      .map((k) => {
        const ok = allowed().includes(k);
        const low = ok && room!.phase === 'business' && room!.settings.mode === 'learn' && st[k] <= LOW_STOCK;
        return `<button class="bin ${low ? 'low' : ''}" data-ing="${k}" aria-pressed="${ing === k}" ${ok ? '' : 'disabled'}>
          ${low ? `<span class="rush">급구 2배</span>` : ''}<span class="plus num">+${BUNDLE[k] * (low ? 2 : 1)}</span><img src="/art/${k}.png" alt=""><span class="nm">${ING_NAME[k]}</span><span class="cnt">창고 <b class="num">${st[k]}</b></span></button>`;
      })
      .join('')}</div>
    <div class="coupon"><span>연속 정답 쿠폰</span><span class="holes">${[0, 1, 2]
      .map((i) => `<span class="hole ${i < holes ? 'on' : ''}"></span>`)
      .join('')}</span><span>3칸 다 차면 한 묶음 더!</span></div>`;
  top.querySelectorAll<HTMLButtonElement>('.bin').forEach((b) =>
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
  if (view !== 'join') {
    renderTop();
    renderBanner();
  }
}, 1000);

/** 위에서 내려오는 '손님 문제!' 띠 */
function renderBanner() {
  let el = document.getElementById('askBanner');
  const now = conn?.now() ?? Date.now();
  const open = view === 'join' || view === 'end' ? [] : asks.filter((a) => !a.tried && a.id !== askView && (a.kind === 'q' || a.until > now));
  if (!open.length) {
    el?.remove();
    return;
  }
  if (!el) {
    el = document.createElement('div');
    el.id = 'askBanner';
    el.className = 'ask-banner';
    document.body.appendChild(el);
  }
  el.innerHTML = open
    .map(
      (a) => `<button class="ask-pill ${a.kind}" data-id="${esc(a.id)}">${
        a.kind === 'vip'
          ? `<img src="/art/vip.png" alt=""><span><b>왕관 손님 문제!</b><small>맞히면 아이템 상자 · <span class="num">${Math.max(0, Math.ceil((a.until - now) / 1000))}</span>초</small></span>`
          : `<img src="/art/guest2.png" alt=""><span><b>손님 문제!</b><small>맞히면 주문 공개 + 팁 ${ASK_TIP}원</small></span>`
      }<span class="go">풀기</span></button>`,
    )
    .join('');
  el.querySelectorAll<HTMLButtonElement>('.ask-pill').forEach((b) =>
    b.addEventListener('click', () => {
      askView = b.dataset.id!;
      askRes = null;
      render();
      renderBanner();
    }),
  );
}

/** 손님 문제 화면 */
function askBody(): string {
  const card = (inner: string, cls = '') => `<div class="receipt-shadow"><div class="receipt ${cls}">${inner}</div></div>`;
  if (askNote) return `<div class="note wait-card"><h2>${esc(askNote)}</h2><p>하던 문제로 돌아가요.</p></div>`;
  if (askRes) {
    const r = askRes;
    if (r.ok)
      return card(
        `<div class="stamp-mark slam">참 잘<br>했어요</div>
        <div class="gain">${r.item ? `<img src="/art/item-${r.item}.png" alt=""> ${ITEM_NAME[r.item]}` : `손님이 주문을 알려 줬어요!`}</div>
        <div class="bonus">${r.item ? '왕관 손님이 아이템 상자를 줬어요' : `팁 +${ASK_TIP}원`}</div>`,
        'result',
      );
    return card(
      `<h3>아쉬워요! 정답은</h3><p><span class="ans">${esc(r.answer)}</span></p>
      ${r.explain ? `<p class="explain">${esc(r.explain)}</p>` : ''}
      <p class="mute">${r.next ? '손님이 다른 문제를 한 번 더 냈어요.' : r.closed ? '손님 문제는 끝났어요. 주문은 그냥 알려 줘요.' : '다른 친구가 맞힐 수도 있어요.'}</p>
      <button class="stamp-btn big wide" id="askOk">${r.next ? '다음 손님 문제' : '하던 문제로'}</button>`,
      'wrong',
    );
  }
  const a = asks.find((x) => x.id === askView);
  if (!a) return '';
  const now = conn?.now() ?? Date.now();
  const tag =
    a.kind === 'vip'
      ? `<span class="qtag">왕관 손님 · 맞히면 아이템 상자</span><span class="qtag num">${Math.max(0, Math.ceil((a.until - now) / 1000))}초</span>`
      : `<span class="qtag">손님 문제 · 맞히면 주문 공개 + 팁 ${ASK_TIP}원</span>`;
  const back = `<button class="stamp-btn line sm" id="askBack" type="button">하던 문제로</button>`;
  const q = a.q;
  if (q.type === 'choice')
    return `<div class="qsheet ask"><span class="qno">!</span><div class="qtags">${tag}</div><p class="qtext">${esc(q.text)}</p>
      <div class="choices">${(q.choices || []).map((c, i) => `<button class="choice ask-choice" data-i="${i}"><span class="k">${i + 1}</span><span>${esc(c)}</span></button>`).join('')}</div>
      <div class="qfoot"><span>한 명만 맞혀도 돼요.</span>${back}</div></div>`;
  return `<div class="qsheet ask is-short"><span class="qno">!</span><div class="qtags">${tag}</div><p class="qtext">${esc(q.text)}</p>
    <form class="short" id="aform"><input id="aans" class="write" autocomplete="off" placeholder="답을 적어요" aria-label="답" /><button class="stamp-btn">확인</button></form>
    <div class="qfoot"><span>한 명만 맞혀도 돼요.</span>${back}</div></div>`;
}

function bindAsk() {
  const send = (value: number | string) => askView && conn?.send({ t: 'askAnswer', id: askView, value });
  app.querySelectorAll<HTMLButtonElement>('.ask-choice').forEach((b) =>
    b.addEventListener('click', () => {
      app.querySelectorAll<HTMLButtonElement>('.ask-choice').forEach((x) => (x.disabled = true));
      send(Number(b.dataset.i));
    }),
  );
  const f = document.getElementById('aform') as HTMLFormElement | null;
  if (f) {
    const input = $<HTMLInputElement>('#aans');
    setTimeout(() => input.focus(), 50);
    f.addEventListener('submit', (ev) => {
      ev.preventDefault();
      if (input.value.trim()) send(input.value.trim());
    });
  }
  document.getElementById('askBack')?.addEventListener('click', () => {
    askView = null;
    render();
    renderBanner();
  });
  document.getElementById('askOk')?.addEventListener('click', () => {
    const r = askRes;
    askRes = null;
    if (!r?.next) askView = null;
    render();
    renderBanner();
  });
}

function render() {
  if (view === 'join') return;
  if (ing && !allowed().includes(ing)) ing = null;
  let body = '';
  const card = (inner: string, cls = '') => `<div class="receipt-shadow"><div class="receipt ${cls}">${inner}</div></div>`;
  const ab = view !== 'end' && (askView || askRes || askNote) ? askBody() : '';
  if (ab) {
    app.innerHTML = `<div id="mtop"></div>${ab}`;
    renderTop();
    bindAsk();
    return;
  }
  if (view === 'wait') {
    body = card(`<h2>${icon('clock', 34)} 잠깐 기다려요</h2><p>선생님이 시작하면 재료 모으기가 시작돼요.<br>위에서 받을 재료를 미리 골라 두세요.</p>`, 'wait-card');
  } else if (view === 'basic') {
    body = card(`<h2>이번 판은 기본 게임</h2><p>재료가 무한이라 문제를 풀지 않아요. 굽기 차례를 기다려요!</p>`, 'wait-card');
  } else if (view === 'q' && q) {
    if (!ing) {
      body = `<div class="note wait-card"><h2>먼저 받을 재료를 골라요</h2><p>위 그림 중 하나를 누르면 문제가 나와요.<br>맞히면 그 재료가 우리 모둠 창고로 가요.</p></div>`;
    } else if (lockUntil > Date.now()) {
      const left = Math.ceil((lockUntil - Date.now()) / 1000);
      body = `<div class="note wait-card"><h2>천천히 읽어 봐요</h2><p>너무 빨리 찍어서 <b class="num">${left}</b>초 쉬어요.</p></div>`;
      setTimeout(render, 500);
    } else {
      const tags = `<div class="qtags">${q.again ? '<span class="qtag">다시 나온 문제</span>' : ''}<span class="qtag">맞히면 ${ING_NAME[ing]} +${BUNDLE[ing]}</span></div>`;
      const skip = `<button class="stamp-btn line sm" id="skip" type="button">${icon('skip', 20)}다른 문제</button>`;
      if (q.type === 'choice') {
        body = `<div class="qsheet"><span class="qno">${qNo}</span>${tags}<p class="qtext">${esc(q.text)}</p>
          <div class="choices">${(q.choices || []).map((c, i) => `<button class="choice" data-i="${i}"><span class="k">${i + 1}</span><span>${esc(c)}</span></button>`).join('')}</div>
          <div class="qfoot"><span>모르면 넘겨도 돼요. 나중에 다시 나와요.</span>${skip}</div></div>`;
      } else {
        body = `<div class="qsheet is-short"><span class="qno">${qNo}</span>${tags}<p class="qtext">${esc(q.text)}</p>
          <form class="short" id="sform"><input id="sans" class="write" autocomplete="off" placeholder="답을 적어요" aria-label="답" /><button class="stamp-btn">확인</button></form>
          <div class="qfoot"><span>띄어쓰기는 상관없어요</span>${skip}</div></div>`;
      }
    }
  } else if (view === 'ok' && lastResult) {
    body = card(`<div class="stamp-mark slam">참 잘<br>했어요</div>
      <div class="gain"><img src="/art/${lastResult.ing}.png" alt=""> ${ING_NAME[lastResult.ing]} <span class="num">+${lastResult.add}</span></div>
      ${lastResult.rush ? `<div class="bonus">재료 바닥 급구 2배!</div> ` : ''}${lastResult.bonus ? `<div class="bonus">쿠폰 3칸 완성! 한 묶음 더 <span class="num">+${lastResult.bonus}</span></div>` : ''}`, 'result');
  } else if (view === 'no' && lastResult) {
    body = card(`<h3>아쉬워요! 정답은</h3><p><span class="ans">${esc(lastResult.answer)}</span></p>
      ${lastResult.explain ? `<p class="explain">${esc(lastResult.explain)}</p>` : ''}
      <p class="mute">재료는 줄지 않아요. 이 문제는 조금 뒤에 다시 나와요.</p>
      <button class="stamp-btn big wide" id="okBtn" disabled>알겠어요</button>`, 'wrong');
  } else if (view === 'end') {
    body = card(`<h2>마감! 오늘의 기록</h2>${
      me
        ? `<div class="rline"><span>내가 푼 문제</span><b class="num">${me.solved}</b></div>
           <div class="rline"><span>맞힌 문제</span><b class="num">${me.correct}</b></div><hr class="dash">
           ${me.wrong.length ? `<h3>틀린 문제 다시 보기</h3><ol class="wrong-list">${me.wrong.map((w) => `<li>${esc(w.text)}<br><b>정답: ${esc(w.answer)}</b>${w.explain ? `<br><span class="mute">${esc(w.explain)}</span>` : ''}</li>`).join('')}</ol>` : '<p>틀린 문제가 하나도 없어요!</p>'}`
        : ''
    }<p class="mute">TV에서 순위를 확인해요.</p>`);
  }
  app.innerHTML = `<div id="mtop"></div>${body}`;
  renderTop();

  app.querySelectorAll<HTMLButtonElement>('.choice:not(.ask-choice)').forEach((b) =>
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
    let left = 2;
    okBtn.textContent = `해설을 읽어요 (${left})`;
    const tm = setInterval(() => {
      left--;
      if (left > 0) okBtn.textContent = `해설을 읽어요 (${left})`;
      else {
        clearInterval(tm);
        okBtn.disabled = false;
        okBtn.textContent = '알겠어요';
      }
    }, 1000);
    okBtn.addEventListener('click', () => {
      view = 'wait';
      conn?.send({ t: 'next' });
    });
  }
  void shownAt;
}

joinForm();
