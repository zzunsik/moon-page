import type { Direction } from './layout';

/** 휠이 이만큼 쉬면 손을 뗐다가 다시 민 것으로 본다. 터치패드의 관성은 이보다 촘촘히 온다. */
const REST_MS = 150;
/** 터치패드로 이만큼(px) 밀어야 넘긴다. */
const SWIPE = 40;
/** 마우스 휠 한 칸의 wheelDelta. */
const NOTCH = 120;
/** Windows의 휠 설정이 "한 화면씩"일 때의 deltaMode. */
const BY_PAGE = 2;
/** "한 화면씩"일 때 한 칸을 민 거리로 치는 값(px). 기본 설정(3줄)의 한 칸과 같다. */
const PAGE_NOTCH = 100;

type Wheel = Pick<WheelEvent, 'deltaX' | 'deltaY' | 'deltaMode' | 'ctrlKey' | 'timeStamp'> & {
  /** 표준에는 없지만 웹뷰에 있다. 휠을 몇 칸 굴렸는지를 OS의 줄 수 설정과 상관없이 알려 준다. */
  wheelDeltaY?: number;
};

/**
 * 휠의 값을 굴린 칸 수와 민 거리(px)로 바꾼다. 칸으로 끊어지지 않는 휠이면 `notches`가 0이다.
 * 배율과 휠 설정마다 앱이 실제로 받는 값은 #140에 적었다.
 */
function read({ deltaY, deltaMode, wheelDeltaY = 0 }: Wheel, scale: number) {
  const byPage = deltaMode === BY_PAGE;
  // "한 화면씩"의 값은 배율로 나뉘어 온다. 125%의 한 칸은 deltaY 0.8, wheelDeltaY -96이다.
  const pages = deltaY * scale;
  const rolled = Math.abs(byPage ? pages * NOTCH : wheelDeltaY);
  const notches = Math.round(rolled / NOTCH);
  // 웹뷰가 소수를 버려 배율에 따라 한 칸이 119로도 온다.
  const whole = Math.abs(rolled - notches * NOTCH) <= 1;
  // 정밀 터치패드는 두 값이 같다. 소수를 한쪽만 버려 1이 조금 넘게 벌어지기도 한다. 마우스의 한 칸은
  // 줄 수를 어떻게 정해도 두 값이 13 넘게 다르다(한 줄이 100/3px이다).
  const touchpad = !byPage && Math.abs(rolled - Math.abs(deltaY)) < 2;
  return {
    notches: whole && !touchpad ? notches : 0,
    distance: byPage ? pages * PAGE_NOTCH : deltaY,
  };
}

/** 한 번의 휠로 넘길 쪽 수와 방향. */
interface Turns {
  direction: Direction;
  pages: number;
}

/**
 * 휠로 쪽을 넘긴다. 마우스는 한 칸에 한 쪽, 터치패드는 한 번 미는 데 한 쪽이다. 관성이 아무리 길어도
 * 쉬기 전에는 더 넘기지 않는다.
 */
export class WheelTurns {
  #last = -Infinity;
  /** 손을 뗄 때까지 넘긴 쪽. */
  #turned: Direction | null = null;
  /** 아직 넘기지 않은 거리. */
  #pushed = 0;
  /** 한 칸씩 끊어지지 않는 휠이 섞였는지. */
  #smooth = false;

  /** 이 휠로 넘길 쪽. 넘기지 않으면 `null`이다. `scale`은 화면 배율이다. */
  turn(wheel: Wheel, scale = devicePixelRatio): Turns | null {
    const { deltaX, deltaY, ctrlKey, timeStamp } = wheel;
    // Ctrl+휠은 넘기는 데 쓰지 않는다.
    if (ctrlKey) return null;
    if (timeStamp - this.#last > REST_MS) {
      this.#turned = null;
      this.#pushed = 0;
      this.#smooth = false;
    }
    this.#last = timeStamp;
    if (deltaY === 0 || Math.abs(deltaX) > Math.abs(deltaY)) return null;

    const direction = deltaY > 0 ? 'next' : 'prev';
    const { notches, distance } = read(wheel, scale);
    if (notches === 0) this.#smooth = true;
    if (!this.#smooth) {
      this.#turned = direction;
      // 앞의 휠을 처리하는 동안 온 칸은 이벤트 하나로 합쳐져 온다.
      return { direction, pages: notches };
    }
    // 이미 넘긴 쪽으로는 세지 않는다. 손가락이 조금 되돌아온 것도 여기서 지워진다.
    if (direction === this.#turned) {
      this.#pushed = 0;
      return null;
    }
    this.#pushed += distance;
    if (Math.abs(this.#pushed) < SWIPE) return null;
    this.#pushed = 0;
    this.#turned = direction;
    return { direction, pages: 1 };
  }
}

/** 이보다 많이 움직였으면 누른 것이 아니라 끈 것이다(px). */
const DRAG = 4;
/** 두 번 클릭인지 기다리는 시간. 이 안에 다시 누르면 낱말을 고르는 것이다. */
export const DOUBLE_CLICK_MS = 300;

/** 본문의 왼쪽 1/3은 이전 쪽, 오른쪽 1/3은 다음 쪽이다. 가운데는 `null`이다. */
export function clickZone(x: number, { left, width }: Pick<DOMRect, 'left' | 'width'>) {
  const at = (x - left) / width;
  if (at < 1 / 3) return 'prev';
  return at > 2 / 3 ? 'next' : null;
}

const hasSelection = () => !(document.getSelection()?.isCollapsed ?? true);

/** 본문을 눌러 쪽을 넘긴다. 글을 고르는 동작이 아닌 것이 확실해진 뒤에 넘긴다. */
export class ClickTurns {
  /** 누른 자리. 넘기는 클릭이 될 수 없으면 `null`이다. */
  #pressed: { x: number; y: number } | null = null;
  #waiting: { timer: ReturnType<typeof setTimeout>; direction: Direction } | null = null;
  /** 앞의 클릭으로 쪽이 넘어갔고, 그 뒤로 다른 클릭이 없었는지. */
  #justTurned = false;

  /** `allowed`는 지금 클릭으로 넘겨도 되는지 답한다. 누를 때와 넘길 때 모두 묻는다. */
  constructor(
    private readonly allowed: () => boolean,
    private readonly turn: (direction: Direction) => void,
  ) {}

  mousedown(event: MouseEvent): void {
    const { button, detail, clientX: x, clientY: y, target } = event;
    const plain =
      button === 0 && !event.ctrlKey && !event.shiftKey && !event.altKey && !event.metaKey;
    // 넘긴 뒤에 이어서 누르면 OS는 두 번 클릭으로 센다. 새 쪽의 낱말을 고르지 않고 또 넘긴다.
    const again = plain && detail > 1 && this.#justTurned;
    if (again) event.preventDefault();
    this.#justTurned = false;
    // 고른 글을 푸는 클릭으로는 넘기지 않는다.
    // 다음 파일 카드는 누르는 부품이다.
    const onCard = target instanceof Element && target.closest('[data-next-file]') !== null;
    const turns = plain && !onCard && (detail === 1 || again) && !hasSelection() && this.allowed();
    this.#pressed = turns ? { x, y } : null;
    // 다른 자리를 눌렀으면 앞의 것은 한 번 클릭이다. 같은 자리면 두 번 클릭이다.
    if (detail === 1) this.#go();
    else this.cancel();
  }

  click({ clientX: x, clientY: y }: MouseEvent, area: DOMRect): void {
    const pressed = this.#pressed;
    this.#pressed = null;
    if (!pressed || hasSelection()) return;
    if (Math.hypot(x - pressed.x, y - pressed.y) > DRAG) return;
    const direction = clickZone(x, area);
    if (!direction) return;
    this.#waiting = { direction, timer: setTimeout(() => this.#go(), DOUBLE_CLICK_MS) };
  }

  /** 기다리던 클릭을 버린다. */
  cancel(): void {
    clearTimeout(this.#waiting?.timer);
    this.#waiting = null;
  }

  #go(): void {
    const waiting = this.#waiting;
    this.cancel();
    if (!waiting || !this.allowed()) return;
    this.#justTurned = true;
    this.turn(waiting.direction);
  }
}

/** 포인터가 창의 위쪽 끝에서 이만큼 안으로 오면 막대가 나온다(px). */
export const EDGE = 8;
/** 마지막으로 움직인 뒤 이 안에 떠났으면 움직이던 그대로 나간 것으로 본다(ms). */
const LEAVE_MS = 200;

type Pointer = Pick<PointerEvent, 'clientX' | 'clientY' | 'buttons' | 'pointerType' | 'timeStamp'>;

/**
 * 포인터가 위쪽 가장자리를 건너뛰고 창 위로 나갔는지 본다. 빠른 포인터는 가장자리에서 한 번도 움직임을
 * 남기지 않고 제목 표시줄로 넘어간다.
 *
 * 떠났다는 이벤트의 좌표는 웹뷰가 무엇을 적는지 확인하지 않아 쓰지 않는다. 마지막 두 자리의 방향으로 본다.
 */
export class TopExit {
  /** 단추를 누르지 않고 마우스를 움직인 마지막 두 자리. */
  #path: Pointer[] = [];

  move({ clientX, clientY, buttons, pointerType, timeStamp }: Pointer): void {
    // 글을 끌다가 창 밖에서 놓으면 단추를 뗀 뒤에 떠난다. 끌던 자리는 남기지 않는다.
    if (pointerType !== 'mouse' || buttons !== 0) this.#path = [];
    else {
      const at = { clientX, clientY, buttons, pointerType, timeStamp };
      this.#path = [...this.#path.slice(-1), at];
    }
  }

  /** 창을 떠났을 때 부른다. `width`는 창의 너비다. */
  leave({ buttons, pointerType, timeStamp }: Pointer, width: number): boolean {
    const [from, to] = this.#path;
    this.#path = [];
    if (!to || pointerType !== 'mouse' || buttons !== 0) return false;
    if (timeStamp - to.timeStamp > LEAVE_MS) return false;
    const rise = from.clientY - to.clientY;
    // 이보다 천천히 올라가면 가장자리를 건너뛰지 못한다. 본문에서 다른 창에 가린 것이다.
    if (rise < EDGE) return false;
    // 그대로 이어 갔을 때 위쪽 끝을 지나는 자리. 창의 너비를 벗어나면 옆으로 먼저 나간 것이다.
    const x = to.clientX + ((to.clientX - from.clientX) * to.clientY) / rise;
    return x >= 0 && x < width;
  }
}
