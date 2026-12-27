import { afterEach, describe, expect, it, vi } from 'vitest';
import { alerts } from './alerts.svelte';

const titles = (list: { title: string }[]) => list.map(({ title }) => title);

afterEach(() => {
  for (const alert of [...alerts.dialogs, ...alerts.bands]) alerts.close(alert);
});

describe('alerts', () => {
  it('오류는 대화 상자로, 뒤에서 하던 일의 오류는 띠로 보인다', () => {
    alerts.show({ code: 'file_locked', retry: true });
    alerts.show({ code: 'network_unavailable', retry: true }, { background: true });
    expect(titles(alerts.dialogs)).toEqual(['다른 프로그램이 파일을 쓰고 있습니다.']);
    expect(titles(alerts.bands)).toEqual(['업데이트를 확인하지 못했습니다.']);
  });

  it('사용자가 취소한 일과 색인 전에 한 일은 알리지 않는다', () => {
    expect(alerts.show({ code: 'cancelled', retry: false })).toBe(false);
    expect(alerts.show({ code: 'index_pending', retry: false })).toBe(false);
    expect(alerts.dialogs).toEqual([]);
  });

  it('같은 오류는 겹쳐 보이지 않고, 닫은 뒤에 나면 다시 보인다', () => {
    expect(alerts.show(new Error('첫째'))).toBe(true);
    expect(alerts.show(new Error('둘째'))).toBe(false);
    const [first] = alerts.dialogs;
    alerts.close(first);
    expect(alerts.show(new Error('셋째'))).toBe(true);

    // 먼저 닫은 대화 상자의 close 이벤트가 늦게 와도 새 알림은 남는다.
    alerts.close(first);
    expect(titles(alerts.dialogs)).toEqual(['예상하지 못한 문제가 생겼습니다.']);
  });

  it('새 책을 열면 띄운 것과 책의 오류만 치우고, 아직 보이지 않은 다른 오류는 남긴다', () => {
    alerts.show({ code: 'not_text', retry: false });
    alerts.show({ code: 'file_locked', retry: true }, { ofBook: true });
    alerts.show({ code: 'db_corrupt', retry: false });
    // 화면은 맨 앞의 것만 띄운다.
    alerts.dialogs[0].isClosed = () => false;

    alerts.clearForBook();

    expect(titles(alerts.dialogs)).toEqual(['저장된 데이터가 손상되었습니다.']);
  });

  it('주 단추는 부른 쪽이 할 일을 넘긴 때만 보인다', () => {
    const relocate = vi.fn();
    alerts.show({ code: 'file_not_found', retry: false }, { on: { relocate } });
    alerts.show({ code: 'file_locked', retry: true }, { on: { relocate } });
    const [missing, locked] = alerts.dialogs;
    expect(missing.primary).toEqual({ label: '파일 다시 찾기', run: relocate });
    expect(locked.primary).toBeNull();
  });
});
