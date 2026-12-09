// 손 인식 wasm을 설치된 @mediapipe/tasks-vision과 같은 버전으로 public에 복사합니다.
import { copyFileSync, mkdirSync } from 'node:fs';
const from = 'node_modules/@mediapipe/tasks-vision/wasm/';
const to = 'public/mediapipe/';
mkdirSync(to, { recursive: true });
for (const f of ['vision_wasm_internal.js', 'vision_wasm_internal.wasm']) copyFileSync(from + f, to + f);
