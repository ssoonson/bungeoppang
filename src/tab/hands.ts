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

export class HandTracker {
  video: HTMLVideoElement;
  private lm: HandLandmarker | null = null;
  private lastVideoTime = -1;
  private lastSeen = 0;
  private pinchSince = 0;
  private sx = 0.5;
  private sy = 0.5;
  private lastStrong = { sign: 0, t: 0 };
  private otherStrongT = 0;
  private frames: number[] = [];
  center = { x: 0.5, y: 0.55 }; // 손 맞추기에서 정한 가운데(영상 좌표, 거울 반전 후)
  aspect = 1280 / 800;
  state: HandState = {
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
  ready = false;
  raw = { x: 0.5, y: 0.5, open: false, t: 0 };
  error = '';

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

  /** 매 화면마다 부르기. 새 영상 프레임이 있으면 손을 다시 찾음 */
  update(now: number): HandState {
    const st = this.state;
    st.flip = false;
    st.seen = false;
    if (!this.lm || this.video.readyState < 2) return st;
    if (this.video.currentTime === this.lastVideoTime) return st;
    this.lastVideoTime = this.video.currentTime;
    const t0 = performance.now();
    const res = this.lm.detectForVideo(this.video, t0);
    st.latency = performance.now() - t0;
    this.frames.push(now);
    while (this.frames.length && now - this.frames[0] > 1000) this.frames.shift();
    st.fps = this.frames.length;

    const vw = this.video.videoWidth || 640;
    const vh = this.video.videoHeight || 480;
    const hands = res.landmarks || [];
    if (!hands.length) {
      if (now - this.lastSeen > RULE.lostAfter) {
        st.present = false;
        st.pinch = false;
        st.hint = 'show';
      }
      return st;
    }
    // 화면 가운데에 가장 가까운 손 하나만
    let best = hands[0];
    let bestD = Infinity;
    for (const hd of hands) {
      const p = hd[9];
      const d = (p.x - 0.5) ** 2 + (p.y - 0.5) ** 2;
      if (d < bestD) {
        bestD = d;
        best = hd;
      }
    }
    const P = (i: number) => ({ x: (1 - best[i].x) * vw, y: best[i].y * vh }); // 거울 반전, 픽셀
    const wrist = P(0);
    const mid = P(9);
    const hs = Math.hypot(mid.x - wrist.x, mid.y - wrist.y) || 1;
    st.handSize = hs / vw;
    st.seen = true;
    st.present = true;
    this.lastSeen = now;
    st.hint = st.handSize > 0.3 ? 'farther' : st.handSize < 0.055 ? 'closer' : '';

    // 손 아이콘 위치: 검지 뿌리(5), 팔이 닿는 범위를 화면 전체로
    const anchor = P(5);
    const half = Math.max(0.12 * vw, Math.min(0.46 * vw, RULE.reach * hs));
    const halfY = (half * 1) / this.aspect;
    const cx = this.center.x * vw;
    const cy = this.center.y * vh;
    const tx = clamp01(0.5 + (anchor.x - cx) / (2 * half));
    const ty = clamp01(0.5 + (anchor.y - cy) / (2 * halfY));
    // 흔들림 줄이기: 빠르게 움직이면 바로 따라가고, 느리면 부드럽게
    const speed = Math.hypot(tx - this.sx, ty - this.sy);
    const a = Math.min(0.85, 0.22 + speed * 6);
    this.sx += (tx - this.sx) * a;
    this.sy += (ty - this.sy) * a;
    st.x = this.sx;
    st.y = this.sy;

    // 집기/놓기(기준을 달리 해서 깜빡임 방지)
    const th = P(4);
    const ix = P(8);
    const ratio = Math.hypot(th.x - ix.x, th.y - ix.y) / hs;
    if (!st.pinch) {
      if (ratio < RULE.pinchOn) {
        if (!this.pinchSince) this.pinchSince = now;
        if (now - this.pinchSince >= RULE.pinchHold) st.pinch = true;
      } else this.pinchSince = 0;
    } else if (ratio > RULE.pinchOff) {
      st.pinch = false;
      this.pinchSince = 0;
    }

    // 손바닥 방향: 손목·검지 뿌리·새끼 뿌리로 만든 면이 어느 쪽을 보는지
    const v1 = sub(P(5), wrist);
    const v2 = sub(P(17), wrist);
    const cross = (v1.x * v2.y - v1.y * v2.x) / (hs * hs);
    st.palm = cross;
    if (Math.abs(cross) > RULE.palmStrong) {
      const sign = Math.sign(cross);
      if (this.lastStrong.sign && sign !== this.lastStrong.sign && now - this.lastStrong.t <= RULE.flipWithin) {
        st.flip = true;
      }
      if (sign !== this.lastStrong.sign) this.otherStrongT = this.lastStrong.t;
      this.lastStrong = { sign, t: now };
    }
    void this.otherStrongT;
    // 손 맞추기용: 펼친 손인지, 영상 속 위치(거울 반전, 0~1)
    const spread = Math.hypot(th.x - P(20).x, th.y - P(20).y) / hs;
    this.raw = { x: anchor.x / vw, y: anchor.y / vh, open: spread > 0.9 && ratio > 0.5, t: now };
    return st;
  }
}

function sub(a: { x: number; y: number }, b: { x: number; y: number }) {
  return { x: a.x - b.x, y: a.y - b.y };
}
function clamp01(v: number) {
  return Math.max(0, Math.min(1, v));
}
