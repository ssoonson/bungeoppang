import '../fonts';
import '../style.css';
import { fontsReady } from '../fonts';
import { icon } from '../icons';
import { joinForm as renderJoin } from '../joinform';
import { Conn, deviceId, esc, fullscreenLandscape, h, keepAwake, mmss, won, $ } from '../net';
import { sfx, unlockAudio } from '../sound';
import { FLAVOR_NAME, ING_NAME, type Ing, type LevelSetting, type RoomView, type Stock } from '../shared/types';
import { drawHandCursor, Game, H, loadArt, W, type Input, type Stats } from './game';
import { HandTracker, RULE } from './hands';

const params = new URLSearchParams(location.search);
const screen = $('#screen');
const stage = $('#stage');
const canvas = $<HTMLCanvasElement>('#game');
const ctx = canvas.getContext('2d')!;
const hud = $('#hud');
const overlay = $('#overlay');
const toast = $('#toast');
const bgHolder = $('#bgvideo-holder');

const tracker = new HandTracker();
let handOn = false;
let game: Game | null = null;
let room: RoomView | null = null;
let conn: Conn | null = null;
let team = 0;
let shop = '';
let localStock: Stock | null = null;
let curRound = 0;
let lastLive = '';
let calibrated = false;
let setupDone = false; // 카메라·손 맞추기 단계를 마쳤는지
let practice: { level: LevelSetting; end: number; start: number } | null = null;
let swapShown = 0;
let endedShown = -1;
let mode: 'idle' | 'test' = 'idle';

const artReady = loadArt();

// ───────────── 화면 크기 ─────────────
let scale = 1;
function fit() {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  scale = Math.min(innerWidth / W, innerHeight / H);
  canvas.style.width = `${W * scale}px`;
  canvas.style.height = `${H * scale}px`;
  canvas.width = Math.round(W * scale * dpr);
  canvas.height = Math.round(H * scale * dpr);
  ctx.setTransform(scale * dpr, 0, 0, scale * dpr, 0, 0);
  const box = stage.querySelector('.stage-box') as HTMLElement;
  box.style.width = `${W * scale}px`;
  box.style.height = `${H * scale}px`;
  box.style.setProperty('--s', String(scale));
}
addEventListener('resize', fit);

// ───────────── 터치(손 인식이 안 될 때): 두 손가락까지 따로 ─────────────
interface TouchSlot {
  id: number;
  down: boolean;
  x: number;
  y: number;
  flip: boolean;
  releaseFrame: boolean;
  lastUp: { t: number; x: number; y: number };
}
const touches: TouchSlot[] = [0, 1].map(() => ({ id: -1, down: false, x: 0, y: 0, flip: false, releaseFrame: false, lastUp: { t: 0, x: 0, y: 0 } }));
let touchLast = 0;
function toLogical(ev: PointerEvent) {
  const r = canvas.getBoundingClientRect();
  return { x: ((ev.clientX - r.left) / r.width) * W, y: ((ev.clientY - r.top) / r.height) * H };
}
canvas.addEventListener('pointerdown', (ev) => {
  unlockAudio();
  const p = toLogical(ev);
  const now = performance.now();
  // 비어 있는 손가락 자리: 방금 그 근처를 두 번 톡 한 자리가 있으면 그 자리(뒤집기)
  let k = touches.findIndex((t) => !t.down && now - t.lastUp.t < 350 && Math.hypot(p.x - t.lastUp.x, p.y - t.lastUp.y) < 70);
  const dbl = k >= 0;
  if (k < 0) k = touches.findIndex((t) => !t.down);
  if (k < 0) return;
  const t = touches[k];
  Object.assign(t, { id: ev.pointerId, down: true, x: p.x, y: p.y, flip: dbl });
  touchLast = now;
  try {
    canvas.setPointerCapture(ev.pointerId);
  } catch {
    /* 이미 끝난 손가락 */
  }
});
canvas.addEventListener('pointermove', (ev) => {
  const t = touches.find((x) => x.down && x.id === ev.pointerId);
  if (!t) return;
  const p = toLogical(ev);
  t.x = p.x;
  t.y = p.y;
  touchLast = performance.now();
});
const up = (ev: PointerEvent) => {
  const t = touches.find((x) => x.down && x.id === ev.pointerId);
  if (!t) return;
  const p = toLogical(ev);
  t.down = false;
  t.releaseFrame = true;
  t.lastUp = { t: performance.now(), x: p.x, y: p.y };
  touchLast = performance.now();
};
canvas.addEventListener('pointerup', up);
canvas.addEventListener('pointercancel', up);

const HINT: Record<string, string> = { show: '손을 화면에 보여 주세요', closer: '조금 앞으로', farther: '조금 뒤로', '': '' };

/** 손(또는 손가락) 두 개의 입력. 터치를 쓰는 중이면 터치가 우선 */
function readInput(now: number): Input[] {
  const hs = handOn ? tracker.update(now) : null;
  const touchRecent = now - touchLast < 1500 || touches.some((t) => t.down || t.releaseFrame);
  if (touchRecent || !hs) {
    return touches.map((t) => {
      const inp: Input = { x: t.x, y: t.y, present: t.down || t.releaseFrame, down: t.down, flip: t.flip, source: 'touch', hint: '' };
      t.flip = false;
      t.releaseFrame = false;
      return inp;
    });
  }
  const anyHand = hs.some((h) => h.present);
  return hs.map((h, k) => ({
    x: h.x * W,
    y: h.y * H,
    present: h.present,
    down: h.pinch,
    flip: h.flip,
    source: 'hand',
    // 안내 문구는 손이 하나도 안 보일 때와, 보이는 손의 거리 문제만
    hint: k === 0 ? (anyHand ? HINT[hs.find((x) => x.present)?.hint || ''] : HINT.show) : '',
  }));
}

// ───────────── 그리기 반복 ─────────────
let lastFrame = performance.now();
function loop(now: number) {
  const dt = Math.min(0.1, (now - lastFrame) / 1000);
  lastFrame = now;
  if (mode === 'test') testFrame(now);
  else if (game && !stage.hidden) {
    const inp = readInput(now);
    game.update(dt, inp);
    ctx.clearRect(0, 0, W, H);
    game.draw(ctx);
    // 왕관 손님이 오면 그 자리를 비켜 줌(카메라 사진)
    bgHolder.style.visibility = game.vip ? 'hidden' : '';
    showHint(inp[0].hint && game.running ? inp[0].hint : '');
    tick();
  }
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

let hintText = '';
function showHint(t: string) {
  if (t === hintText) return;
  hintText = t;
  toast.textContent = t;
  toast.hidden = !t;
}

// ───────────── 시간과 단계 ─────────────
function serverNow() {
  return conn ? conn.now() : Date.now();
}

function tick() {
  if (practice) {
    const left = practice.end - Date.now();
    drawHud(left, game?.stats.sales ?? 0);
    if (left <= 0 && game?.running) finishPractice();
    return;
  }
  if (!room) return;
  const now = serverNow();
  let left = 0;
  if (room.phase === 'business') left = room.phaseEnd - now;
  else if (room.phase === 'collect' || room.phase === 'countdown') left = room.settings.minutes * 60000;
  drawHud(left, game?.stats.sales ?? 0);

  // 카운트다운
  if (room.phase === 'countdown' || (room.phase === 'collect' && room.phaseEnd - now < 0)) {
    const s = Math.ceil((room.businessStart - now) / 1000);
    showCount(s > 0 && s <= 3 ? String(s) : s <= 0 ? '영업 시작!' : '');
  } else if (room.phase === 'business' && now - room.businessStart < 800) showCount('영업 시작!');
  else showCount('');

  if (room.phase === 'business' && game && !game.running && !game.ended && now >= room.businessStart) {
    game.start();
    sfx.go();
  }
  if (room.phase === 'business' && now >= room.phaseEnd && game?.running) endRound();

  // 교대 알림
  if (room.phase === 'business' && room.settings.swap && game?.running) {
    const k = Math.floor((now - room.businessStart) / (room.settings.swap * 1000));
    if (k > swapShown) {
      swapShown = k;
      banner(room.settings.mode === 'learn' ? '굽기 담당 바꾸기!' : '다음 사람!');
      sfx.swap();
    }
  }
}

let countText = '';
function showCount(t: string) {
  if (t === countText) return;
  if (t && t !== '영업 시작!') sfx.tick();
  countText = t;
  const el = $('#count');
  el.innerHTML = t ? `<span class="${t.length > 2 ? 'go' : ''}">${esc(t)}</span>` : '';
  el.hidden = !t;
}

function banner(text: string) {
  const el = $('#banner');
  el.textContent = text;
  el.hidden = false;
  el.classList.remove('pop');
  void el.offsetWidth;
  el.classList.add('pop');
  setTimeout(() => (el.hidden = true), 3000);
}

let hudKey = '';
let hudSales = -1;
function drawHud(leftMs: number, sales: number) {
  const lv = game ? game.lv : 1;
  const warn = leftMs <= 30000 && leftMs > 0;
  const off = !!conn && conn.status !== 'open';
  if (!hud.firstElementChild) {
    hud.innerHTML = `<div class="hud-shop"></div><div class="hud-time"></div>
      <div class="hud-sales"><small>오늘 매출</small><b></b></div><div class="hud-lv"></div>`;
  }
  const key = `${practice ? '연습' : shop}|${mmss(leftMs)}|${warn}|${lv}|${off}`;
  if (key !== hudKey) {
    hudKey = key;
    ($('.hud-shop', hud) as HTMLElement).textContent = practice ? '연습 가게' : shop;
    const t = $('.hud-time', hud);
    t.textContent = mmss(leftMs);
    t.classList.toggle('warn', warn);
    $('.hud-lv', hud).innerHTML = `${lv}단계${off ? ' · <span class="off">연결이 끊겼어요. 다시 잇는 중…</span>' : ''}`;
  }
  if (sales !== hudSales) {
    const b = $('.hud-sales b', hud);
    b.textContent = won(sales);
    if (hudSales >= 0 && sales > hudSales) {
      b.classList.remove('bump');
      void b.offsetWidth;
      b.classList.add('bump');
    }
    hudSales = sales;
  }
}

// ───────────── 화면 전환 ─────────────
function sheetNote(t: string) {
  return `<div class="bag-edge" aria-hidden="true"></div><div class="sheet-page"><div class="sheet note"><h2>${esc(t)}</h2></div></div>`;
}

function show(html: string) {
  stage.hidden = true;
  screen.hidden = false;
  screen.innerHTML = html;
}

function showStage() {
  screen.hidden = true;
  stage.hidden = false;
  fit();
}

function home() {
  if (params.get('test')) return startTest();
  if (params.get('practice')) return practiceSetup();
  joinForm();
}

function joinForm(err = '') {
  show('');
  renderJoin({
    root: screen,
    icon: 'tablet',
    title: '굽기 탭 참가',
    lead: '모둠 태블릿 1대로 참가해요. 굽기 담당이 이 탭 앞에 서요.',
    nameLabel: '가게 이름 (1~8자)',
    namePlaceholder: '예: 바삭붕어',
    nameMax: 8,
    code: params.get('room') || localStorage.getItem('bp-room') || '',
    team: Number(localStorage.getItem('bp-team') || 0),
    name: localStorage.getItem('bp-shop') || '',
    err,
    submit: '가게 열기',
    onSubmit: ({ code: c, team: pick, name: s }) => {
      if (!/^\d{4}$/.test(c)) return joinForm('방 번호 4자리를 넣어 주세요');
      if (!pick) return joinForm('모둠 번호를 골라 주세요');
      if (!s) return joinForm('가게 이름을 적어 주세요');
      localStorage.setItem('bp-room', c);
      localStorage.setItem('bp-team', String(pick));
      localStorage.setItem('bp-shop', s);
      unlockAudio();
      connect(c, pick, s);
    },
  });
}

function connect(code: string, t: number, s: string) {
  team = t;
  shop = s;
  show(sheetNote('가게에 연결하는 중…'));
  conn?.close();
  conn = new Conn(
    code,
    () => ({ t: 'hello', role: 'tab', team, shop, device: deviceId() }),
    (m) => {
      if (m.t === 'reject') {
        conn?.close();
        conn = null;
        joinForm(m.reason);
      } else if (m.t === 'welcome') {
        if (!setupDone) cameraStep();
        resendLive();
        for (const u of unacked) conn?.send({ t: 'use', ing: u.ing, seq: u.seq });
      } else if (m.t === 'state') onState(m.room);
      else if (m.t === 'useFail') {
        unacked = unacked.filter((u) => u.seq !== m.seq);
      } else if (m.t === 'askDone') {
        game?.resolveAsk(m.id, m.ok, m.by, m.item, m.overflow);
      }
    },
    () => tick(),
  );
}

// ───────────── 카메라와 손 맞추기 ─────────────
function cameraStep(next: () => void = afterSetup) {
  show(`
    <div class="bag-edge" aria-hidden="true"></div>
    <div class="sheet-page"><div class="sheet receipt receipt-shadow">
      <h1>${icon('camera', 40)}카메라 켜기</h1>
      <p>손동작으로 붕어빵을 구워요. 카메라 영상은 이 태블릿 안에서만 쓰고 어디에도 보내지 않아요.</p>
      <p class="lead">전체화면, 가로 고정, 화면 꺼짐 방지도 함께 켜져요.</p>
      <p id="camErr" class="err" hidden></p>
      <div class="actions">
        <button id="cam" class="stamp-btn big wide">${icon('camera', 32)}카메라 켜기</button>
        <button id="touchOnly" class="stamp-btn line wide">${icon('touch', 24)}터치로만 하기</button>
      </div>
    </div></div>`);
  $('#cam').addEventListener('click', async () => {
    unlockAudio();
    await fullscreenLandscape();
    void keepAwake();
    const btn = $<HTMLButtonElement>('#cam');
    btn.disabled = true;
    btn.textContent = '카메라 켜는 중…';
    try {
      await tracker.startCamera();
    } catch {
      const e = $('#camErr');
      e.hidden = false;
      e.innerHTML =
        '카메라를 쓸 수 없어요.<br>크롬 주소창 왼쪽 자물쇠(또는 ⓘ) → <b>권한</b> → <b>카메라 허용</b>을 누른 뒤 새로고침해 주세요.<br>지금은 터치로만 할 수도 있어요.';
      btn.disabled = false;
      btn.textContent = '다시 시도';
      return;
    }
    btn.textContent = '인식 프로그램 받는 중…(처음 한 번은 조금 걸려요)';
    try {
      await tracker.loadModel();
      handOn = true;
      calibrate(next);
    } catch {
      toastOnce('인식 프로그램을 받지 못했어요. 인터넷 연결을 확인해요. 지금은 터치로 할 수 있어요.');
      next();
    }
  });
  $('#touchOnly').addEventListener('click', async () => {
    unlockAudio();
    await fullscreenLandscape();
    void keepAwake();
    next();
  });
}

function toastOnce(t: string) {
  showHint(t);
  setTimeout(() => showHint(''), 4000);
}

function calibrate(next: () => void) {
  show(`
    <div class="calib">
      <div class="calib-video"></div>
      <div class="calib-text">
        <h1>손 맞추기</h1>
        <p>카메라에서 한 걸음 떨어져 서서, <b>손바닥을 펴서</b> 화면 가운데 손 모양 자리에 <b>2초</b> 보여 주세요.</p>
        <div class="meter"><div id="calibBar"></div></div>
        <p id="calibMsg" class="lead" style="font-family:var(--f-mark)">손을 찾는 중…</p>
        <button id="skip" class="stamp-btn line sm">건너뛰기</button>
      </div>
    </div>`);
  const holder = screen.querySelector('.calib-video')!;
  const v = tracker.video;
  v.classList.add('mirror');
  holder.appendChild(v);
  holder.appendChild(h(`<div class="palm-guide">${icon('hand', 180)}</div>`));
  let since = 0;
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    calibrated = true;
    const bg = $('#bgvideo-holder');
    bg.appendChild(v);
    next();
  };
  $('#skip').addEventListener('click', finish);
  const step = (now: number) => {
    if (done) return;
    tracker.update(now);
    const r = tracker.raw;
    const msg = $('#calibMsg');
    const bar = $('#calibBar');
    const fresh = now - r.t < 300;
    const near = Math.abs(r.x - 0.5) < 0.2 && Math.abs(r.y - 0.5) < 0.25;
    if (fresh && r.open && near) {
      if (!since) since = now;
      const p = Math.min(1, (now - since) / 2000);
      bar.style.width = `${p * 100}%`;
      msg.textContent = '좋아요! 그대로…';
      if (p >= 1) {
        tracker.saveCenter(r.x, r.y);
        sfx.correct();
        msg.textContent = '맞췄어요!';
        setTimeout(finish, 400);
        return;
      }
    } else {
      since = 0;
      bar.style.width = '0%';
      msg.textContent = !fresh ? '손이 안 보여요. 손바닥을 카메라 쪽으로 펴 주세요.' : !r.open ? '손가락을 쫙 펴 주세요' : '손을 가운데로 옮겨 주세요';
    }
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function afterSetup() {
  setupDone = true;
  if (practice) return practiceGo();
  if (room) onState(room);
  else show(sheetNote('방 정보를 기다리는 중…'));
}

// ───────────── 방 상태에 따라 ─────────────
function onState(r: RoomView) {
  const prev = room;
  room = r;
  if (!setupDone) return; // 카메라·손 맞추기 진행 중
  void prev;
  syncStock(r);

  if (r.phase === 'lobby') {
    waitScreen('선생님이 영업 시작을 누르면 시작해요');
    return;
  }
  if (r.phase === 'collect' || r.phase === 'countdown' || r.phase === 'business') {
    if (r.round !== curRound) newRound(r);
    if (r.phase === 'collect') collectOverlay(r);
    else overlay.hidden = true;
    return;
  }
  if (r.phase === 'ended') {
    if (game?.running) endRound();
    else if (endedShown !== r.round && r.round === curRound) endRound();
    else if (r.round !== curRound) waitScreen('지난 판이 끝났어요. 선생님이 한 판 더를 누르면 시작해요');
  }
}

/** 서버 재고에서 아직 서버가 받지 못한 '쓰기'를 빼서 내 화면 재고를 만듦 */
let useSeq = 0;
let unacked: { seq: number; ing: Ing }[] = [];
function syncStock(r: RoomView) {
  const server = r.stock[team];
  if (!server) return;
  const acked = r.useSeq[team] || 0;
  useSeq = Math.max(useSeq, acked);
  unacked = unacked.filter((u) => u.seq > acked);
  const st = { ...server };
  for (const u of unacked) st[u.ing] = Math.max(0, st[u.ing] - 1);
  localStock = st;
}

function waitScreen(text: string) {
  showStage();
  if (!game || game.running || game.ended) {
    game = new Game({ level: room?.settings.level ?? 1, learn: false });
  }
  overlay.hidden = false;
  overlay.innerHTML = `<div class="ov note"><h2>${esc(shop)} 개점 준비 끝!</h2><p class="big">${esc(text)}</p><p>손을 움직여 동그란 손 표시가 따라오는지 봐요.</p></div>`;
  drawHud(0, 0);
}

function collectOverlay(r: RoomView) {
  const st = r.stock[team] || { batter: 0, redbean: 0, cream: 0, cheese: 0 };
  const left = r.phaseEnd - serverNow();
  overlay.hidden = false;
  overlay.innerHTML = `
    <div class="ov note">
      <h2>재료 모으는 중 <span class="num">${mmss(left)}</span></h2>
      <p>모둠원들이 각자 기기로 문제를 풀어 재료를 모으고 있어요.<br>첫 굽기 담당도 자기 기기로 함께 풀어요!</p>
      <div class="ov-stock">${(['batter', 'redbean', 'cream', 'cheese'] as Ing[])
        .map((k) => `<div><img src="/art/${k}.png" alt=""><b>${st[k]}</b><span>${ING_NAME[k]}</span></div>`)
        .join('')}</div>
    </div>`;
  clearTimeout(collectTimer);
  collectTimer = window.setTimeout(() => room?.phase === 'collect' && collectOverlay(room), 1000);
}
let collectTimer = 0;

function newRound(r: RoomView) {
  curRound = r.round;
  swapShown = 0;
  lastLive = '';
  unacked = [];
  localStock = r.stock[team] ? { ...r.stock[team] } : { batter: 0, redbean: 0, cream: 0, cheese: 0 };
  const learn = r.settings.mode === 'learn' && !!r.questionSet;
  game = new Game({
    level: r.settings.level,
    learn,
    stock: () => localStock || { batter: 0, redbean: 0, cream: 0, cheese: 0 },
    use: (ing) => {
      if (!learn || !localStock) return;
      localStock[ing] = Math.max(0, localStock[ing] - 1);
      const seq = ++useSeq;
      unacked.push({ seq, ing });
      sendUse(seq, ing);
    },
    onStats: (s) => sendLive(s),
    elapsed: () => (serverNow() - (room?.businessStart ?? serverNow())) / 1000,
    // 학습용: 문제 손님·왕관 손님·아이템
    askRate: learn ? [0, 1 / 3, 1 / 2][r.settings.askGuests ?? 1] : 0,
    vipEvery: learn ? (r.settings.vip ?? 60) : 0,
    openAsk: (id, kind) => {
      if (!conn?.send({ t: 'ask', id, kind })) setTimeout(() => game?.resolveAsk(id, false), 300);
    },
    cancelAsk: (id) => conn?.send({ t: 'askCancel', id }),
    items: learn ? () => (room?.items?.[team] || []).filter((it) => !usedItems.has(it.uid)) : undefined,
    useItem: (uid) => {
      usedItems.add(uid);
      conn?.send({ t: 'useItem', uid });
    },
  });
  usedItems = new Set();
  showStage();
  overlay.hidden = true;
}

let usedItems = new Set<string>();

function sendUse(seq: number, ing: Ing) {
  if (!conn?.send({ t: 'use', ing, seq })) setTimeout(() => unacked.some((u) => u.seq === seq) && sendUse(seq, ing), 1000);
}

let liveTimer = 0;
let latestStats: Stats | null = null;
function sendLive(s: Stats) {
  latestStats = s;
  if (liveTimer) return;
  liveTimer = window.setTimeout(() => {
    liveTimer = 0;
    resendLive();
  }, 250);
}
function resendLive() {
  const s = latestStats;
  if (!s || !conn) return;
  const code = { redbean: 'r', cream: 'c', cheese: 'z' } as const;
  const msg = { t: 'live' as const, round: curRound, sales: s.sales, sold: s.sold, burnt: s.burnt, happy: s.happy, recent: s.recent.map((f) => code[f]).join('') };
  const key = JSON.stringify(msg);
  if (key === lastLive) return;
  if (conn.send(msg)) lastLive = key;
}

function endRound() {
  if (!game) return;
  if (game.running) {
    game.stop();
    sfx.end();
  }
  endedShown = curRound;
  if (latestStats) {
    lastLive = '';
    resendLive();
  }
  resultOverlay(game.stats, false);
}

function resultOverlay(s: Stats, isPractice: boolean, best = 0) {
  const top = (Object.entries(s.byFlavor) as [keyof typeof FLAVOR_NAME, number][]).sort((a, b) => b[1] - a[1])[0];
  overlay.hidden = false;
  overlay.innerHTML = `
    <div class="ov receipt-shadow"><div class="receipt">
      <h2>마감! ${esc(isPractice ? '연습 영수증' : `${shop} 영수증`)}</h2>
      <div class="result-lines">
        <div class="rline"><span>판 개수</span><b class="num">${s.sold}개</b></div>
        <div class="rline"><span>탄 개수</span><b class="num">${s.burnt}개</b></div>
        <div class="rline"><span>많이 판 맛</span><b>${top && top[1] ? FLAVOR_NAME[top[0]] : '-'}</b></div>
        <hr class="dash">
        <div class="rline"><span>합계</span><b class="result-total">${won(s.sales)}</b></div>
      </div>
      ${
        isPractice
          ? `<p>내 최고 매출 <b class="num">${won(best)}</b></p><div class="ov-actions"><button id="again" class="stamp-btn">${icon('again', 24)}한 번 더</button><a class="stamp-btn line" href="/">${icon('home', 24)}처음으로</a></div>`
          : '<p class="big">TV에서 순위를 확인해요!</p>'
      }
    </div></div>`;
  if (isPractice) $('#again').addEventListener('click', () => practiceGo());
}

// ───────────── TV 없이 연습 ─────────────
function practiceSetup() {
  show(`
    <div class="bag-edge" aria-hidden="true"></div>
    <div class="sheet-page"><div class="sheet receipt receipt-shadow">
      <h1>${icon('play', 40)}TV 없이 연습</h1>
      <p class="lead">서버 없이 이 태블릿 한 대로 2분 동안 연습해요. 난이도를 골라요.</p>
      <div class="actions">${[1, 2, 3]
        .map((n) => `<button class="stamp-btn line wide lv" data-lv="${n}">${n}단계 · ${['틀 2칸, 팥만', '틀 4칸, 팥·슈크림', '틀 6칸, 피자 치즈까지'][n - 1]}</button>`)
        .join('')}<button class="stamp-btn wide lv" data-lv="auto">점점 어렵게 (1분마다)</button></div>
      <a class="back" href="/">${icon('home', 22)}처음으로</a>
    </div></div>`);
  screen.querySelectorAll<HTMLButtonElement>('.lv').forEach((b) =>
    b.addEventListener('click', () => {
      const v = b.dataset.lv!;
      practice = { level: v === 'auto' ? 'auto' : (Number(v) as 1 | 2 | 3), end: 0, start: 0 };
      if (handOn || calibrated) practiceGo();
      else cameraStep(practiceGo);
    }),
  );
}

function practiceGo() {
  if (!practice) return;
  const p = practice;
  p.start = Date.now() + 3200;
  p.end = p.start + 120_000;
  game = new Game({ level: p.level, learn: false, elapsed: () => (Date.now() - p.start) / 1000 });
  showStage();
  overlay.hidden = true;
  let n = 3;
  const cd = () => {
    if (n > 0) {
      showCount(String(n));
      n--;
      setTimeout(cd, 1000);
    } else {
      showCount('영업 시작!');
      sfx.go();
      game!.start();
      setTimeout(() => showCount(''), 700);
    }
  };
  cd();
}

function finishPractice() {
  if (!game || !practice) return;
  game.stop();
  sfx.end();
  const key = `bp-best-${practice.level}`;
  const best = Math.max(Number(localStorage.getItem(key) || 0), game.stats.sales);
  localStorage.setItem(key, String(best));
  resultOverlay(game.stats, true, best);
}

// ───────────── 손동작 시험 ─────────────
const test = { pinch: [0, 0], flip: [0, 0], wasPinch: [false, false] };
function startTest() {
  if (!handOn) return cameraStep(() => startTest());
  mode = 'test';
  showStage();
  overlay.hidden = false;
  hud.innerHTML = '';
}
function testFrame(now: number) {
  const both = tracker.update(now);
  both.forEach((h, k) => {
    if (h.pinch && !test.wasPinch[k]) test.pinch[k]++;
    test.wasPinch[k] = h.pinch;
    if (h.flip) {
      test.flip[k]++;
      sfx.flip();
    }
  });
  const s = tracker.state;
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = 'rgba(193,139,85,0.9)';
  ctx.fillRect(0, 0, W, H);
  both.forEach((h, k) => h.present && drawHandCursor(ctx, h.x * W, h.y * H, h.pinch, k));
  overlay.innerHTML = `
    <div class="ov test receipt"><h2>손동작 시험</h2>
      <p>양손으로 집기(엄지·검지 붙이기)와 뒤집기(손바닥↔손등)를 10번씩 해 보고, 센 횟수와 비교해 보세요.</p>
      <div class="result-lines" style="max-width:none">
        <div class="rline"><span>보이는 손</span><b class="num">${both.filter((h) => h.present).length}개</b></div>
        <div class="rline"><span>집기 (왼손 · 오른손)</span><b class="num">${test.pinch[0]} · ${test.pinch[1]}</b></div>
        <div class="rline"><span>뒤집기 (왼손 · 오른손)</span><b class="num">${test.flip[0]} · ${test.flip[1]}</b></div>
        <div class="rline"><span>초당 인식</span><b class="num">${s.fps}회</b></div>
        <div class="rline"><span>한 번 인식 시간</span><b class="num">${s.latency.toFixed(0)}ms</b></div>
        <div class="rline"><span>손 크기</span><b class="num">${(s.handSize * 100).toFixed(0)}%</b></div>
        <div class="rline"><span>손바닥 방향</span><b>${s.palm > RULE.palmStrong ? '손바닥' : s.palm < -RULE.palmStrong ? '손등' : '옆'}</b></div>
      </div>
      <p class="mute">${s.hint === 'show' ? '손을 보여 주세요' : s.hint === 'closer' ? '조금 앞으로' : s.hint === 'farther' ? '조금 뒤로' : '좋아요'}</p>
      <div class="ov-actions" style="justify-content:flex-start"><button class="stamp-btn sm" onclick="location.reload()">처음부터</button><a class="stamp-btn line sm" href="/">처음으로</a></div>
    </div>`;
}

void Promise.all([artReady, fontsReady()]).then(home);
