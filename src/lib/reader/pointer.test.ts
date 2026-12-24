import { describe, expect, it } from 'vitest';
import { clickZone, EDGE, TopExit, WheelTurns } from './pointer';

interface Step {
  /** 앞의 휠과의 간격(ms). */
  after?: number;
  y?: number;
  x?: number;
  /** 굴린 칸 수. 터치패드면 비운다. */
  notches?: number;
  ctrl?: boolean;
}

/** 휠을 차례로 굴렸을 때 넘긴 쪽들. */
function turns(steps: Step[]) {
  const wheel = new WheelTurns();
  let timeStamp = 1000;
  return steps.flatMap(({ after = 16, y = 0, x = 0, notches, ctrl = false }) => {
    timeStamp += after;
    const deltaY = notches ? notches * 100 : y;
    const wheelDeltaY = notches ? notches * -120 : y * -3;
    const turned = wheel.turn({ deltaX: x, deltaY, ctrlKey: ctrl, timeStamp, wheelDeltaY });
    return turned ? Array<string>(turned.pages).fill(turned.direction) : [];
  });
}

describe('휠', () => {
  it('마우스는 아무리 빨라도 한 칸에 한 쪽이다', () => {
    const notch = { notches: 1 };
    expect(turns([notch, notch, notch, { notches: -1 }])).toEqual(['next', 'next', 'next', 'prev']);
  });

  it('한 이벤트로 합쳐진 칸도 모두 센다', () => {
    expect(turns([{ notches: 2 }])).toEqual(['next', 'next']);
    expect(turns([{ notches: 1 }, { notches: -3 }])).toEqual(['next', 'prev', 'prev', 'prev']);
  });

  it('터치패드의 휠은 합쳐져도 한 쪽이다', () => {
    // 합쳐진 거리의 wheelDelta가 120의 배수가 되기도 한다.
    expect(turns([{ y: 13 }, { y: 240 }, { y: 80 }, { y: 7 }])).toEqual(['next']);
    expect(turns([{ y: 120 }, { y: 31 }, { y: 80 }])).toEqual(['next']);
  });

  it('터치패드는 쉬기 전까지 한 쪽만 넘긴다', () => {
    const long = Array.from({ length: 200 }, () => ({ y: 25 }));
    expect(turns(long)).toEqual(['next']);
    // 150ms까지는 같은 손놀림이다.
    expect(turns([{ y: 50 }, { y: 50, after: 150 }])).toEqual(['next']);
    expect(turns([{ y: 50 }, { y: 50, after: 151 }])).toEqual(['next', 'next']);
  });

  it('조금 밀면 넘기지 않고, 쉬면 다시 센다', () => {
    expect(turns([{ y: 39 }])).toEqual([]);
    expect(turns([{ y: 20 }, { y: 20 }])).toEqual(['next']);
    expect(turns([{ y: 39 }, { y: 39, after: 200 }])).toEqual([]);
  });

  it('반대로 충분히 밀어야 되돌아온다', () => {
    expect(turns([{ y: 80 }, { y: -5 }, { y: 30 }, { y: -30 }, { y: 20 }])).toEqual(['next']);
    expect(turns([{ y: 80 }, { y: -25 }, { y: -25 }])).toEqual(['next', 'prev']);
  });

  it('Ctrl+휠과 옆으로 미는 것은 세지 않는다', () => {
    expect(turns([{ notches: 1, ctrl: true }, { x: 90, y: 60 }, { x: 90 }])).toEqual([]);
  });
});

describe('클릭하는 곳', () => {
  it.each([
    [100, 'prev'],
    [399, 'prev'],
    [401, null],
    [699, null],
    [701, 'next'],
    [1000, 'next'],
  ])('%ipx', (x, direction) => {
    expect(clickZone(x, { left: 100, width: 900 })).toBe(direction);
  });
});

describe('위쪽으로 창을 떠난 포인터', () => {
  /** 일정한 속도로 창 위까지 올렸을 때 막대를 부르는지. 가장자리에 닿거나 창을 떠난 것으로 부른다. */
  function calls(speed: number, start: number, every: number): boolean {
    const exit = new TopExit();
    const at = (y: number, timeStamp: number) => ({
      clientX: 640,
      clientY: y,
      buttons: 0,
      pointerType: 'mouse',
      timeStamp,
    });
    // 한참 전에 멈춰 있던 자리다.
    exit.move(at(start, 0));
    for (let time = every; ; time += every) {
      const y = start - (speed * time) / 1000;
      if (y < 0) return exit.leave(at(0, 1000 + time), 1280);
      if (y < EDGE) return true;
      exit.move(at(y, 1000 + time));
    }
  }

  it.each([500, 1250, 2500, 5000, 10_000])('%ipx/s로 올리면 늘 부른다', (speed) => {
    const missed = [];
    for (const every of [8, 16]) {
      for (let start = 400; start < 700; start += 1) {
        if (!calls(speed, start, every)) missed.push({ every, start });
      }
    }
    expect(missed).toEqual([]);
  });

  it('마지막으로 움직인 뒤 떠났다는 이벤트가 100ms 늦게 와도 부른다', () => {
    const exit = new TopExit();
    const at = { clientX: 640, buttons: 0, pointerType: 'mouse' };
    exit.move({ ...at, clientY: 380, timeStamp: 1000 });
    exit.move({ ...at, clientY: 300, timeStamp: 1016 });
    expect(exit.leave({ ...at, clientY: 300, timeStamp: 1116 }, 1280)).toBe(true);
  });
});
