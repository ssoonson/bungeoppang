import type { Question } from './types';

/** 따옴표를 지원하는 간단한 CSV 읽기 */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let q = false;
  text = text.replace(/^﻿/, '');
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else q = false;
      } else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

export interface ParseResult {
  questions: Question[];
  errors: string[]; // "7번 줄: 정답 칸이 비었어요"
}

const HEADER_HINT = ['유형', '문제'];

/**
 * 표(행 배열)를 문제 목록으로 바꿉니다.
 * 열: 유형, 문제, 보기1~4, 정답, 해설, 난이도
 */
export function rowsToQuestions(rows: string[][]): ParseResult {
  const questions: Question[] = [];
  const errors: string[] = [];
  rows.forEach((raw, idx) => {
    const line = idx + 1;
    const r = raw.map((c) => String(c ?? '').trim());
    if (idx === 0 && HEADER_HINT.every((h, i) => r[i]?.includes(h))) return;
    const [type0, text, c1, c2, c3, c4, ans, explain, diff] = r;
    const type = type0.replace(/\s/g, '');
    if (!text) return errors.push(`${line}번 줄: 문제 칸이 비었어요`);
    if (!ans) return errors.push(`${line}번 줄: 정답 칸이 비었어요`);
    const hard = (diff || '').includes('어려');
    const base = { id: `q${questions.length + 1}`, text: text.slice(0, 200), explain: (explain || '').slice(0, 200), hard };
    if (type === '객관식') {
      const choices = [c1, c2, c3, c4];
      if (choices.some((c) => !c)) return errors.push(`${line}번 줄: 객관식은 보기 4개를 모두 적어야 해요`);
      const n = Number(ans.replace(/[^0-9]/g, ''));
      if (!(n >= 1 && n <= 4)) return errors.push(`${line}번 줄: 객관식 정답은 1~4 중 번호로 적어요`);
      questions.push({ ...base, type: 'choice', choices: choices.map((c) => c.slice(0, 80)), answer: n - 1 });
    } else if (type === '단답' || type === '단답형') {
      const answers = ans.split('/').map((a) => a.trim()).filter(Boolean);
      if (!answers.length) return errors.push(`${line}번 줄: 정답 칸이 비었어요`);
      questions.push({ ...base, type: 'short', choices: [], answer: answers.map((a) => a.slice(0, 60)) });
    } else {
      errors.push(`${line}번 줄: 유형은 '객관식' 또는 '단답'으로 적어요`);
    }
  });
  return { questions, errors };
}

/** 단답 비교용: 띄어쓰기·문장부호 빼고, 영문은 소문자로 */
export function normalizeAnswer(s: string): string {
  return s
    .normalize('NFC')
    .toLowerCase()
    .replace(/[\s.,!?·~'"`()\[\]{}<>:;\-_/\\]/g, '');
}

export function answerText(q: Question): string {
  return q.type === 'choice' ? q.choices[q.answer as number] : (q.answer as string[])[0];
}

/** 서버에서 한 번 더 검사(크기·모양) */
export function sanitizeQuestions(list: unknown): Question[] {
  if (!Array.isArray(list)) return [];
  const out: Question[] = [];
  for (const x of list.slice(0, 500)) {
    const q = x as Question;
    if (!q || typeof q.text !== 'string' || !q.text) continue;
    if (q.type === 'choice') {
      if (!Array.isArray(q.choices) || q.choices.length !== 4) continue;
      const a = Number(q.answer);
      if (!(a >= 0 && a <= 3)) continue;
      out.push({
        id: `q${out.length + 1}`,
        type: 'choice',
        text: q.text.slice(0, 200),
        choices: q.choices.map((c) => String(c).slice(0, 80)),
        answer: a,
        explain: String(q.explain || '').slice(0, 200),
        hard: !!q.hard,
      });
    } else if (q.type === 'short') {
      const ans = Array.isArray(q.answer) ? q.answer.map((s) => String(s).slice(0, 60)).filter(Boolean) : [];
      if (!ans.length) continue;
      out.push({
        id: `q${out.length + 1}`,
        type: 'short',
        text: q.text.slice(0, 200),
        choices: [],
        answer: ans.slice(0, 10),
        explain: String(q.explain || '').slice(0, 200),
        hard: !!q.hard,
      });
    }
  }
  return out;
}
