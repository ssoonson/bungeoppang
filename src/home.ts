import './fonts';
import './style.css';
import { icon } from './icons';

const room = new URLSearchParams(location.search).get('room');
const code = room && /^\d{4}$/.test(room) ? room : '';
const q = code ? `?room=${code}` : '';

const roles = [
  { href: '/tv.html', ic: 'tv', name: '교실 TV', who: '선생님 노트북 · 방 열기', hide: !!code },
  { href: `/tab.html${q}`, ic: 'tablet', name: '굽기 탭', who: '모둠 태블릿 1대 · 카메라로 굽기' },
  { href: `/member.html${q}`, ic: 'pencil', name: '재료 담당', who: '내 기기 · 문제 풀어 재료 모으기' },
];
document.getElementById('roles')!.innerHTML = roles
  .filter((r) => !r.hide)
  .map(
    (r) => `<a class="role tag" href="${r.href}">
      <span class="who">${icon(r.ic, 40)}</span>
      <span><b>${r.name}</b><small>${r.who}</small></span>
      <span class="go" aria-hidden="true">들어<br>가기</span></a>`,
  )
  .join('');

document.getElementById('slips')!.innerHTML = [
  { href: '/tab.html?practice=1', ic: 'play', t: 'TV 없이 연습' },
  { href: '/tab.html?test=1', ic: 'hand', t: '손동작 시험' },
  { href: '/guide.html', ic: 'book', t: '선생님용 설명서' },
]
  .map((s) => `<a class="slip" href="${s.href}">${icon(s.ic, 22)}${s.t}</a>`)
  .join('');

if (code) {
  document.getElementById('roomNote')!.textContent = `방 ${code}에 들어가요. 모둠 태블릿이면 굽기 탭, 내 기기면 재료 담당!`;
}
