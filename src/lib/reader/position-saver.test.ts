import { describe, expect, it } from 'vitest';
import type { ViewPos } from '../ipc/types/ViewPos';
import { PositionSaver } from './position-saver';

const at = (para: number): ViewPos => ({ seg: 0, para, ch: 0 });

describe('위치 저장', () => {
  it('앞의 것이 끝난 뒤에 마지막 위치만 보낸다', async () => {
    const sent: number[] = [];
    const answers: (() => void)[] = [];
    const saver = new PositionSaver(
      ({ para }) => {
        sent.push(para);
        return new Promise((resolve) => answers.push(resolve));
      },
      () => {},
    );

    for (const para of [1, 2, 3]) saver.save(at(para));
    expect(sent).toEqual([1]);

    let finished = false;
    const finish = saver.finish().then(() => (finished = true));
    answers[0]();
    await expect.poll(() => sent).toEqual([1, 3]);
    expect(finished, '아직 보내는 중이다').toBe(false);
    answers[1]();
    await finish;

    saver.save(at(4));
    expect(sent).toEqual([1, 3, 4]);
  });

  it('실패를 알리고 다음 위치를 보낸다', async () => {
    const sent: number[] = [];
    const errors: unknown[] = [];
    const saver = new PositionSaver(
      async ({ para }) => {
        sent.push(para);
        if (para === 1) throw { code: 'internal' };
      },
      (reason) => errors.push(reason),
    );

    saver.save(at(1));
    saver.save(at(2));
    await saver.finish();

    expect(sent).toEqual([1, 2]);
    expect(errors).toEqual([{ code: 'internal' }]);
  });
});
