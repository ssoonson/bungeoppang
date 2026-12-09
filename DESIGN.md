---
name: 붕어빵 타이쿤
description: 붕어빵 봉투 · 영수증 · 도장. 가게의 종이 물건이 곧 게임판, 순위표, 문제지인 교실 게임.
colors:
  red: "#d42a2f"
  red-dk: "#9f1a1f"
  note: "#ffd94a"
  kraft: "#c18b55"
  kraft-lt: "#d6a873"
  kraft-dk: "#8e5a2d"
  kraft-deep: "#5a3518"
  ink: "#1d130b"
  ink-soft: "#4a3220"
  paper: "#fbf9f2"
  paper-line: "#e6dfcd"
  thermal: "#3b3833"
typography:
  display:
    fontFamily: "Jua, 'Gowun Dodum', sans-serif"
    fontSize: "clamp(2.4rem, 4.6vw, 4.4rem)"
    fontWeight: 400
    lineHeight: 0.95
    letterSpacing: "-0.01em"
  headline:
    fontFamily: "Jua, 'Gowun Dodum', sans-serif"
    fontSize: "2.4rem"
    fontWeight: 400
    lineHeight: 1.15
    letterSpacing: "-0.01em"
  title:
    fontFamily: "Jua, 'Gowun Dodum', sans-serif"
    fontSize: "1.7rem"
    fontWeight: 400
    lineHeight: 1.45
  body:
    fontFamily: "'Gowun Dodum', Jua, sans-serif"
    fontSize: "20px"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Jua, 'Gowun Dodum', sans-serif"
    fontSize: "1.05rem"
    fontWeight: 400
    lineHeight: 1
  number:
    fontFamily: "'Nanum Gothic Coding', ui-monospace, monospace"
    fontSize: "1.9em"
    fontWeight: 700
    lineHeight: 1.1
    letterSpacing: "-0.02em"
    fontFeature: "tnum"
rounded:
  tape: "3px"
  sm: "8px"
  field: "10px"
  md: "14px"
  lg: "16px"
  xl: "22px"
  round: "50%"
spacing:
  xs: "8px"
  sm: "12px"
  md: "18px"
  lg: "24px"
components:
  button-stamp:
    backgroundColor: "{colors.red}"
    textColor: "#ffffff"
    typography: "{typography.label}"
    rounded: "{rounded.lg}"
    padding: "0.75em 1.3em"
    height: "58px"
  button-stamp-hover:
    backgroundColor: "#e03036"
  button-stamp-disabled:
    backgroundColor: "{colors.kraft-dk}"
    textColor: "#ffffff"
  button-stamp-big:
    backgroundColor: "{colors.red}"
    textColor: "#ffffff"
    rounded: "{rounded.xl}"
    padding: "0.6em 1.4em"
    height: "84px"
  button-stamp-line:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.red}"
    rounded: "{rounded.lg}"
    padding: "0.75em 1.3em"
  button-stamp-sm:
    rounded: "{rounded.md}"
    padding: "0.5em 1em"
    height: "46px"
  option-chip:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    rounded: "{rounded.field}"
    padding: "9px 13px"
  option-chip-selected:
    backgroundColor: "{colors.red}"
    textColor: "#ffffff"
  answer-choice:
    backgroundColor: "#ffffff"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: "14px 16px"
    height: "66px"
  write-field:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    typography: "{typography.headline}"
    rounded: "{rounded.field}"
    padding: "10px 16px 8px"
  receipt:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.thermal}"
    padding: "28px 22px"
  order-note:
    backgroundColor: "{colors.note}"
    textColor: "{colors.ink}"
    rounded: "{rounded.tape}"
    padding: "22px 22px 18px"
  price-tag:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
  ink-chip:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.note}"
    rounded: "{rounded.sm}"
    padding: "5px 12px"
---

# Design System: 붕어빵 타이쿤

## Overview

**Creative North Star: "붕어빵 봉투 · 영수증 · 도장"**

화면은 붕어빵 가게 계산대 위에 놓인 종이 물건들이다. 바탕은 언제나 진한 크라프트 봉투 종이(그레인과 섬유 결)이고, 그 위에 검은 굵은 매직 손글씨로 이름과 지시를 쓴다. 누를 수 있는 것과 맞힌 것에는 빨간 고무 도장이 찍히고, 숫자와 기록은 톱니 가장자리 흰 감열지 영수증에 모노 숫자로 인쇄되며, 주문과 알림은 테이프로 붙인 노란 포스트잇 쪽지에 적힌다. 웹페이지의 카드 목록, 크림색 단색 배경, 관리 화면 같은 표 구성은 이 세계에 없다.

밀도는 교실 기준이다. 굽기 탭은 1~1.5m 거리, TV는 교실 반대편에서 읽혀야 하므로 글씨와 목표물이 크고(본문 20px, 버튼 최소 58px, 정답 선택지 최소 66px) 말은 짧다. 종이 물건은 살짝 기울어져(-3deg에서 2deg 사이) 손으로 붙인 느낌을 내고, 종이가 바닥에서 조금 뜬 부드러운 갈색 그림자로만 깊이를 만든다.

움직임은 두 가지 서명을 중심으로 돈다. 정답·판매 때 빨간 도장이 크게 내려와 살짝 기울며 '쾅' 찍히는 모션, 그리고 영수증 띠가 한 줄씩 인쇄되며 길어지는 모션. 곧 바뀔 상태(뒤집기 직전)는 노란 점선 깜빡임으로 미리 알린다.

**Key Characteristics:**
- 크라프트 봉투 종이가 모든 화면의 바탕(그레인 + 섬유 결 + 가장자리 그늘).
- 검은 매직(Jua)이 제목·지시·라벨, 부드러운 손글씨 고딕(Gowun Dodum)이 긴 문장, 모노(Nanum Gothic Coding 700)가 숫자.
- 빨간 도장 잉크는 누를 것·정답·판매에만, 잉크 빈 자국(스펙클 마스크)과 함께.
- 흰 감열지 영수증(톱니 가장자리)이 기록·순위·참가 양식의 그릇.
- 노란 포스트잇(테이프 한 조각)이 주문·알림·남은 시간.
- 봉투 접는 선(점선)과 영수증 톱니가 곧 레이아웃의 구역 나눔.
- 직접 그린 SVG 아이콘 한 벌(24칸, 2.3 선 굵기, 둥근 끝).

## Colors

크라프트 갈색 종이 위에 검정 매직, 빨간 도장, 흰 감열지, 노란 쪽지 네 가지 물질 색만 올라가는 팔레트다.

### Primary
- **도장 잉크 빨강** (`red`): 누를 수 있는 것(도장 버튼, 선택된 모둠 번호·옵션, 역할 표의 "들어가기" 도장)과 정답·판매(참 잘했어요 도장, 캔버스의 +1,000원 도장, 매출 숫자가 튈 때)에만. 언제나 흰 테두리 링 또는 잉크 빈 자국과 함께 쓴다.
- **마른 도장 잉크** (`red-dk`): 노란 쪽지 위 오류 문장의 글자색. 면으로 칠하지 않는다.

### Secondary
- **형광 포스트잇 노랑** (`note`): 주문 쪽지, 남은 시간 시계, 배너("영업 시작!"), 질문 태그, 보너스, 오답 해설의 정답 형광펜 줄, 캔버스의 "곧 뒤집기" 점선 예고. 마지막 순간에는 노랑과 검정이 자리를 바꿔(검정 바탕 노란 글씨) 경고가 된다.

### Neutral
- **봉투 크라프트** (`kraft`): 모든 화면의 바탕 종이. 그레인·섬유 SVG 노이즈와 함께만 쓴다.
- **밝은 크라프트** (`kraft-lt`): 캔버스 손님 기다림 막대의 중간 구간.
- **접힌 윗단 크라프트** (`kraft-dk`): 봉투 입구 톱니 띠, 꺼진 도장 버튼, 스크롤바, `index.html`의 theme-color.
- **봉투 그늘 갈색** (`kraft-deep`): 첫 화면과 굽기 탭 바깥 여백(봉투 뒤 책상), 점선 쪽지 테두리, 보조 안내 글자.
- **매직 검정** (`ink`): 모든 손글씨, 굵은 테두리, 검은 딱지(가게 이름, 단계, 순위 원), 포커스 링.
- **번진 매직** (`ink-soft`): 보조 설명, 개수, 작은 설명 줄.
- **감열지 흰색** (`paper`): 영수증, 가격표, 문제지, 글쓰기 칸, 재료 통.
- **감열지 괘선** (`paper-line`): 영수증·설명서 안의 점선 구분.
- **감열 인쇄 회색** (`thermal`): 영수증 본문 글자(제목과 합계는 `ink`).

### Named Rules
**The Stamp Ink Rule.** 빨간 면과 빨간 도장은 누를 수 있는 것, 정답, 판매에만 찍는다. 문제지의 빨간 여백선과 문제 번호는 공책 종이에 원래 인쇄된 빨강이라 허용하지만, 그 밖의 장식·제목·상태 표시에는 빨강을 쓰지 않는다.

**The Four Materials Rule.** 새 색은 만들지 않는다. 바탕은 크라프트, 글씨는 매직 검정, 기록은 감열지 흰색, 알림은 포스트잇 노랑, 행동은 도장 빨강. 이 다섯 역할 밖의 색이 필요하면 그건 새 물건을 만들고 있는 것이다.

**The Swap-to-Warn Rule.** 시간이 거의 다 되면 노란 바탕 검은 글씨가 검은 바탕 노란 글씨로 뒤집힌다(색만이 아니라 깜빡임·크기 변화도 함께). 빨강으로 경고하지 않는다.

## Typography

**Display Font:** Jua (with Gowun Dodum, sans-serif)
**Body Font:** Gowun Dodum (with Jua, sans-serif)
**Label/Mono Font:** Nanum Gothic Coding 700 (with ui-monospace, monospace)

**Character:** Jua는 굵은 검정 매직으로 쓴 가게 손글씨이고, Gowun Dodum은 긴 문장을 편하게 읽히는 부드러운 고딕, Nanum Gothic Coding은 감열지 프린터가 찍은 숫자다. 세 글꼴 모두 앱과 함께 배포한다(`@fontsource`), 외부 글꼴 서버는 쓰지 않는다.

### Hierarchy
- **Display** (400, clamp(2.4rem, 4.6vw, 4.4rem), 0.95): 첫 화면 봉투에 인쇄된 "붕어빵 타이쿤". TV 큰 시계는 clamp(5rem, 9vw, 9rem), 3·2·1 카운트는 캔버스 좌표 230px에 검은 10px 외곽선.
- **Headline** (400, 2.4rem, 1.15): 종이 한 장 화면의 제목, 글쓰기 칸의 손글씨 입력(1.9rem).
- **Title** (400, 1.7rem, 1.45): 문제지 문제 문장(`word-break: keep-all`), TV 모둠 쪽지의 가게 이름(1.75rem).
- **Body** (400, 20px, 1.5; 560px 이하 18px): 설명 문장. 정답 선택지는 Gowun Dodum 700, 1.35rem.
- **Label** (400, 1.05rem, 1): 옵션, 딱지, 쪽지 탭, 칸 이름. 대문자·자간 벌리기 없음.
- **Number** (700, tabular-nums, -0.02em에서 -0.04em): 매출, 방 번호, 영수증 줄, 가격. 원(₩) 단위와 함께 영수증에만.

### Named Rules
**The Marker-Writes, Printer-Counts Rule.** 사람이 쓴 말(이름, 지시, 라벨)은 Jua 매직, 기계가 찍은 숫자(돈, 개수, 코드)는 Nanum Gothic Coding. 남은 시간처럼 손으로 쓴 쪽지 위의 숫자는 Jua에 `tabular-nums`.

**The No-Bold-Marker Rule.** Jua는 언제나 400. 굵게 하려면 크기를 키운다.

## Layout

화면마다 하나의 종이 물건이 주인공이다. 첫 화면은 뷰포트를 꽉 채운 봉투 앞면(최대 1380px, 바깥은 `kraft-deep` 책상)이고, 그 안을 두 열(로고 도장 1fr : 역할 가격표 1.1fr)로 나눈다. 참가·카메라 화면은 600px 폭 영수증 한 장, 재료 담당은 820px 폭의 문제지 한 장이 남은 높이를 채운다.

굽기 탭은 1280×800 논리 좌표로 고정하고 `--s` 배율로 화면에 맞춘다. HUD는 위쪽 84px 띠(왼쪽 검은 가게 이름 딱지, 가운데 노란 시계 쪽지, 오른쪽 아래가 톱니로 찢긴 매출 영수증)이며, 게임판 구역은 봉투 접는 점선으로 나뉜다.

TV는 머리줄(브랜드 + 단계 딱지) 아래 본문. 대기실은 0.9fr : 1.5fr 두 열, 모둠 쪽지는 4열(980px 이하 2열), 영업 순위는 모둠 수만큼의 영수증 띠가 바닥에서 위로 자라는 경주(높이 64vh, 띠 최대 320px).

리듬은 선언된 스케일이 아니라 관찰된 걸음이다: 8 · 12 · 18 · 24px가 주로 쓰이고, 큰 구역 여백은 `clamp()`로 뷰포트를 따른다. 줄바꿈은 980px(두 열 → 한 열, 역할 표가 로고 위로), 560px(본문 18px, 기울기 해제)에서 일어난다.

**The Fold-Line Grid Rule.** 구역을 나눌 때는 상자 테두리 대신 봉투 접는 점선(3px, 2·10 대시)이나 영수증 톱니·점선 괘선을 쓴다.

## Elevation & Depth

깊이는 오직 종이가 바닥에서 살짝 뜬 부드러운 갈색 그림자다. 그림자 색은 언제나 따뜻한 갈색 계열 rgba(40~60, 10~30, 0)이고, 아래로 길게 떨어지며 음수 spread로 가장자리를 좁힌다. 영수증처럼 톱니 마스크가 있는 물건은 `box-shadow` 대신 감싸는 요소에 `drop-shadow`를 준다. 평면 위 두 번째 층(쪽지 위 테이프)은 반투명 흰 조각 하나로 표현한다.

### Shadow Vocabulary
- **도장 버튼 뜸** (`0 6px 14px -4px rgba(60,20,0,.45)` + 안쪽 흰 링): 누를 수 있는 도장. 누르면 `0 2px 6px -2px`로 내려앉는다.
- **쪽지 뜸** (`0 10px 16px -10px rgba(60,25,0,.55)`): 노란 포스트잇.
- **가격표 뜸** (`0 10px 18px -10px rgba(60,25,0,.6)`): 흰 마분지 가격표, 역할 표.
- **영수증 뜸** (`filter: drop-shadow(0 8px 10px rgba(60,25,0,.35))`): 톱니 영수증.
- **문제지 뜸** (`0 16px 24px -14px rgba(40,15,0,.7)`): 재료 담당 문제지, 알림 쪽지.
- **봉투 들림** (`0 30px 60px -20px rgba(0,0,0,.6)`): 첫 화면 봉투 한 장에만.

### Named Rules
**The Paper-Lift Rule.** 그림자는 종이가 뜬 높이만 말한다. 딱딱한 오프셋 그림자, 회색·검정 중립 그림자, 빛나는 글로우는 쓰지 않는다.

## Shapes

종이를 자르고 붙인 모양이 곧 형태 언어다. 영수증은 위아래가 14px 톱니(`conic-gradient` 마스크), 봉투 입구는 22~26px 톱니, 가격표는 왼쪽이 뾰족하게 잘리고 끈 구멍이 뚫린 꼴(`clip-path`), 포스트잇은 오른쪽 아래만 말려 올라간 모서리(3px 3px 14px 3px). 도장은 원(50%) 또는 둥근 네모(14px)에 두 줄 테두리. 버튼과 칸은 16px 내외의 손으로 자른 듯한 둥근 모서리, 큰 도장 버튼은 22px.

물건들은 반듯하지 않다. 붙인 쪽지와 표는 -3deg에서 2deg 사이로 기울고, 도장은 -12deg에서 -14deg로 찍힌다. 560px 이하에서는 역할 표의 기울기를 푼다.

**The Cut-Paper Rule.** 새 그릇을 만들 땐 먼저 어떤 종이를 어떻게 잘랐는지(톱니, 접힘, 말린 모서리, 끈 구멍)를 정하고 반경은 그다음에 정한다.

## Components

### Buttons (빨간 도장 버튼)
도장을 꾹 누르는 촉감. 누를 수 있는 것의 유일한 빨간 면.
- **Shape:** 둥근 네모 도장(16px, 큰 것 22px, 작은 것 14px 이하)에 안쪽 4px 빨강 + 6.5px 흰 링 두 줄 테두리, 잉크 빈 자국 스펙클 마스크.
- **Primary:** `red` 바탕 흰 Jua 1.25rem, 최소 높이 58px(큰 것 84px/1.9rem, 작은 것 46px).
- **Hover / Active:** 호버는 한 톤 밝은 빨강. 누르면 `scale(.95) rotate(-1.5deg)`와 그림자 내려앉음(0.14s, cubic-bezier(0.25, 1, 0.5, 1)).
- **Line (덜 중요한 동작):** 감열지 흰 바탕에 3px 빨간 테두리와 빨간 글씨.
- **Disabled:** `kraft-dk` 바탕, 스펙클 없음, 흰 링 반투명.

### Chips (옵션 · 모둠 번호)
- **Style:** 투명 바탕에 2.5~3px 매직 테두리, Jua 글씨.
- **State:** 선택되면 도장으로 바뀐다(빨강 바탕, 흰 글씨, 안쪽 흰 링, -2~-3deg 기울기). 선택은 색과 기울기 두 가지로 보인다.

### Cards / Containers
카드는 없다. 대신 세 가지 종이:
- **영수증:** `paper` 바탕, `thermal` 글씨, 위아래 톱니, 안 점선 괘선, 합계는 모노 숫자. 참가 양식, 모둠 재료 현황, 마감 상장, 설명서, 영업 경주 띠.
- **노란 쪽지:** `note` 바탕, 말린 오른쪽 아래 모서리, 위쪽 가운데 반투명 테이프 한 조각(-3deg). 주문, 가격표, 대기실 모둠 칸, 참가 안내.
- **가격표:** `paper` 바탕 14px 모서리. 첫 화면 역할 표는 왼쪽이 뾰족하고 끈 구멍이 있다.

### Inputs / Fields
- **Style:** 감열지 위에 매직으로 적는 칸. `paper` 바탕, 위쪽만 둥근(10px) 모서리, 아래 4px 매직 밑줄, 입력 글씨는 Jua 1.9rem.
- **Focus:** 밑줄이 빨강으로 바뀌고 바탕이 흰색이 된다. 그 밖의 포커스는 4px 매직 검정 외곽선(offset 3px).
- **Error:** 노란 쪽지 조각 위에 `red-dk` 글씨.

### Navigation
- 첫 화면 역할 고르기는 세 장의 가격표(검은 딱지 속 노란 SVG 아이콘 + 큰 Jua 이름 + 작은 설명 + 오른쪽 빨간 원형 "들어가기" 도장). 호버·포커스 때 기울기가 풀리며 오른쪽으로 10px 밀린다(0.2s).
- 보조 길(연습, 손동작 시험, 설명서)은 봉투 아래 점선 테두리 쪽지 탭.
- 단계 표시는 검은 딱지에 노란 글씨(꺼진 상태는 노란 딱지에 검은 글씨).

### 정답 도장 (Signature)
정답·상·판매 때 찍히는 빨간 고무 도장. 원형 또는 네모 두 줄 테두리, 스펙클 잉크 빈 자국, -12deg. 등장은 `slam`: 2.6배 크기 투명에서 0.92배·-13deg·1.6px 번짐을 거쳐 1배·-12deg로 자리 잡는다(0.42s, cubic-bezier(0.2, 0.8, 0.3, 1)). 캔버스 판매 도장은 같은 곡선을 2.2배 → 0.95 → 1로 그리며 위로 30px 떠오르고 사라진다(1.4s).

### 영수증 경주 (Signature)
TV 영업 순위. 모둠마다 영수증 띠 한 줄이 바닥에서 위로 자란다(높이 0.8s, cubic-bezier(0.2, 0.8, 0.2, 1)). 새 판매 줄은 감열 프린터처럼 6단계로 끊어 인쇄된다(`printIn`, 0.5s steps(6)). 합계가 바뀌면 `bump`로 1.12배 커지며 잠깐 빨갛게 된다. 1등 순위 원은 노란 바탕에 검은 링.

### 쿠폰 도장판 · 문제지
재료 담당 화면. 문제지는 공책 종이(39px 파란 괘선 + 54px 위치 빨간 여백선, 빨간 문제 번호). 위의 쿠폰은 점선 원 칸들이 정답마다 빨간 붕어빵 도장으로 채워진다. 재료 통은 흰 가격표, 선택되면 안쪽 4px 빨간 테두리와 "받을 재료" 빨간 딱지.

## Do's and Don'ts

### Do:
- **Do** 모든 화면 바탕을 `kraft`에 그레인·섬유 노이즈를 겹친 봉투 종이로 깐다. 단색 크림·흰 배경으로 바꾸지 않는다.
- **Do** 누를 수 있는 것을 빨간 도장 버튼(흰 안쪽 링, 스펙클 마스크, 최소 58px)으로 만든다.
- **Do** 숫자 기록(매출, 개수, 방 번호)은 흰 감열지 위 Nanum Gothic Coding 700 tabular-nums로 찍는다.
- **Do** 주문·알림·남은 시간은 노란 포스트잇(`note`)에 매직 검정으로 쓰고, 마지막 순간에는 검정-노랑을 뒤집어 경고한다.
- **Do** 곧 바뀔 상태는 미리(1.2초 전) 노란 점선 깜빡임으로 예고한다.
- **Do** 그림자는 따뜻한 갈색 rgba로 아래로 떨어지는 종이 뜸만 쓴다.
- **Do** 아이콘은 `src/icons.ts`의 직접 그린 SVG 한 벌(24칸, stroke 2.3, 둥근 끝)에서 꺼내 쓰고, 새 아이콘도 같은 손으로 그린다.
- **Do** 상태는 색만이 아니라 글자로도 적는다(맛 배지 글자, "받을 재료", "없음").
- **Do** `prefers-reduced-motion`에서 모든 애니메이션과 전환을 사실상 0으로 줄인다.

### Don't:
- **Don't** 빨강을 장식, 제목, 시간 경고, 읽기만 하는 상태에 쓰지 않는다. 빨강은 누를 것·정답·판매의 도장 잉크다(노란 쪽지 위 오류 글자의 `red-dk`만 예외).
- **Don't** 웹페이지식 카드 목록, 둥근 흰 카드 그리드, 관리 화면 표로 화면을 짜지 않는다. 그릇은 영수증·쪽지·가격표·봉투 중 하나다.
- **Don't** Jua를 굵게(700) 쓰거나 대문자식 자간 벌림 라벨을 만들지 않는다.
- **Don't** 딱딱한 오프셋 그림자, 회색 중립 그림자, 글로우를 쓰지 않는다.
- **Don't** 이모지나 글꼴 기호를 아이콘 대신 쓰지 않는다.
- **Don't** 외부 글꼴 서버에서 글꼴을 불러오지 않는다.
