import { SvelteSet } from 'svelte/reactivity';

/** 떠 있는 대화 상자. */
const shown = new SvelteSet<HTMLDialogElement>();

/** 떠 있는 대화 상자가 있는지. 이펙트에서 읽으면 뜨고 닫힐 때 다시 돈다. */
export const isModalOpen = (): boolean => shown.size > 0;

/**
 * 대화 상자를 띄우고, 하나라도 떠 있는 동안 뒤의 문서가 키와 휠에 스크롤되지 않게 한다(#234). 모든 대화 상자가 이것으로
 * 뜬다. 돌려주는 함수는 대화 상자가 화면에서 없어질 때 부른다. 닫히지 않은 채 화면째 바뀌기도 한다.
 *
 * 초점을 가두고, Esc로 닫고, 닫으면 초점을 연 곳으로 돌려주는 일은 브라우저의 `showModal`이 한다. 끝에서 누른 Tab은
 * 문서를 떠났다가 웹뷰가 곧바로 대화 상자로 돌려보내므로 여기서 다루지 않는다(#203).
 */
export function showModal(dialog: HTMLDialogElement): () => void {
  if (shown.size === 0) lockScroll();
  shown.add(dialog);
  dialog.showModal();

  const gone = () => {
    if (shown.delete(dialog) && shown.size === 0) delete document.documentElement.dataset.modal;
  };
  dialog.addEventListener('close', gone, { once: true });
  return gone;
}

/** 문서의 스크롤을 막는다(app.css). 스크롤 막대가 있었으면 그 자리를 남겨 뒤 화면이 옆으로 밀리지 않게 한다. */
function lockScroll() {
  const { dataset, clientWidth } = document.documentElement;
  dataset.modal = window.innerWidth > clientWidth ? 'gutter' : '';
}
