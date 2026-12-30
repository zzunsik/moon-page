/**
 * 누르고 있는 Enter와 Space가 단추를 누르지 않게 한다(docs/DESIGN.md 10장).
 *
 * 화면이 바뀌면 초점이 저절로 새 단추로 간다. 앞의 것을 누른 키를 아직 누르고 있으면 되풀이된 키가 그
 * 단추까지 누른다. 새로 누른 키와 화면 읽기 프로그램의 누르기(click만 온다)는 그대로 듣는다.
 *
 * 읽기 화면은 여기서 막은 것이라도 Ctrl+Space로 바꾼 단축키면 이어서 듣는다(Reader.svelte).
 *
 * 누르고 있으면 값이 이어서 바뀌는 단추에는 `data-repeats`를 단다. 처음부터 그 단추를 누른 때만 되풀이한다.
 */
export class HeldPress {
  /** 누르기 시작한 곳. 초점이 한 번이라도 옮겨 갔으면 `null`이다. */
  #from: EventTarget | null = null;

  /** 창의 keydown을 누구보다 먼저 받는다. */
  keydown = (event: KeyboardEvent): void => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const { target } = event;
    if (!event.repeat) {
      this.#from = target;
      return;
    }
    if (target !== this.#from) this.#from = null;
    if (!(target instanceof Element) || !pressedBy(target, event.key)) return;
    if (this.#from && target.closest('[data-repeats]')) return;
    event.preventDefault();
  };
}

/** 이 키가 눌러서 무엇을 하게 하는 부품인지. 글자 칸의 Enter는 폼을 제출하고 Space는 글자다. */
function pressedBy(target: Element, key: string): boolean {
  if (!target.closest('button, a, input, select, summary')) return false;
  const typing = target.matches('input:not([type="radio"], [type="checkbox"], [type="color"])');
  return key === 'Enter' || !typing;
}
