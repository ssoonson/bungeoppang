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
}

export const DEFAULT_SETTINGS: Settings = {
  mode: 'learn',
  minutes: 3,
  level: 'auto',
  swap: 60,
  collectMin: 2,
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
  now: number;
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
  // 재료 담당
  | { t: 'next' }
  | { t: 'skip'; qid: string }
  | { t: 'answer'; qid: string; value: number | string; ing: Ing };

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
    }
  | { t: 'lock'; until: number }
  | { t: 'me'; solved: number; correct: number; wrong: { text: string; answer: string; explain: string }[] }
  | { t: 'useFail'; ing: Ing; seq: number };
