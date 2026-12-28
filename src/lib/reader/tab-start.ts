/**
 * 초점이 `body`에 있을 때 다음 Tab이 시작하는 자리. 브라우저는 마지막에 초점을 받았거나 누른 요소를 기억하고,
 * 그 요소가 사라지면 있던 자리를 기억한다. 물어볼 방법이 없어 같은 규칙으로 따라간다. `Range`가 요소가 사라질 때
 * 있던 자리로 줄어드는 것도 브라우저와 같다.
 */
let start: Range | null = null;
/** 앱이 잠깐 준 초점을 따라가지 않게 한다. */
let paused = false;
/** 앱이 잠깐 준 초점 때문에 브라우저가 기억하는 자리가 `start`와 다른지. */
let lost = false;

/** 초점을 받거나 마우스로 누른 요소를 적는다. */
export function followTabStart({ target }: Event): void {
  if (paused || !(target instanceof Node)) return;
  start ??= document.createRange();
  start.selectNodeContents(target);
  lost = false;
}

/** 독자가 옮긴 것이 아닌 초점을 준다. 다음 Tab은 그 전에 시작하던 자리에서 시작한다. */
export function focusAside(element: HTMLElement): void {
  paused = true;
  element.focus({ preventScroll: true });
  paused = false;
  lost = true;
}

/**
 * Tab을 누르면 브라우저가 처리하기 전에 시작하던 자리를 되살린다. 그 자리에 초점을 주었다가 거둔다.
 *
 * 초점을 거둘 때 미리 하면 안 된다. NVDA의 읽는 곳이 그 자리로 옮겨 가거나 본문 밖으로 나가기도 한다(#212).
 */
export function restoreTabStart({ key }: KeyboardEvent): void {
  if (key !== 'Tab' || !lost || !start || document.activeElement !== document.body) return;
  if (start.collapsed) {
    // 요소가 사라진 자리다. 잠깐 둔 요소에 초점을 주었다가 지운다.
    const mark = document.createElement('span');
    mark.tabIndex = -1;
    start.insertNode(mark);
    focusAside(mark);
    mark.remove();
  } else {
    const at = start.startContainer as HTMLElement;
    const tabindex = at.getAttribute('tabindex');
    if (tabindex === null) at.tabIndex = -1;
    focusAside(at);
    at.blur();
    if (tabindex === null) at.removeAttribute('tabindex');
  }
  lost = false;
}
