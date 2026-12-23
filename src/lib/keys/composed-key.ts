import { actionOf, type Action } from './key-map';

/** 글자 칸이 커서를 옮기거나 빈칸을 넣는 데 쓰는 키의 동작. 막으면 입력이 사라진다. */
const editing: readonly (Action | null)[] = [
  'next',
  'prev',
  'chapter_start',
  'chapter_end',
  'book_start',
  'book_end',
];

/**
 * 한글 조합을 끝낸 키가 다른 일까지 하지 않게 한다(NF-ENV-06, docs/DESIGN.md 10장).
 *
 * Windows의 한국어 입력기는 조합을 끝낸 뒤 같은 키의 keydown을 한 번 더 보낸다. 둘째는 `isComposing`이
 * `false`라 새로 누른 키처럼 보인다. 그 사이에 keyup이 없으므로, 조합 중에 누른 키는 뗄 때까지 막는다.
 */
export class ComposedKey {
  /** 조합 중에 눌러 아직 떼지 않은 키(`KeyboardEvent.code`). */
  #code: string | null = null;
  /** 둘째 keydown이 왔는지. */
  #sent = false;

  /** 창의 keydown을 누구보다 먼저 받는다. */
  keydown = (event: KeyboardEvent): void => {
    if (event.isComposing) {
      this.#code = event.code || null;
      this.#sent = false;
      return;
    }
    if (this.#code === null || event.code !== this.#code) return;
    // keyup을 받지 못했어도 새로 누른 키는 듣는다.
    if (this.#sent && !event.repeat) {
      this.release();
      return;
    }
    this.#sent = true;
    if (!doesMore(event)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  };

  /** 창의 keyup을 누구보다 먼저 받는다. */
  keyup = (event: KeyboardEvent): void => {
    if (event.code === this.#code) this.release();
  };

  /** 창을 떠나면 keyup이 오지 않는다. */
  release = (): void => {
    this.#code = null;
  };
}

/** 글을 고치는 것 말고 다른 일을 하는 키인지. Enter는 무엇과 함께 눌러도 폼을 제출한다. */
function doesMore(event: KeyboardEvent): boolean {
  if (event.key === 'Enter' || event.key === 'Escape') return true;
  const action = actionOf(event);
  return action !== null && !editing.includes(action);
}
