import type { ClientMsg, ServerMsg } from './shared/types';

type Status = 'connecting' | 'open' | 'closed';

/** 끊기면 알아서 다시 잇는 방 연결 */
export class Conn {
  ws: WebSocket | null = null;
  offset = 0; // 서버 시각 - 내 시각
  private bestRtt = Infinity;
  private retry = 0;
  private pingTimer = 0;
  private stopped = false;
  status: Status = 'connecting';

  constructor(
    public code: string,
    private hello: () => ClientMsg,
    private onMsg: (m: ServerMsg) => void,
    private onStatus: (s: Status) => void = () => {},
  ) {
    this.open();
  }

  now() {
    return Date.now() + this.offset;
  }

  private open() {
    if (this.stopped) return;
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/api/rooms/${this.code}/ws`);
    this.ws = ws;
    this.setStatus('connecting');
    ws.onopen = () => {
      this.retry = 0;
      this.setStatus('open');
      ws.send(JSON.stringify(this.hello()));
      this.ping();
      clearInterval(this.pingTimer);
      this.pingTimer = window.setInterval(() => this.ping(), 8000);
    };
    ws.onmessage = (ev) => {
      let m: ServerMsg;
      try {
        m = JSON.parse(ev.data);
      } catch {
        return;
      }
      if (m.t === 'pong') {
        const now = Date.now();
        const rtt = now - m.c;
        if (rtt <= this.bestRtt * 1.5 || rtt < 150) {
          this.bestRtt = Math.min(this.bestRtt, rtt);
          this.offset = m.s - (m.c + rtt / 2);
        }
        return;
      }
      if (m.t === 'state' && this.bestRtt === Infinity) this.offset = m.room.now - Date.now();
      this.onMsg(m);
    };
    ws.onclose = (ev) => {
      clearInterval(this.pingTimer);
      if (this.ws !== ws) return;
      this.setStatus('closed');
      if (ev.code === 4004 || ev.code === 4001 || ev.code === 4000) {
        this.stopped = true;
        return;
      }
      const wait = Math.min(5000, 500 * 2 ** this.retry++);
      setTimeout(() => this.open(), wait);
    };
    ws.onerror = () => ws.close();
  }

  private ping() {
    this.send({ t: 'ping', c: Date.now() });
  }

  private setStatus(s: Status) {
    this.status = s;
    this.onStatus(s);
  }

  send(m: ClientMsg) {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(m));
      return true;
    }
    return false;
  }

  close() {
    this.stopped = true;
    this.ws?.close();
  }
}

export function deviceId(): string {
  let id = localStorage.getItem('bp-device');
  if (!id) {
    id = Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
    localStorage.setItem('bp-device', id);
  }
  return id;
}

export const $ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) =>
  root.querySelector(sel) as T;

export function h(html: string): HTMLElement {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild as HTMLElement;
}

export function esc(s: unknown): string {
  return String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

export function won(n: number) {
  return `${n.toLocaleString('ko-KR')}원`;
}

export function mmss(ms: number) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export async function keepAwake() {
  try {
    await (navigator as Navigator & { wakeLock?: { request(t: string): Promise<unknown> } }).wakeLock?.request('screen');
  } catch {
    /* 지원 안 함 */
  }
}

export async function fullscreenLandscape() {
  try {
    if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
    await (screen.orientation as ScreenOrientation & { lock?(o: string): Promise<void> }).lock?.('landscape');
  } catch {
    /* 지원 안 함 */
  }
}
