# 붕어빵 타이쿤

모둠원 한 명이 갤럭시탭 카메라 앞에서 손동작으로 붕어빵을 굽고, 나머지 모둠원은 각자 기기로 정리 문제를 풀어 재료를 모으는 교실 게임입니다. 교실 TV에는 모둠별 매출 순위가 실시간으로 뜹니다.

학습용 문서 '다음 단계'의 1~5단계가 모두 들어 있습니다(6단계는 교실 시험).

- 1단계(기본 게임): 손동작 시험, 틀 8단계, 가게 전체(손님·주문·팁·난이도), TV 대기실·순위·마감, TV 없이 연습, 두 손으로 굽기
- 2단계(학습용): 문제 불러오기(내장 문제·구글 시트·CSV·엑셀), 재료 담당 기기 화면, 재료 모으기
- 3단계: 영업 중 재료 창고 연동, 재료 바닥 알림과 급구 2배
- 4단계: 문제 손님(주문이 가려진 손님), 왕관 손님(아이템 상자), 아이템 5종(자동 뒤집개·얼음 시계·사탕·황금 반죽·큰 반죽통)
- 5단계: TV 마감 화면 세 장(최종 순위 → 우리 반 정답률 → 많이 틀린 문제 다시 보기), 결과 CSV 내려받기

## 화면

| 주소 | 누가 | 하는 일 |
| --- | --- | --- |
| `/` | 모두 | 첫 화면(QR로 들어오면 방 번호가 자동으로 들어감) |
| `/tv.html` | 선생님 노트북 | 방 열기, 문제 불러오기, 설정, 순위, 마감 |
| `/tab.html` | 모둠 탭 | 카메라 손동작으로 굽기(터치도 됨) |
| `/member.html` | 학생 기기 | 재료 고르기 → 문제 → 결과 |
| `/tab.html?practice=1` | 탭 1대 | TV 없이 2분 연습 |
| `/tab.html?test=1` | 탭 1대 | 손동작 시험 |
| `/guide.html` | 선생님 | 설명서 |

## 구조

- 화면: Vite + TypeScript(프레임워크 없음), 게임은 Canvas 2D
- 손 인식: MediaPipe HandLandmarker를 탭 브라우저 안에서 실행(`public/mediapipe`에 모델과 wasm을 함께 배포)
- 서버: Cloudflare Workers + Durable Objects. 방 하나가 Durable Object 하나이고, 모든 기기는 WebSocket으로 연결
  - 재료 창고·먼저 맞힌 사람 판정이 한 곳에서 순서대로 처리되어 트랜잭션이 필요 없음
  - 정답은 서버에만 있고 채점도 서버에서 함(학생 기기로 정답이 내려가지 않음)
  - 방은 12시간 뒤 알람으로 지움
- 그림: Canva로 그린 뒤 배경을 지운 PNG(`public/art`)

```
worker/index.ts        Worker 진입점 + Room(Durable Object)
src/shared/            서버와 화면이 함께 쓰는 자료형, 문제 양식 읽기, 내장 문제
src/tab/               굽기 탭: hands.ts(손 인식), game.ts(게임), main.ts(화면 흐름)
src/tv.ts              교실 TV
src/member.ts          재료 담당
```

## 내 컴퓨터에서 실행

```bash
npm install
```

```bash
npm run dev
```

`http://localhost:8787`을 엽니다. 카메라는 `localhost`나 `https`에서만 켜지므로, 태블릿으로 시험하려면 배포한 주소를 쓰세요.

## Cloudflare에 배포

무료 요금제로 됩니다(Durable Objects는 SQLite 방식으로 설정되어 있음).

```bash
npx wrangler login
```

```bash
npm run deploy
```

배포가 끝나면 `https://bungeoppang.<내 계정>.workers.dev` 주소가 나옵니다.

GitHub에 올릴 때마다 자동으로 배포하려면 Cloudflare 대시보드 → Workers & Pages → 만들기 → **Git 저장소 가져오기**에서 이 저장소를 고르고, 빌드 명령 `npm run build`, 배포 명령 `npx wrangler deploy`로 둡니다.

### 무료 요금제 한도

- Workers 요청 하루 10만 건, Durable Objects 요청도 하루 10만 건(WebSocket으로 받는 메시지는 20개를 1건으로 셈)
- 기기는 판매·재료 사용·정답처럼 일이 생길 때만 메시지를 보내서, 한 반 한 판(약 30대, 10분)에 수천 건 수준입니다

## 문제 양식

`유형, 문제, 보기1, 보기2, 보기3, 보기4, 정답, 해설, 난이도` 9개 열. 예시는 `public/sample.csv`에 있습니다.
