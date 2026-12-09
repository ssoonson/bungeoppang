import '../style.css';
import { Conn, deviceId, esc, fullscreenLandscape, h, keepAwake, mmss, won, $ } from '../net';
import { sfx, unlockAudio } from '../sound';
import { FLAVOR_NAME, ING_NAME, type Ing, type LevelSetting, type RoomView, type Stock } from '../shared/types';
import { Game, H, loadArt, W, type Input, type Stats } from './game';
import { HandTracker, RULE } from './hands';

const params = new URLSearchParams(location.search);
const screen = $('#screen');
const stage = $('#stage');
const canvas = $<HTMLCanvasElement>('#game');
const ctx = canvas.getContext('2d')!;
const hud = $('#hud');
const overlay = $('#overlay');
const toast = $('#toast');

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

// ───────────── 터치(손 인식이 안 될 때) ─────────────
const touch = { present: false, down: false, x: 0, y: 0, flip: false, releaseFrame: false, last: 0, lastUp: { t: 0, x: 0, y: 0 } };
function toLogical(ev: PointerEvent) {
  const r = canvas.getBoundingClientRect();
  return { x: ((ev.clientX - r.left) / r.width) * W, y: ((ev.clientY - r.top) / r.height) * H };
}
canvas.addEventListener('pointerdown', (ev) => {
  unlockAudio();
  const p = toLogical(ev);
  const now = performance.now();
  if (now - touch.lastUp.t < 350 && Math.hypot(p.x - touch.lastUp.x, p.y - touch.lastUp.y) < 70) touch.flip = true;
  Object.assign(touch, { present: true, down: true, x: p.x, y: p.y, last: now });
  canvas.setPointerCapture(ev.pointerId);
});
canvas.addEventListener('pointermove', (ev) => {
  if (!touch.down) return;
  const p = toLogical(ev);
  touch.x = p.x;
  touch.y = p.y;
  touch.last = performance.now();
});
const up = (ev: PointerEvent) => {
  if (!touch.down) return;
  const p = toLogical(ev);
  touch.down = false;
  touch.releaseFrame = true;
  touch.lastUp = { t: performance.now(), x: p.x, y: p.y };
  touch.last = performance.now();
};
canvas.addEventListener('pointerup', up);
canvas.addEventListener('pointercancel', up);

function readInput(now: number): Input {
  const hs = handOn ? tracker.update(now) : null;
  const touchRecent = now - touch.last < 1500;
  if (touch.down || touch.releaseFrame || touchRecent || !hs) {
    const inp: Input = {
      x: touch.x,
      y: touch.y,
      present: touch.down || touch.releaseFrame,
      down: touch.down,
      flip: touch.flip,
      source: 'touch',
      hint: '',
    };
    touch.flip = false;
    touch.releaseFrame = false;
    return inp;
  }
  return {
    x: hs.x * W,
    y: hs.y * H,
    present: hs.present,
    down: hs.pinch,
    flip: hs.flip,
    source: 'hand',
    hint: hs.hint === 'show' ? '손을 화면에 보여 주세요' : hs.hint === 'closer' ? '조금 앞으로' : hs.hint === 'farther' ? '조금 뒤로' : '',
  };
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
    showHint(inp.hint && game.running ? inp.hint : '');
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
  el.textContent = t;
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

function drawHud(leftMs: number, sales: number) {
  const lv = game ? game.lv : 1;
  const warn = leftMs <= 30000 && leftMs > 0;
  hud.innerHTML = `
    <div class="hud-shop">🐟 ${esc(practice ? '연습' : shop)}</div>
    <div class="hud-time ${warn ? 'warn' : ''}">${mmss(leftMs)}</div>
    <div class="hud-sales">${won(sales)}</div>
    <div class="hud-lv">${lv}단계${conn && conn.status !== 'open' ? ' · <span class="off">연결 끊김, 다시 잇는 중…</span>' : ''}</div>`;
}

// ───────────── 화면 전환 ─────────────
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
  const savedShop = localStorage.getItem('bp-shop') || '';
  const savedTeam = Number(localStorage.getItem('bp-team') || 0);
  const code = params.get('room') || localStorage.getItem('bp-room') || '';
  show(`
    <div class="card narrow">
      <h1>🐟 굽기 탭 참가</h1>
      <p class="muted">모둠 태블릿 1대로 참가해요. 굽기 담당이 이 탭 앞에 섭니다.</p>
      ${err ? `<p class="err">${esc(err)}</p>` : ''}
      <label>방 번호</label>
      <input id="code" inputmode="numeric" maxlength="4" value="${esc(code)}" class="big-input" placeholder="1234" />
      <label>모둠 번호</label>
      <div class="team-grid">${[1, 2, 3, 4, 5, 6, 7, 8]
        .map((n) => `<button class="team-btn ${n === savedTeam ? 'on' : ''}" data-n="${n}">${n}</button>`)
        .join('')}</div>
      <label>가게 이름 (1~8자)</label>
      <input id="shop" maxlength="8" value="${esc(savedShop)}" class="big-input" placeholder="예: 바삭붕어" />
      <button id="go" class="btn primary wide">참가하기</button>
      <a class="link" href="/">처음으로</a>
    </div>`);
  let pick = savedTeam;
  screen.querySelectorAll<HTMLButtonElement>('.team-btn').forEach((b) =>
    b.addEventListener('click', () => {
      pick = Number(b.dataset.n);
      screen.querySelectorAll('.team-btn').forEach((x) => x.classList.toggle('on', x === b));
    }),
  );
  $('#go').addEventListener('click', () => {
    const c = $<HTMLInputElement>('#code').value.trim();
    const s = $<HTMLInputElement>('#shop').value.trim();
    if (!/^\d{4}$/.test(c)) return joinForm('방 번호 4자리를 넣어 주세요');
    if (!pick) return joinForm('모둠 번호를 골라 주세요');
    if (!s) return joinForm('가게 이름을 적어 주세요');
    localStorage.setItem('bp-room', c);
    localStorage.setItem('bp-team', String(pick));
    localStorage.setItem('bp-shop', s);
    unlockAudio();
    connect(c, pick, s);
  });
}

function connect(code: string, t: number, s: string) {
  team = t;
  shop = s;
  show(`<div class="card narrow"><h2>연결하는 중…</h2></div>`);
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
      }
    },
    () => tick(),
  );
}

// ───────────── 카메라와 손 맞추기 ─────────────
function cameraStep(next: () => void = afterSetup) {
  show(`
    <div class="card narrow">
      <h1>📷 카메라 켜기</h1>
      <p>손동작으로 붕어빵을 구워요. 카메라 영상은 이 태블릿 안에서만 쓰고 어디에도 보내지 않아요.</p>
      <p class="muted">전체화면, 가로 고정, 화면 꺼짐 방지도 함께 켜져요.</p>
      <p id="camErr" class="err" hidden></p>
      <button id="cam" class="btn primary wide">카메라 켜기</button>
      <button id="touchOnly" class="btn wide">터치로만 하기</button>
    </div>`);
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
        <h1>✋ 손 맞추기</h1>
        <p>카메라에서 한 걸음 떨어져 서서, <b>손바닥을 펴서</b> 화면 가운데 손 모양 자리에 <b>2초</b> 보여 주세요.</p>
        <div class="bar"><div id="calibBar"></div></div>
        <p id="calibMsg" class="muted">손을 찾는 중…</p>
        <button id="skip" class="btn">건너뛰기</button>
      </div>
    </div>`);
  const holder = screen.querySelector('.calib-video')!;
  const v = tracker.video;
  v.classList.add('mirror');
  holder.appendChild(v);
  holder.appendChild(h('<div class="palm-guide">✋</div>'));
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
  else show(`<div class="card narrow"><h2>방 정보를 기다리는 중…</h2></div>`);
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
  overlay.innerHTML = `<div class="ov-card"><h2>${esc(shop)} 준비 완료!</h2><p>${esc(text)}</p><p class="muted">손을 움직여 손 아이콘을 따라 해 보세요.</p></div>`;
  drawHud(0, 0);
}

function collectOverlay(r: RoomView) {
  const st = r.stock[team] || { batter: 0, redbean: 0, cream: 0, cheese: 0 };
  const left = r.phaseEnd - serverNow();
  overlay.hidden = false;
  overlay.innerHTML = `
    <div class="ov-card">
      <h2>📚 재료 모으기 중 <span class="muted">${mmss(left)}</span></h2>
      <p>모둠원들이 각자 기기로 문제를 풀어 재료를 모으고 있어요.<br>첫 굽기 담당도 자기 기기로 함께 풀어요!</p>
      <div class="stock-row">${(['batter', 'redbean', 'cream', 'cheese'] as Ing[])
        .map((k) => `<div class="stock-chip"><img src="/art/${k}.png" alt=""><b>${st[k]}</b><span>${ING_NAME[k]}</span></div>`)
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
  });
  showStage();
  overlay.hidden = true;
}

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
  const msg = { t: 'live' as const, round: curRound, sales: s.sales, sold: s.sold, burnt: s.burnt, happy: s.happy };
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
    <div class="ov-card result">
      <h2>🏁 마감! ${esc(isPractice ? '연습 결과' : shop)}</h2>
      <div class="result-grid">
        <div><span>매출</span><b>${won(s.sales)}</b></div>
        <div><span>판 개수</span><b>${s.sold}개</b></div>
        <div><span>탄 개수</span><b>${s.burnt}개</b></div>
        <div><span>가장 많이 판 맛</span><b>${top && top[1] ? FLAVOR_NAME[top[0]] : '-'}</b></div>
      </div>
      ${isPractice ? `<p>내 최고 매출: <b>${won(best)}</b></p><button id="again" class="btn primary">한 번 더</button> <a class="btn" href="/">처음으로</a>` : '<p class="big">TV에서 순위를 확인해요!</p>'}
    </div>`;
  if (isPractice) $('#again').addEventListener('click', () => practiceGo());
}

// ───────────── TV 없이 연습 ─────────────
function practiceSetup() {
  show(`
    <div class="card narrow">
      <h1>🐟 TV 없이 연습</h1>
      <p class="muted">서버 없이 이 태블릿 한 대로 2분 동안 연습해요.</p>
      <label>난이도</label>
      <div class="choice-row">${[1, 2, 3]
        .map((n) => `<button class="btn lv" data-lv="${n}">${n}단계</button>`)
        .join('')}<button class="btn lv" data-lv="auto">점점 어렵게</button></div>
      <a class="link" href="/">처음으로</a>
    </div>`);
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
const test = { pinch: 0, flip: 0, wasPinch: false, log: [] as string[] };
function startTest() {
  if (!handOn) return cameraStep(() => startTest());
  mode = 'test';
  showStage();
  overlay.hidden = false;
  hud.innerHTML = '';
}
function testFrame(now: number) {
  const s = tracker.update(now);
  if (s.pinch && !test.wasPinch) test.pinch++;
  test.wasPinch = s.pinch;
  if (s.flip) {
    test.flip++;
    sfx.flip();
  }
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = 'rgba(255,243,222,0.6)';
  ctx.fillRect(0, 0, W, H);
  if (s.present) {
    ctx.beginPath();
    ctx.arc(s.x * W, s.y * H, 34, 0, Math.PI * 2);
    ctx.fillStyle = s.pinch ? '#ff922b' : '#fff';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#e8590c';
    ctx.stroke();
    ctx.font = '36px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(s.pinch ? '✊' : '✋', s.x * W, s.y * H);
  }
  overlay.innerHTML = `
    <div class="ov-card test">
      <h2>🧪 손동작 시험</h2>
      <p>집기(엄지·검지 붙이기)와 뒤집기(손바닥↔손등)를 10번씩 해 보고, 센 횟수와 비교해 보세요.</p>
      <div class="result-grid">
        <div><span>집기 횟수</span><b>${test.pinch}</b></div>
        <div><span>뒤집기 횟수</span><b>${test.flip}</b></div>
        <div><span>초당 인식</span><b>${s.fps}회</b></div>
        <div><span>한 번 인식 시간</span><b>${s.latency.toFixed(0)}ms</b></div>
        <div><span>손 크기</span><b>${(s.handSize * 100).toFixed(0)}%</b></div>
        <div><span>손바닥 방향</span><b>${s.palm > RULE.palmStrong ? '손바닥' : s.palm < -RULE.palmStrong ? '손등' : '옆'}</b></div>
      </div>
      <p class="muted">${s.hint === 'show' ? '손을 보여 주세요' : s.hint === 'closer' ? '조금 앞으로' : s.hint === 'farther' ? '조금 뒤로' : '좋아요'}</p>
      <button class="btn" onclick="location.reload()">처음부터</button> <a class="btn" href="/">처음으로</a>
    </div>`;
}

void artReady.then(home);
