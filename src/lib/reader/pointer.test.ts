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
  /** 앱이 받은 값을 그대로 넣을 때 쓴다. */
  wheelDeltaY?: number;
  deltaMode?: number;
}

/** 휠을 차례로 굴렸을 때 넘긴 쪽들. `scale`은 화면 배율이다. */
function turns(steps: Step[], scale = 1) {
  const wheel = new WheelTurns();
  let timeStamp = 1000;
  return steps.flatMap(({ after = 16, y = 0, x = 0, notches, ctrl = false, ...given }) => {
    timeStamp += after;
    const deltaY = notches ? notches * 100 : y;
    // 정밀 터치패드는 두 값이 같다(#140).
    const wheelDeltaY = notches ? notches * -120 : -y;
    const event = { deltaX: x, deltaY, wheelDeltaY, deltaMode: 0, ctrlKey: ctrl, timeStamp };
    const turned = wheel.turn({ ...event, ...given }, scale);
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

  it('칸으로 끊어지지 않는 휠이 섞이면 쉬기 전까지 칸으로 세지 않는다', () => {
    // 고해상도 휠은 잘게 나뉘어 오다가 합쳐져 한 칸과 같은 값으로 오기도 한다.
    const part = { y: 25, wheelDeltaY: -30 };
    const merged = { y: 100, wheelDeltaY: -120 };
    expect(turns([part, merged, part, merged])).toEqual(['next']);
    expect(turns([part, merged, { ...merged, after: 151 }])).toEqual(['next', 'next']);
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

  it.each([120, 240, 360])('터치패드의 첫 값이 %i이어도 한 쪽이다', (y) => {
    expect(turns([{ y }])).toEqual(['next']);
    expect(turns([{ y }, { y }, { y: 120 }, { y: 31 }])).toEqual(['next']);
    expect(turns([{ y: -y }, { y: -y }])).toEqual(['prev']);
  });

  it.each([
    [121, -120],
    [240.0000111261999, -239],
    [360.0000111261999, -359],
  ])('터치패드의 첫 값이 %f와 %i로 어긋나도 한 쪽이다', (y, wheelDeltaY) => {
    // 배율에 끝수가 있으면 한쪽만 소수를 버려 1이 조금 넘게 벌어지기도 한다.
    expect(turns([{ y, wheelDeltaY }, { y: 80 }], 1.2000000476837158)).toEqual(['next']);
  });
});

// 값은 CI의 Windows에서 실제 앱이 받은 것이다(#140). tests/smoke/wheel.test.mjs가 다시 잰다.
describe('화면 배율과 휠 설정', () => {
  const next = (count: number) => Array<string>(count).fill('next');

  it.each([
    [1, 1, -120, 5, -600],
    [1.25, 0.8, -96, 4, -480],
    [1.5, 2 / 3, -80, 10 / 3, -400],
    [1.75, 4 / 7, -68, 20 / 7, -342],
    [1.2000000476837158, 0.8333333002196431, -99, 4.166666501098216, -499],
  ])(
    '"한 화면씩"에서 배율이 %f여도 굴린 칸만큼 넘긴다',
    (scale, one, oneWheel, five, fiveWheel) => {
      const notch = { y: one, wheelDeltaY: oneWheel, deltaMode: 2 };
      expect(turns([notch], scale)).toEqual(next(1));
      expect(turns([notch, notch, notch], scale)).toEqual(next(3));
      expect(turns([{ y: five, wheelDeltaY: fiveWheel, deltaMode: 2 }], scale)).toEqual(next(5));
      const back = { y: -one, wheelDeltaY: -oneWheel, deltaMode: 2 };
      expect(turns([notch, back], scale)).toEqual(['next', 'prev']);
    },
  );

  it('"한 화면씩"에서 잘게 나뉜 휠은 다른 설정처럼 쉬기 전까지 한 쪽이다', () => {
    const part = { y: 0.2, wheelDeltaY: -24, deltaMode: 2 };
    expect(turns([part], 1.25)).toEqual([]);
    expect(turns(Array(8).fill(part), 1.25)).toEqual(next(1));
  });

  it.each([1.1100000143051147, 1.2000000476837158, 1.3700000047683716])(
    '한 칸이 119로 잘려 오는 배율 %f에서도 굴린 칸만큼 넘긴다',
    (scale) => {
      const notch = { y: 100, wheelDeltaY: -119 };
      expect(turns([notch], scale)).toEqual(next(1));
      expect(turns([notch, notch, notch], scale)).toEqual(next(3));
      expect(turns([{ y: 500, wheelDeltaY: -599 }], scale)).toEqual(next(5));
      const back = { y: -200, wheelDeltaY: 239 };
      expect(turns([notch, back], scale)).toEqual(['next', 'prev', 'prev']);
    },
  );

  it('한 칸을 잘게 나눈 휠은 배율 때문에 잘려 와도 칸으로 세지 않는다', () => {
    expect(turns(Array(8).fill({ y: 25, wheelDeltaY: -29 }), 1.2)).toEqual(next(1));
    expect(
      turns(
        [
          { y: 0.8, wheelDeltaY: 0 },
          { y: 0.8, wheelDeltaY: -1 },
        ],
        1.2,
      ),
    ).toEqual([]);
  });

  it('휠 설정이 4줄이어도 굴린 칸만큼 넘긴다', () => {
    // 마우스의 한 칸과 터치패드의 차이가 가장 작은 줄 수다.
    const notch = { y: 400 / 3, wheelDeltaY: -120 };
    expect(turns([notch, notch, notch])).toEqual(next(3));
  });

  it('배율이 250%여도 첫 휠에 합쳐져 온 칸을 모두 센다', () => {
    expect(turns([{ notches: 3 }], 2.5)).toEqual(next(3));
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
