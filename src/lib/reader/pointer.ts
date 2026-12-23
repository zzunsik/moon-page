import type { Direction } from './layout';

/** 휠이 이만큼 쉬면 손을 뗐다가 다시 민 것으로 본다. 터치패드의 관성은 이보다 촘촘히 온다. */
const REST_MS = 150;
/** 터치패드로 이만큼(px) 밀어야 넘긴다. */
const SWIPE = 40;
/** 마우스 휠 한 칸의 wheelDelta. */
const NOTCH = 120;
/** 터치패드의 wheelDelta는 움직인 거리의 3배다. */
const TOUCHPAD_RATIO = 3;

type Wheel = Pick<WheelEvent, 'deltaX' | 'deltaY' | 'ctrlKey' | 'timeStamp'> & {
  /** 표준에는 없지만 웹뷰에 있다. 휠을 몇 칸 굴렸는지를 OS의 설정과 상관없이 알려 준다. */
  wheelDeltaY?: number;
};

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

  /** 이 휠로 넘길 쪽. 넘기지 않으면 `null`이다. */
  turn({ deltaX, deltaY, ctrlKey, timeStamp, wheelDeltaY = 0 }: Wheel): Turns | null {
    // Ctrl+휠은 글자 크기를 바꾸는 데 쓴다(#41).
    if (ctrlKey) return null;
    const first = timeStamp - this.#last > REST_MS;
    if (first) {
      this.#turned = null;
      this.#pushed = 0;
      this.#smooth = false;
    }
    this.#last = timeStamp;
    if (deltaY === 0 || Math.abs(deltaX) > Math.abs(deltaY)) return null;

    const direction = deltaY > 0 ? 'next' : 'prev';
    if (wheelDeltaY === 0 || wheelDeltaY % NOTCH !== 0) this.#smooth = true;
    if (!this.#smooth) {
      this.#turned = direction;
      // 터치패드로 세게 민 첫 값이 우연히 두 칸과 같을 수 있다. 화면 배율 250%의 마우스도 비율이 같아서
      // 첫 값만 이렇게 본다.
      if (first && Math.abs(wheelDeltaY) === TOUCHPAD_RATIO * Math.abs(deltaY)) {
        return { direction, pages: 1 };
      }
      // 앞의 휠을 처리하는 동안 온 칸은 이벤트 하나로 합쳐져 온다.
      return { direction, pages: Math.abs(wheelDeltaY) / NOTCH };
    }
    // 이미 넘긴 쪽으로는 세지 않는다. 손가락이 조금 되돌아온 것도 여기서 지워진다.
    if (direction === this.#turned) {
      this.#pushed = 0;
      return null;
    }
    this.#pushed += deltaY;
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
