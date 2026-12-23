import { describe, expect, it } from 'vitest';
import { clickZone, WheelTurns } from './pointer';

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
  return steps
    .map(({ after = 16, y = 0, x = 0, notches, ctrl = false }) => {
      timeStamp += after;
      const deltaY = notches ? notches * 100 : y;
      const wheelDeltaY = notches ? notches * -120 : y * -3;
      return wheel.turn({ deltaX: x, deltaY, ctrlKey: ctrl, timeStamp, wheelDeltaY });
    })
    .filter((direction) => direction !== null);
}

describe('휠', () => {
  it('마우스는 아무리 빨라도 한 칸에 한 쪽이다', () => {
    const notch = { notches: 1 };
    expect(turns([notch, notch, notch, { notches: -1 }])).toEqual(['next', 'next', 'next', 'prev']);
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
