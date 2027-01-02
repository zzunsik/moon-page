import { SvelteSet } from 'svelte/reactivity';

/** 떠 있는 대화 상자. */
const shown = new SvelteSet<HTMLDialogElement>();

/** 떠 있는 대화 상자가 있는지. 이펙트에서 읽으면 뜨고 닫힐 때 다시 돈다. */
export const isModalOpen = (): boolean => shown.size > 0;

/** 떠 있는 것이 모두 없어지면 할 일. */
let waiting: (() => void)[] = [];

/**
 * 떠 있는 대화 상자가 모두 없어진 뒤에 `run`을 부른다. 없으면 바로 부른다. 대화 상자 뒤의 화면은 초점을 받지 못하므로
 * 초점을 옮길 때 쓴다. close 이벤트를 기다리면 닫히지 않은 채 치워진 대화 상자를 놓친다(#289).
 */
export function afterModals(run: () => void): void {
  if (shown.size === 0) run();
  else waiting.push(run);
}

/** 초점이 사라졌으면 `element`로 옮긴다. 그사이 다른 곳으로 옮긴 초점은 빼앗지 않는다. */
export function restoreFocus(element: HTMLElement | null | undefined): void {
  if (document.activeElement === document.body) element?.focus();
}

/**
 * 대화 상자를 띄우고, 하나라도 떠 있는 동안 뒤의 문서가 키와 휠에 스크롤되지 않게 한다(#234). 모든 대화 상자가 이것으로
 * 뜬다. 돌려주는 함수는 대화 상자가 화면에서 없어질 때 부른다. 닫히지 않은 채 화면째 바뀌기도 한다.
 *
 * 초점을 가두고, Esc로 닫고, 닫으면 초점을 연 곳으로 돌려주는 일은 브라우저의 `showModal`이 한다. 닫히지 않은 채
 * 치워지면 브라우저가 초점을 돌려주지 않으므로 여기서 한다. 끝에서 누른 Tab은
 * 문서를 떠났다가 웹뷰가 곧바로 대화 상자로 돌려보내므로 여기서 다루지 않는다(#203).
 */
export function showModal(dialog: HTMLDialogElement): () => void {
  if (shown.size === 0) lockScroll();
  shown.add(dialog);
  const opener = document.activeElement as HTMLElement | null;
  dialog.showModal();

  const gone = () => {
    if (!shown.delete(dialog) || shown.size > 0) return;
    delete document.documentElement.dataset.modal;
    const runs = waiting;
    waiting = [];
    for (const run of runs) run();
  };
  dialog.addEventListener('close', gone, { once: true });
  return () => {
    if (shown.has(dialog)) waiting.push(() => restoreFocus(opener));
    gone();
  };
}

/** 문서의 스크롤을 막는다(app.css). 스크롤 막대가 있었으면 그 자리를 남겨 뒤 화면이 옆으로 밀리지 않게 한다. */
function lockScroll() {
  const { dataset, clientWidth } = document.documentElement;
  dataset.modal = window.innerWidth > clientWidth ? 'gutter' : '';
}
