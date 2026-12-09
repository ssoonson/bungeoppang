// 글꼴은 앱과 함께 배포합니다(외부 글꼴 서버를 쓰지 않음).
import '@fontsource/jua';
import '@fontsource/gowun-dodum';
import '@fontsource/nanum-gothic-coding/700.css';

/** 캔버스에 그리기 전에 글꼴이 준비되었는지 기다립니다. */
export function fontsReady(): Promise<unknown> {
  const f = document.fonts;
  return Promise.all([
    f.load('40px Jua', '붕어빵 타이쿤 0123456789원'),
    f.load('20px "Gowun Dodum"', '손님 주문'),
    f.load('bold 20px "Nanum Gothic Coding"', '0123456789,원'),
  ]).catch(() => undefined);
}
