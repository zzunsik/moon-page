/**
 * 초점이 `body`에 있을 때 다음 Tab이 시작하는 자리. 브라우저는 마지막에 초점을 받았거나 누른 것을 기억한다.
 * 물어볼 방법이 없어 같은 규칙으로 따라간다. 기억한 것이 사라지면 `Range`도 브라우저처럼 있던 자리로 줄어든다.
 * `null`이면 시작할 자리가 없다. 이때 브라우저는 Tab을 문서의 처음에서, Shift+Tab을 끝에서 시작한다.
 */
let start: Range | null = null;
/** 마지막으로 누른 Tab. 그 뒤로 초점을 받은 것이 없으면 문서 밖으로 나간 것이다. */
let lastTab: KeyboardEvent | null = null;
/** 누르는 중인지. 누르기로 옮겨진 초점보다 누른 곳이 앞선다. */
let pressing = false;
/** 누르기로 초점을 받은 요소. 그 뒤에 Tab으로 받았으면 뺀다. */
const pressed = new WeakSet<Element>();
/** 앱이 잠깐 준 초점을 따라가지 않게 한다. */
let paused = false;
/** 앱이 잠깐 준 초점 때문에 브라우저가 기억하는 자리가 `start`와 다른지. */
let lost = false;

function startAt(node: Node) {
  lastTab = null;
  start ??= document.createRange();
  start.selectNodeContents(node);
  lost = false;
}

/** 초점을 받은 요소를 적는다. */
export function followFocus({ target }: FocusEvent): void {
  if (paused || !(target instanceof Element)) return;
  if (pressing) {
    pressed.add(target);
    return;
  }
  if (lastTab) pressed.delete(target);
  startAt(target);
}

/**
 * `element`의 초점이 누르기로 받은 것인지. 패널이나 대화 상자가 닫히며 돌려받은 것도 그렇다. `:focus-visible`로는
 * 알 수 없다. 누르기로 받은 초점도 키를 누르는 순간 `:focus-visible`이 된다.
 */
export const focusedByPress = (element: Element): boolean => pressed.has(element);

/** 마우스나 손가락으로 누른 곳을 적는다. */
export function followPress(event: MouseEvent): void {
  const { target, type } = event;
  if (!(target instanceof Element) || (type !== 'mousedown' && !pressedDisabled(event))) return;
  pressing = true;
  // 끌어다 놓으면 `mouseup`이 오지 않는다.
  setTimeout(endPress);
  startAt(textAt(target, event) ?? target);
}

/** 손을 떼면 부른다. 그 뒤로 옮겨진 초점은 누르기로 옮겨진 것이 아니다. */
export function endPress(): void {
  pressing = false;
}

/** 꺼진 단추에는 `mousedown`이 오지 않는데 브라우저는 누른 것으로 기억한다. */
function pressedDisabled({ target, type, pointerType }: MouseEvent & { pointerType?: string }) {
  // 손가락은 떼어야 누른 것이 된다.
  const pressed = pointerType === 'mouse' ? 'pointerdown' : 'pointerup';
  return type === pressed && (target as Element).closest(':disabled') !== null;
}

/** 글자를 눌렀으면 그 글. 브라우저가 요소가 아니라 글을 기억한다. 누른 자리는 정수라 1px 칸으로 본다. */
function textAt(target: Element, { clientX: x, clientY: y }: MouseEvent): Node | undefined {
  const range = document.createRange();
  return [...target.childNodes].find((node) => {
    if (!(node instanceof Text)) return false;
    range.selectNodeContents(node);
    return [...range.getClientRects()].some(
      ({ left, right, top, bottom }) => left < x + 1 && x < right && top < y + 1 && y < bottom,
    );
  });
}

const movesFocus = ({ key, ctrlKey, altKey, metaKey }: KeyboardEvent) =>
  key === 'Tab' && !ctrlKey && !altKey && !metaKey;

/** Tab을 적어 둔다. 초점이 옮겨 가면 `followFocus`가 지운다. */
export function followTab(event: KeyboardEvent): void {
  if (movesFocus(event)) lastTab = event;
}

/** Tab으로 문서 밖으로 나갔으면 브라우저는 자리를 잊는다. */
function forgetIfLeft() {
  if (lastTab && !lastTab.defaultPrevented) start = null;
  lastTab = null;
}

/** 독자가 옮긴 것이 아닌 초점을 준다. 다음 Tab은 그 전에 시작하던 자리에서 시작한다. */
export function focusAside(element: HTMLElement): void {
  forgetIfLeft();
  paused = true;
  element.focus({ preventScroll: true });
  paused = false;
  lost = true;
}

/** 초점을 어디에도 두지 않는다. 다음 Tab은 `element`에 초점이 있던 것처럼 시작한다. */
export function dropFocusAt(element: HTMLElement): void {
  startAt(element);
  (document.activeElement as HTMLElement).blur();
  lost = true;
}

/**
 * 키를 누를 때마다 부른다. Tab이면 브라우저가 처리하기 전에 시작하던 자리를 되살린다. 그 자리에 초점을 주었다가 거둔다.
 *
 * 초점을 거둘 때 미리 하지 않는다. 다른 요소가 초점을 받은 것이 화면 읽기 프로그램에 전해진다(#212).
 */
export function restoreTabStart(event: KeyboardEvent): void {
  // 꺼진 단추를 누르고 떼면 `mouseup`도 오지 않는다.
  endPress();
  if (!movesFocus(event) || !lost || document.activeElement !== document.body) return;
  forgetIfLeft();
  restore();
  lost = false;
}

function restore() {
  // 문서의 맨 끝에서 지운 요소는 자리를 남기지 않는다.
  if (!start) return void touchMark(document.body, null);
  const { startContainer: at, startOffset, collapsed } = start;
  if (at instanceof HTMLElement) {
    // 빈 요소의 `Range`는 사라지지 않았어도 줄어들어 있다.
    const there = !collapsed || !at.hasChildNodes();
    if (there ? touch(at) : touchMark(at, at.childNodes[startOffset] ?? null)) return;
  }
  // 글이거나, 숨기거나 꺼서 초점을 받지 못하는 요소다. 바로 앞에서 시작해도 같다.
  for (let node: Node = at; node !== document.body; node = node.parentNode!)
    if (touchMark(node.parentNode!, node)) return;
}

/** 초점을 주었다가 거둔다. 받지 못하는 요소면 `false`다. */
function touch(element: HTMLElement): boolean {
  const tabindex = element.getAttribute('tabindex');
  if (tabindex === null) element.tabIndex = -1;
  focusAside(element);
  const focused = document.activeElement === element;
  if (focused) element.blur();
  if (tabindex === null) element.removeAttribute('tabindex');
  return focused;
}

/** `before` 앞에 잠깐 둔 요소에 초점을 주었다가 지운다. */
function touchMark(parent: Node, before: Node | null): boolean {
  const mark = document.createElement('span');
  mark.tabIndex = -1;
  parent.insertBefore(mark, before);
  focusAside(mark);
  const focused = document.activeElement === mark;
  mark.remove();
  return focused;
}
