import { esc } from './net';
import { icon } from './icons';

export interface JoinOpts {
  root: HTMLElement;
  icon: string;
  title: string;
  lead: string;
  nameLabel: string;
  namePlaceholder: string;
  nameMax: number;
  code: string;
  team: number;
  name: string;
  err?: string;
  submit: string;
  onSubmit: (v: { code: string; team: number; name: string }) => void;
}

/** 종이 한 장에 매직으로 적는 참가 양식 */
export function joinForm(o: JoinOpts) {
  o.root.innerHTML = `
    <div class="bag-edge" aria-hidden="true"></div>
    <div class="sheet-page">
      <form class="sheet receipt receipt-shadow" id="jf" novalidate>
        <h1>${icon(o.icon, 40)}${esc(o.title)}</h1>
        <p class="lead">${esc(o.lead)}</p>
        ${o.err ? `<p class="err" role="alert">${esc(o.err)}</p>` : ''}
        <label class="field"><span>방 번호</span>
          <input id="jcode" class="write num" inputmode="numeric" maxlength="4" autocomplete="off" value="${esc(o.code)}" placeholder="0000" /></label>
        <div class="field"><span>모둠 번호</span>
          <div class="pick-grid" role="group" aria-label="모둠 번호">${[1, 2, 3, 4, 5, 6, 7, 8]
            .map((n) => `<button type="button" class="pick" data-n="${n}" aria-pressed="${n === o.team}">${n}</button>`)
            .join('')}</div></div>
        <label class="field"><span>${esc(o.nameLabel)}</span>
          <input id="jname" class="write" maxlength="${o.nameMax}" autocomplete="off" value="${esc(o.name)}" placeholder="${esc(o.namePlaceholder)}" /></label>
        <div class="actions"><button class="stamp-btn big wide" type="submit">${esc(o.submit)}</button></div>
        <a class="back" href="/">${icon('home', 22)}처음으로</a>
      </form>
    </div>`;
  let team = o.team;
  o.root.querySelectorAll<HTMLButtonElement>('.pick').forEach((b) =>
    b.addEventListener('click', () => {
      team = Number(b.dataset.n);
      o.root.querySelectorAll('.pick').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    }),
  );
  (o.root.querySelector('#jf') as HTMLFormElement).addEventListener('submit', (ev) => {
    ev.preventDefault();
    o.onSubmit({
      code: (o.root.querySelector('#jcode') as HTMLInputElement).value.trim(),
      team,
      name: (o.root.querySelector('#jname') as HTMLInputElement).value.trim(),
    });
  });
}
