// 서버(Worker)와 화면(브라우저)이 함께 쓰는 자료 모양

export type Phase = 'lobby' | 'collect' | 'countdown' | 'business' | 'ended';
export type Mode = 'basic' | 'learn';
export type LevelSetting = 1 | 2 | 3 | 'auto';
export type Ing = 'batter' | 'redbean' | 'cream' | 'cheese';
export type Flavor = 'redbean' | 'cream' | 'cheese';

export interface Settings {
  mode: Mode;
  minutes: 2 | 3 | 5;
  level: LevelSetting;
  swap: 0 | 60 | 30; // 교대 알림 간격(초), 0 = 끄기
  collectMin: 1 | 2 | 3; // 학습용: 재료 모으기 시간(분)
  askGuests: 0 | 1 | 2; // 문제 손님: 끄기 / 보통(3명 중 1명) / 자주(2명 중 1명)
  vip: 0 | 60 | 30; // 특별 손님 간격(초), 0 = 끄기
}

export const DEFAULT_SETTINGS: Settings = {
  mode: 'learn',
  minutes: 3,
  level: 'auto',
  swap: 60,
  collectMin: 2,
  askGuests: 1,
  vip: 60,
};

export type Stock = Record<Ing, number>;
export const EMPTY_STOCK: Stock = { batter: 0, redbean: 0, cream: 0, cheese: 0 };

export const ING_NAME: Record<Ing, string> = {
  batter: '반죽',
  redbean: '팥',
  cream: '슈크림',
  cheese: '피자 치즈',
};
export const FLAVOR_NAME: Record<Flavor, string> = {
  redbean: '팥',
  cream: '슈크림',
  cheese: '피자 치즈',
};
/** 정답 1개당 받는 재료 묶음 크기 */
export const BUNDLE: Record<Ing, number> = { batter: 4, redbean: 3, cream: 3, cheese: 2 };
export const PRICE: Record<Flavor, number> = { redbean: 1000, cream: 1200, cheese: 1500 };

/** 재료가 이만큼 이하면 '재료 바닥': 맞히면 두 배 */
export const LOW_STOCK = 2;
export const ASK_TIP = 300;
export const VIP_SECONDS = 20;
export const ITEM_SLOTS = 3;

export type ItemKind = 'flipper' | 'ice' | 'candy' | 'golden' | 'bigbatter';
export const ITEM_NAME: Record<ItemKind, string> = {
  flipper: '자동 뒤집개',
  ice: '얼음 시계',
  candy: '사탕',
  golden: '황금 반죽',
  bigbatter: '큰 반죽통',
};
export const ITEM_HOW: Record<ItemKind, string> = {
  flipper: '틀 위에 놓으면 완성까지 알아서 뒤집어요',
  ice: '틀 쪽에 놓으면 10초 동안 안 타요',
  candy: '손님에게 주면 기다림 막대가 가득 차요',
  golden: '빈 틀에 부으면 그 붕어빵 값이 두 배',
  bigbatter: '반죽 +6, 바로 창고로',
};
export interface Item {
  uid: string;
  kind: ItemKind;
}

/** 난이도 설정에서 쓸 수 있는 재료 (점점 어렵게는 3단계까지 모두) */
export function ingsFor(level: LevelSetting): Ing[] {
  const top = level === 'auto' ? 3 : level;
  const list: Ing[] = ['batter', 'redbean'];
  if (top >= 2) list.push('cream');
  if (top >= 3) list.push('cheese');
  return list;
}

export interface TeamView {
  team: number;
  shop: string;
  tab: 'none' | 'on' | 'off'; // 굽기 탭 연결 상태
  members: { nick: string; on: boolean }[];
}

export interface Live {
  sales: number;
  sold: number;
  burnt: number;
  happy: number;
  correct: number;
  answered: number;
  /** 최근에 판 맛(r=팥, c=슈크림, z=피자 치즈), TV 영수증 줄 */
  recent?: string;
}
export const EMPTY_LIVE: Live = { sales: 0, sold: 0, burnt: 0, happy: 0, correct: 0, answered: 0 };

export interface RoomView {
  code: string;
  phase: Phase;
  settings: Settings;
  round: number;
  phaseStart: number;
  phaseEnd: number;
  /** 영업 시작 시각(카운트다운이 끝나는 시각) */
  businessStart: number;
  teams: TeamView[];
  live: Record<number, Live>;
  stock: Record<number, Stock>;
  /** 굽기 탭이 보낸 '재료 쓰기' 중 서버가 처리한 마지막 번호 */
  useSeq: Record<number, number>;
  questionSet: { name: string; count: number; hard: number } | null;
  /** 모둠별 아이템 칸(최대 3개) */
  items: Record<number, Item[]>;
  /** TV에 잠깐 띄울 최근 아이템 획득 */
  itemFlash: Record<number, { kind: ItemKind; at: number }>;
  now: number;
}

/** 손님 문제(문제 손님·왕관 손님) — 재료 담당 기기로 내려보냄 */
export interface AskOut {
  id: string;
  kind: 'q' | 'vip';
  q: QuestionOut;
  until: number; // 왕관 손님은 떠나는 시각, 문제 손님은 0
  tried: boolean; // 내가 이미 풀었는지(왕관 손님은 한 사람당 한 번)
}

/** 마감 후 복습: 문제별 기록(모둠 단위) */
export interface ReportRow {
  qid: string;
  text: string;
  answer: string;
  explain: string;
  team: number;
  n: number;
  ok: number;
  wrong: Record<string, number>;
}

/** 기기로 내려보내는 문제(정답 없음) */
export interface QuestionOut {
  id: string;
  type: 'choice' | 'short';
  text: string;
  choices?: string[];
  again?: boolean; // 틀렸던 문제가 다시 나옴
}

/** 서버에 저장하는 문제(정답 포함) */
export interface Question {
  id: string;
  type: 'choice' | 'short';
  text: string;
  choices: string[]; // 객관식 보기 4개, 단답은 []
  answer: number | string[]; // 객관식은 0~3, 단답은 인정하는 답 목록
  explain: string;
  hard: boolean;
}

export type ClientMsg =
  | { t: 'hello'; role: 'tv' }
  | { t: 'hello'; role: 'tab'; team: number; shop: string; device: string }
  | { t: 'hello'; role: 'member'; team: number; nick: string; device: string }
  | { t: 'ping'; c: number }
  // TV
  | { t: 'settings'; settings: Settings }
  | { t: 'questions'; name: string; list: Question[] }
  | { t: 'start' }
  | { t: 'again' }
  | { t: 'lobby' }
  // 굽기 탭
  | { t: 'live'; round: number; sales: number; sold: number; burnt: number; happy: number; recent?: string }
  | { t: 'use'; ing: Ing; seq: number }
  | { t: 'ask'; id: string; kind: 'q' | 'vip' }
  | { t: 'askCancel'; id: string }
  | { t: 'useItem'; uid: string }
  // 재료 담당
  | { t: 'next' }
  | { t: 'skip'; qid: string }
  | { t: 'answer'; qid: string; value: number | string; ing: Ing }
  | { t: 'askAnswer'; id: string; value: number | string }
  // TV
  | { t: 'report' };

export type ServerMsg =
  | { t: 'state'; room: RoomView }
  | { t: 'welcome'; role: 'tv' | 'tab' | 'member'; team?: number }
  | { t: 'reject'; reason: string }
  | { t: 'pong'; c: number; s: number }
  | { t: 'q'; q: QuestionOut }
  | { t: 'noq'; reason: string }
  | {
      t: 'result';
      qid: string;
      ok: boolean;
      ing: Ing;
      add: number;
      bonus: number;
      streak: number;
      answer: string;
      explain: string;
      rush?: boolean; // 재료 바닥이라 두 배
    }
  | { t: 'lock'; until: number }
  | { t: 'me'; solved: number; correct: number; wrong: { text: string; answer: string; explain: string }[] }
  | { t: 'useFail'; ing: Ing; seq: number }
  // 굽기 탭: 손님 문제가 끝남(ok=맞힘, 아니면 틀림·아무도 없음·시간 끝)
  | { t: 'askDone'; id: string; ok: boolean; by?: string; item?: ItemKind; overflow?: boolean; reason?: string }
  // 재료 담당: 우리 모둠의 열린 손님 문제 목록, 내 손님 문제 채점
  | { t: 'asks'; list: AskOut[] }
  | { t: 'askResult'; id: string; ok: boolean; answer: string; explain: string; closed: boolean; next: boolean; item?: ItemKind }
  // TV: 마감 후 복습 자료
  | { t: 'report'; round: number; rows: ReportRow[] };
