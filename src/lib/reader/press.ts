/** 두 번 누르기의 둘째인지. 첫 번에 화면이 바뀌면 그 자리에 온 다른 단추가 눌린다. */
export function isSecondClick({ detail }: Pick<MouseEvent, 'detail'>): boolean {
  return detail > 1;
}

/** 마지막 mousedown의 `detail`. */
let pressed = 1;

/** 한 번 눌러 고르고 두 번 눌러 여는 단추의 mousedown에 단다. `isActivation`이 쓴다. */
export function notePress({ detail }: Pick<MouseEvent, 'detail'>): void {
  pressed = detail;
}

/**
 * 키보드나 화면 읽기 프로그램이 누른 click인지. 마우스와 터치로 누른 것은 아니다.
 *
 * 키보드의 click은 `detail`이 0이다. NVDA의 Enter는 웹뷰가 마우스를 흉내 내 click의 `detail`은 1이지만, 그
 * 앞의 mousedown은 0이다. 진짜 마우스는 mousedown부터 1이다(#238, CI의 NVDA로 확인).
 */
export function isActivation({ detail }: Pick<MouseEvent, 'detail'>): boolean {
  const simulated = pressed === 0;
  pressed = 1;
  return detail === 0 || simulated;
}

/**
 * 두 번 누르기로 화면이 바뀐 뒤에 남은 누름을 막는다. 세 번 누르면 셋째가 새 화면의 쪽을 넘기거나 단추를
 * 누른다. 이어서 누른 것인지는 OS의 설정을 따르는 `detail`로 알고, 시간은 재지 않는다.
 */
export class LeftoverPress {
  readonly #screen: () => unknown;
  /** 이어지는 누름의 첫 번째 때 보이던 화면. */
  #from: unknown;

  constructor(screen: () => unknown) {
    this.#screen = screen;
  }

  /** 창의 mousedown, click, dblclick을 누구보다 먼저 받는다. 막았으면 `true`다. */
  stop = (event: MouseEvent): boolean => {
    if (event.type === 'mousedown' && event.detail <= 1) this.#from = this.#screen();
    if (!isSecondClick(event) || this.#from === this.#screen()) return false;
    event.preventDefault();
    event.stopImmediatePropagation();
    return true;
  };
}
