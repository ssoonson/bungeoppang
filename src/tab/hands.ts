import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';

/** 손동작 판정 값(문서 '손동작 인식 규칙') */
export const RULE = {
  pinchOn: 0.25, // 엄지-검지 끝 거리 < 손 크기의 25%
  pinchHold: 100, // 0.1초 이어지면 집기
  pinchOff: 0.35, // 35%보다 벌어지면 놓기
  palmStrong: 0.22, // 손바닥/손등 판단에 쓰는 최소 기울기
  flipWithin: 500, // 0.5초 안에 손바닥↔손등
  lostAfter: 1000, // 1초 넘게 안 보이면 '손을 보여 주세요'
  reach: 3.2, // 손 크기의 몇 배를 화면 반쪽으로 볼지
};

export interface HandState {
  present: boolean; // 손이 보이는지(1초 여유)
  seen: boolean; // 이번 프레임에 보였는지
  x: number; // 화면 좌표 0~1
  y: number;
  pinch: boolean;
  handSize: number; // 영상 너비 대비 손 크기
  palm: number; // + 손바닥, - 손등 (값이 작으면 옆으로)
  flip: boolean; // 이번 프레임에 뒤집기가 일어남
  hint: '' | 'closer' | 'farther' | 'show';
  fps: number;
  latency: number;
}

/** 손 하나(왼쪽 손 표시 / 오른쪽 손 표시)의 추적 상태 */
class HandSlot {
  pinchSince = 0;
  sx = 0.5;
  sy = 0.5;
  lastStrong = { sign: 0, t: 0 };
  lastSeen = -1e9;
  raw = { x: 0.5, y: 0.5 };
  st: HandState = {
    present: false,
    seen: false,
    x: 0.5,
    y: 0.5,
    pinch: false,
    handSize: 0,
    palm: 0,
    flip: false,
    hint: 'show',
    fps: 0,
    latency: 0,
  };
}

type Pt = { x: number; y: number };

export class HandTracker {
  video: HTMLVideoElement;
  private lm: HandLandmarker | null = null;
  private lastVideoTime = -1;
  private frames: number[] = [];
  /** 0 = 화면 왼쪽 손, 1 = 화면 오른쪽 손 */
  slots = [new HandSlot(), new HandSlot()];
  center = { x: 0.5, y: 0.55 }; // 손 맞추기에서 정한 가운데(영상 좌표, 거울 반전 후)
  aspect = 1280 / 800;
  ready = false;
  raw = { x: 0.5, y: 0.5, open: false, t: 0 };
  error = '';

  /** 예전 한 손 코드와 맞추기: 지금 보이는 손 중 하나 */
  get state(): HandState {
    const [a, b] = this.slots;
    return a.st.present || !b.st.present ? a.st : b.st;
  }

  constructor() {
    this.video = document.createElement('video');
    this.video.playsInline = true;
    this.video.muted = true;
    this.video.autoplay = true;
    const saved = localStorage.getItem('bp-center');
    if (saved) {
      try {
        this.center = JSON.parse(saved);
      } catch {
        /* 무시 */
      }
    }
  }

  async startCamera(): Promise<void> {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } },
      audio: false,
    });
    this.video.srcObject = stream;
    await this.video.play();
  }

  async loadModel(): Promise<void> {
    const files = await FilesetResolver.forVisionTasks('/mediapipe');
    const opts = (delegate: 'GPU' | 'CPU') => ({
      baseOptions: { modelAssetPath: '/mediapipe/hand_landmarker.task', delegate },
      runningMode: 'VIDEO' as const,
      numHands: 2,
      minHandDetectionConfidence: 0.5,
      minHandPresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });
    try {
      this.lm = await HandLandmarker.createFromOptions(files, opts('GPU'));
    } catch {
      this.lm = await HandLandmarker.createFromOptions(files, opts('CPU'));
    }
    this.ready = true;
  }

  saveCenter(x: number, y: number) {
    this.center = { x, y };
    localStorage.setItem('bp-center', JSON.stringify(this.center));
  }

  /** 매 화면마다 부르기. 새 영상 프레임이 있으면 두 손을 다시 찾음 */
  update(now: number): HandState[] {
    for (const sl of this.slots) {
      sl.st.flip = false;
      sl.st.seen = false;
    }
    const out = this.slots.map((sl) => sl.st);
    if (!this.lm || this.video.readyState < 2) return out;
    if (this.video.currentTime === this.lastVideoTime) return out;
    this.lastVideoTime = this.video.currentTime;
    const t0 = performance.now();
    const res = this.lm.detectForVideo(this.video, t0);
    const latency = performance.now() - t0;
    this.frames.push(now);
    while (this.frames.length && now - this.frames[0] > 1000) this.frames.shift();
    for (const sl of this.slots) {
      sl.st.latency = latency;
      sl.st.fps = this.frames.length;
    }

    const vw = this.video.videoWidth || 640;
    const vh = this.video.videoHeight || 480;
    type Det = { P: (i: number) => Pt; hs: number; anchor: Pt; dc: number };
    const dets: Det[] = (res.landmarks || []).map((hd) => {
      const P = (i: number) => ({ x: (1 - hd[i].x) * vw, y: hd[i].y * vh }); // 거울 반전, 픽셀
      const w = P(0);
      const m = P(9);
      const a = P(5);
      return { P, hs: Math.hypot(m.x - w.x, m.y - w.y) || 1, anchor: a, dc: (hd[9].x - 0.5) ** 2 + (hd[9].y - 0.5) ** 2 };
    });
    // 가운데에 가까운 손부터. 두 번째 손은 크기가 비슷할 때만(같은 사람의 다른 손), 옆 친구 손은 무시
    dets.sort((a, b) => a.dc - b.dc);
    const use = dets.slice(0, 1);
    if (dets[1]) {
      const r = dets[1].hs / dets[0].hs;
      if (r > 0.6 && r < 1.65 && Math.abs(dets[1].anchor.x - dets[0].anchor.x) < vw * 0.6) use.push(dets[1]);
    }

    // 손을 자리(왼쪽/오른쪽)에 붙이기: 방금 본 자리와 가까운 쪽, 처음 보면 화면 위치로
    const assign: (Det | null)[] = [null, null];
    const recent = (k: number) => now - this.slots[k].lastSeen < 400;
    const dist = (d: Det, k: number) => Math.hypot(d.anchor.x / vw - this.slots[k].raw.x, d.anchor.y / vh - this.slots[k].raw.y);
    if (use.length === 2) {
      const [a, b] = [...use].sort((p, q) => p.anchor.x - q.anchor.x);
      let straight = true;
      if (recent(0) && recent(1)) straight = dist(a, 0) + dist(b, 1) <= dist(a, 1) + dist(b, 0);
      assign[0] = straight ? a : b;
      assign[1] = straight ? b : a;
    } else if (use.length === 1) {
      const d = use[0];
      let k: number;
      if (recent(0) && recent(1)) k = dist(d, 0) <= dist(d, 1) ? 0 : 1;
      else if (recent(0)) k = 0;
      else if (recent(1)) k = 1;
      else k = d.anchor.x / vw < this.center.x ? 0 : 1;
      assign[k] = d;
    }

    assign.forEach((d, k) => {
      const sl = this.slots[k];
      if (!d) {
        if (now - sl.lastSeen > RULE.lostAfter) {
          sl.st.present = false;
          sl.st.pinch = false;
          sl.st.hint = 'show';
        }
        return;
      }
      this.track(sl, d.P, d.hs, now, vw, vh);
    });

    // 손 맞추기용: 가운데에 가장 가까운 손
    if (dets[0]) {
      const d = dets[0];
      const th = d.P(4);
      const ratio = Math.hypot(th.x - d.P(8).x, th.y - d.P(8).y) / d.hs;
      const spread = Math.hypot(th.x - d.P(20).x, th.y - d.P(20).y) / d.hs;
      this.raw = { x: d.anchor.x / vw, y: d.anchor.y / vh, open: spread > 0.9 && ratio > 0.5, t: now };
    }
    return out;
  }

  private track(sl: HandSlot, P: (i: number) => Pt, hs: number, now: number, vw: number, vh: number) {
    const st = sl.st;
    const wrist = P(0);
    st.handSize = hs / vw;
    st.seen = true;
    st.present = true;
    sl.lastSeen = now;
    st.hint = st.handSize > 0.3 ? 'farther' : st.handSize < 0.055 ? 'closer' : '';

    // 손 표시 위치: 검지 뿌리(5), 팔이 닿는 범위를 화면 전체로
    const anchor = P(5);
    sl.raw = { x: anchor.x / vw, y: anchor.y / vh };
    const half = Math.max(0.12 * vw, Math.min(0.46 * vw, RULE.reach * hs));
    const halfY = half / this.aspect;
    const tx = clamp01(0.5 + (anchor.x - this.center.x * vw) / (2 * half));
    const ty = clamp01(0.5 + (anchor.y - this.center.y * vh) / (2 * halfY));
    // 흔들림 줄이기: 빠르게 움직이면 바로 따라가고, 느리면 부드럽게
    const speed = Math.hypot(tx - sl.sx, ty - sl.sy);
    const a = Math.min(0.85, 0.22 + speed * 6);
    sl.sx += (tx - sl.sx) * a;
    sl.sy += (ty - sl.sy) * a;
    st.x = sl.sx;
    st.y = sl.sy;

    // 집기/놓기(기준을 달리 해서 깜빡임 방지)
    const th = P(4);
    const ix = P(8);
    const ratio = Math.hypot(th.x - ix.x, th.y - ix.y) / hs;
    if (!st.pinch) {
      if (ratio < RULE.pinchOn) {
        if (!sl.pinchSince) sl.pinchSince = now;
        if (now - sl.pinchSince >= RULE.pinchHold) st.pinch = true;
      } else sl.pinchSince = 0;
    } else if (ratio > RULE.pinchOff) {
      st.pinch = false;
      sl.pinchSince = 0;
    }

    // 손바닥 방향: 손목·검지 뿌리·새끼 뿌리로 만든 면이 어느 쪽을 보는지(왼손·오른손 모두 부호가 바뀌면 뒤집기)
    const v1 = sub(P(5), wrist);
    const v2 = sub(P(17), wrist);
    const cross = (v1.x * v2.y - v1.y * v2.x) / (hs * hs);
    st.palm = cross;
    if (Math.abs(cross) > RULE.palmStrong) {
      const sign = Math.sign(cross);
      if (sl.lastStrong.sign && sign !== sl.lastStrong.sign && now - sl.lastStrong.t <= RULE.flipWithin) st.flip = true;
      sl.lastStrong = { sign, t: now };
    }
  }
}

function sub(a: Pt, b: Pt) {
  return { x: a.x - b.x, y: a.y - b.y };
}
function clamp01(v: number) {
  return Math.max(0, Math.min(1, v));
}
