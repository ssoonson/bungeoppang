// 효과음: 파일 없이 소리를 만들어 냅니다.
let ac: AudioContext | null = null;
let muted = false;

export function unlockAudio() {
  if (!ac) ac = new AudioContext();
  if (ac.state === 'suspended') void ac.resume();
}

export function setMuted(m: boolean) {
  muted = m;
}

function tone(freq: number, dur: number, type: OscillatorType = 'sine', vol = 0.2, delay = 0, slide = 0) {
  if (!ac || muted) return;
  const t = ac.currentTime + delay;
  const o = ac.createOscillator();
  const g = ac.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(40, freq + slide), t + dur);
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(ac.destination);
  o.start(t);
  o.stop(t + dur + 0.02);
}

function noise(dur: number, vol = 0.2, delay = 0) {
  if (!ac || muted) return;
  const t = ac.currentTime + delay;
  const buf = ac.createBuffer(1, Math.floor(ac.sampleRate * dur), ac.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);
  const s = ac.createBufferSource();
  const g = ac.createGain();
  g.gain.value = vol;
  s.buffer = buf;
  s.connect(g).connect(ac.destination);
  s.start(t);
}

export const sfx = {
  grab: () => tone(520, 0.06, 'triangle', 0.15),
  drop: () => tone(360, 0.08, 'triangle', 0.15),
  pour: () => noise(0.25, 0.12),
  clack: () => {
    noise(0.05, 0.35);
    tone(180, 0.08, 'square', 0.12, 0.02);
  },
  flip: () => tone(300, 0.15, 'sawtooth', 0.1, 0, 300),
  ready: () => {
    tone(880, 0.1, 'sine', 0.15);
    tone(1175, 0.12, 'sine', 0.15, 0.1);
  },
  smoke: () => tone(220, 0.25, 'square', 0.08, 0, -80),
  burnt: () => tone(150, 0.4, 'sawtooth', 0.12, 0, -90),
  coin: () => {
    tone(988, 0.08, 'square', 0.1);
    tone(1319, 0.2, 'square', 0.1, 0.08);
  },
  tip: () => {
    tone(1319, 0.08, 'square', 0.08);
    tone(1568, 0.08, 'square', 0.08, 0.08);
    tone(2093, 0.2, 'square', 0.08, 0.16);
  },
  wrong: () => {
    tone(220, 0.12, 'square', 0.1);
    tone(196, 0.18, 'square', 0.1, 0.12);
  },
  leave: () => tone(400, 0.4, 'sine', 0.1, 0, -200),
  tick: () => tone(1000, 0.05, 'sine', 0.12),
  go: () => tone(1320, 0.35, 'square', 0.12),
  swap: () => {
    tone(660, 0.12, 'triangle', 0.2);
    tone(880, 0.12, 'triangle', 0.2, 0.15);
    tone(660, 0.12, 'triangle', 0.2, 0.3);
  },
  correct: () => {
    tone(784, 0.1, 'triangle', 0.18);
    tone(1047, 0.18, 'triangle', 0.18, 0.1);
  },
  end: () => {
    tone(523, 0.2, 'triangle', 0.2);
    tone(659, 0.2, 'triangle', 0.2, 0.2);
    tone(784, 0.4, 'triangle', 0.2, 0.4);
  },
};
