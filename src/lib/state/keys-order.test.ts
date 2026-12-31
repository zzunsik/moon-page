// 단축키를 이어서 바꾸는 사이에 앞의 저장이 실패하는 경우(#268, docs/architecture.md 6.3절).
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { SettingsPatch } from '../ipc/commands';
import { mockSaveSettings, mockSettings } from '../ipc/mock/settings';
import type { Settings } from '../ipc/types/Settings';
import { changeBy, keysOf, MAX_KEYS, redo, type Edit } from '../keys/change-keys';
import { canUse, essential, mergeKeys, sections, type Action } from '../keys/key-map';
import { alerts } from './alerts.svelte';
import { keys } from './keys.svelte';
import { settings } from './settings.svelte';

let stored: Settings;
/** 저장마다 실패할지. 앞의 것부터 쓰고, 다 쓰면 성공한다. */
let failures: boolean[];
let sends: number;

beforeEach(() => {
  failures = [];
  sends = 0;
  mockIPC(async (cmd, args) => {
    if (cmd === 'settings_get') return stored;
    sends += 1;
    await new Promise((resolve) => setTimeout(resolve));
    if (failures.shift()) throw { code: 'internal', retry: false };
    return (stored = mockSaveSettings(stored, (args as { patch: SettingsPatch }).patch, []));
  });
});
afterEach(() => {
  for (const alert of alerts.dialogs) alerts.close(alert);
  clearMocks();
});

const start = async (custom: Settings['keys.custom'] = {}) => {
  stored = { ...mockSettings, 'keys.custom': custom };
  await settings.load();
};

it('앞의 저장만 실패하면 앞의 키는 돌아가고 뒤에 바꾼 키만 저장된다', async () => {
  await start();
  failures = [true];
  const saved = [keys.change({ bookmark: ['Ctrl+D'] }), keys.change({ toc: ['F8'] })];
  expect(await Promise.all(saved)).toEqual([false, true]);
  expect(stored['keys.custom']).toEqual({ toc: ['F8'] });
  expect(settings.current?.['keys.custom']).toEqual({ toc: ['F8'] });
  expect(keys.current.keyText('bookmark')).toBe('Ctrl+B');
  expect(sends).toBe(2);
});

/** 키 창에서 하는 일. 지금 보이는 키를 보고 묻는 것까지 답한 것으로 한다. */
const edit = (action: Action, what: Edit) => {
  const { taken } = changeBy(keys.current, action, what);
  return keys.change((map) => redo(map, action, what, taken));
};
const custom = () => stored['keys.custom'];
const shown = (action: Action) => keysOf(keys.current, action);
const titles = () => alerts.dialogs.map(({ title }) => title);
const failed = '예상하지 못한 문제가 생겼습니다.';
const reverted = '앞의 키를 저장하지 못해 이어서 바꾼 키도 되돌렸습니다.';

it('뒤의 저장만 실패하면 앞의 키는 남는다', async () => {
  await start();
  failures = [false, true];
  const saved = [
    edit('bookmark', { remove: 'Ctrl+B', add: 'Ctrl+D' }),
    edit('toc', { remove: 'Ctrl+T', add: 'F8' }),
  ];
  expect(await Promise.all(saved)).toEqual([true, false]);
  expect(custom()).toEqual({ bookmark: ['Ctrl+D'] });
  expect(shown('toc')).toEqual(['Ctrl+T']);
  expect(titles()).toEqual([failed]);
});

it('둘 다 실패하면 저장된 키로 돌아간다', async () => {
  await start({ mode: ['F9'] });
  failures = [true, true];
  const saved = [edit('bookmark', { add: 'Ctrl+D' }), edit('bookmark', { add: 'F8' })];
  expect(shown('bookmark')).toEqual(['Ctrl+B', 'Ctrl+D', 'F8']);
  expect(await Promise.all(saved)).toEqual([false, false]);
  expect(custom()).toEqual({ mode: ['F9'] });
  expect(shown('bookmark')).toEqual(['Ctrl+B']);
  expect(shown('mode')).toEqual(['F9']);
});

it('같은 기능에 세 번 이어 넣다가 하나만 실패하면 그 키만 빠진다', async () => {
  for (const [at, left] of [
    [0, ['F7', 'F8']],
    [1, ['F6', 'F8']],
    [2, ['F6', 'F7']],
  ] as const) {
    await start();
    failures = [0, 1, 2].map((each) => each === at);
    const saved = ['F6', 'F7', 'F8'].map((add) => edit('next', { add }));
    expect(await Promise.all(saved)).toEqual([0, 1, 2].map((each) => each !== at));
    expect(custom()).toEqual({ next: ['→', '↓', 'PgDn', 'Space', ...left] });
    expect(shown('next')).toEqual(custom().next);
  }
});

it('옮기지 못한 키를 뺀 것은 저장하지 않고 알린다', async () => {
  await start();
  failures = [true];
  const saved = [edit('bookmark', { remove: 'Ctrl+B', add: 'Ctrl+T' })];
  expect(shown('toc')).toEqual([]);
  saved.push(edit('bookmark', { remove: 'Ctrl+T' }));
  expect(await Promise.all(saved)).toEqual([false, false]);
  expect(sends, '보내지 않는다').toBe(1);
  expect(custom()).toEqual({});
  expect(shown('bookmark')).toEqual(['Ctrl+B']);
  expect(shown('toc')).toEqual(['Ctrl+T']);
  expect(titles()).toEqual([failed, reverted]);
});

it('앞에서 비우지 못한 키를 다른 기능이 묻지 않고 빼앗지 않는다', async () => {
  await start();
  failures = [true];
  const saved = [edit('toc', { remove: 'Ctrl+T' }), edit('bookmark', { add: 'Ctrl+T' })];
  expect(shown('bookmark')).toEqual(['Ctrl+B', 'Ctrl+T']);
  expect(await Promise.all(saved)).toEqual([false, false]);
  expect(shown('toc')).toEqual(['Ctrl+T']);
  expect(shown('bookmark')).toEqual(['Ctrl+B']);
  expect(titles()).toEqual([failed, reverted]);
});

it('옮기겠다고 답한 키의 주인이 달라졌으면 옮기지 않는다', async () => {
  await start({ search: ['F8'] });
  failures = [true];
  // 목차로 옮길 때는 북마크의 키로 보고 답했다. 본문 검색의 것인지는 묻지 않았다.
  const saved = [edit('bookmark', { add: 'F8' }), edit('toc', { add: 'F8' })];
  expect(shown('toc')).toEqual(['Ctrl+T', 'F8']);
  expect(await Promise.all(saved)).toEqual([false, false]);
  expect(sends, '보내지 않는다').toBe(1);
  expect(custom()).toEqual({ search: ['F8'] });
  expect(shown('search')).toEqual(['F8']);
  expect(shown('toc')).toEqual(['Ctrl+T']);
  expect(titles()).toEqual([failed, reverted]);
});

it('바꾼 키는 있던 자리에 들어간다', async () => {
  await start();
  expect(shown('next')).toEqual(['→', '↓', 'PgDn', 'Space']);
  expect(await edit('next', { remove: '→', add: 'F8' })).toBe(true);
  expect(custom()).toEqual({ next: ['F8', '↓', 'PgDn', 'Space'] });
  expect(shown('next')).toEqual(['F8', '↓', 'PgDn', 'Space']);
  // 첫째 키가 툴팁에 보이는 키다.
  expect(keys.current.keyText('next')).toBe('F8');
});

it('꼭 필요한 기능에 넣지 못한 키를 믿고 남은 키를 빼지 않는다', async () => {
  await start({ next: ['F7'] });
  failures = [true];
  const saved = [edit('next', { add: 'F8' }), edit('next', { remove: 'F7' })];
  expect(shown('next')).toEqual(['F8']);
  expect(await Promise.all(saved)).toEqual([false, false]);
  expect(custom()).toEqual({ next: ['F7'] });
  expect(shown('next')).toEqual(['F7']);
  // 옮겨 가는 것도 마찬가지다.
  failures = [true];
  const moved = [edit('next', { add: 'F8' }), edit('toc', { add: 'F7' })];
  expect(await Promise.all(moved)).toEqual([false, false]);
  expect(custom()).toEqual({ next: ['F7'] });
});

it('키를 빼지 못했으면 여덟 개를 넘겨 넣지 않는다', async () => {
  const next = ['→', '↓', 'PgDn', 'Space', 'F6', 'F7', 'F8', 'F9'];
  await start({ next });
  failures = [true];
  const saved = [edit('next', { remove: 'F9' }), edit('next', { add: 'F2' })];
  expect(await Promise.all(saved)).toEqual([false, false]);
  expect(custom()).toEqual({ next });
  expect(titles()).toEqual([failed, reverted]);
});

it('되돌리기와 섞어도 실패한 것만 돌아간다', async () => {
  // 되돌리기는 앞의 키에 기대지 않는다.
  await start({ bookmark: ['F8'] });
  failures = [true];
  expect(await Promise.all([edit('bookmark', { add: 'F9' }), edit('bookmark', 'default')])).toEqual(
    [false, true],
  );
  expect(custom()).toEqual({});

  // 모두 되돌리지 못했으면 바꿔 둔 키가 남고, 뒤에 바꾼 것만 더한다.
  await start({ bookmark: ['F8'], from_the_future: ['F9'] });
  failures = [true];
  expect(await Promise.all([keys.reset(), edit('toc', { add: 'F7' })])).toEqual([false, true]);
  expect(custom()).toEqual({ bookmark: ['F8'], from_the_future: ['F9'], toc: ['Ctrl+T', 'F7'] });

  // 뒤에 모두 되돌리면 앞이 실패해도 기본 키다.
  failures = [true];
  expect(await Promise.all([edit('toc', { add: 'F6' }), keys.reset()])).toEqual([false, true]);
  expect(custom()).toEqual({});
});

it('기대는 변경이 이어지면 모두 되돌리고 한 번만 알리며, 상관없는 변경은 남긴다', async () => {
  await start();
  failures = [true];
  const saved = [
    edit('bookmark', { remove: 'Ctrl+B', add: 'Ctrl+D' }),
    edit('bookmark', { remove: 'Ctrl+D', add: 'F8' }),
    edit('toc', { add: 'F7' }),
    edit('bookmark', { remove: 'F8' }),
  ];
  expect(await Promise.all(saved)).toEqual([false, false, true, false]);
  expect(custom()).toEqual({ toc: ['Ctrl+T', 'F7'] });
  expect(shown('bookmark')).toEqual(['Ctrl+B']);
  expect(titles()).toEqual([failed, reverted]);
});

it('아무렇게나 이어 바꾸고 아무 저장이나 실패해도 보이는 키와 저장된 키가 같다', async () => {
  const pool = [
    'Ctrl+B',
    'Ctrl+T',
    'F6',
    'F7',
    'F8',
    'F3',
    '→',
    'Space',
    'PgUp',
    'Alt+↑',
    'Ctrl+=',
  ];
  const actions: Action[] = ['next', 'bookmark', 'toc', 'larger'];
  const all = sections.flatMap(({ rows }) => rows.flat()).map(({ action }) => action);
  let seed = 11;
  const random = (below: number) => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
    return Math.floor((seed / 2_147_483_648) * below);
  };
  const count = { kept: 0, failed: 0, dropped: 0 };
  const isSound = () => {
    const used = all.flatMap((action) => shown(action));
    expect(new Set(used).size).toBe(used.length);
    for (const action of essential) expect(shown(action)).not.toEqual([]);
  };
  await start();
  for (let round = 0; round < 200; round += 1) {
    failures = Array.from({ length: 8 }, () => random(3) === 0);
    const saving: Promise<void>[] = [];
    for (let i = 0; i < 8; i += 1) {
      const action = actions[random(actions.length)];
      const now = shown(action);
      const add = pool[random(pool.length)];
      const remove = now[random(now.length)];
      const usable = canUse(add, action) && !now.includes(add);
      const what: Edit | null = [
        'default' as const,
        usable && now.length < MAX_KEYS ? { add } : null,
        usable && remove ? { remove, add } : null,
        remove && !(now.length === 1 && essential.includes(action)) ? { remove } : null,
      ][random(4)];
      if (!what || changeBy(keys.current, action, what).stuck) continue;
      const before = sends;
      saving.push(
        edit(action, what).then((saved) => {
          const has = keysOf(mergeKeys(custom()), action);
          if (saved) {
            count.kept += 1;
            if (what !== 'default' && what.add) expect(has).toContain(what.add);
            if (what !== 'default' && what.remove) expect(has).not.toContain(what.remove);
          } else if (sends > before) count.failed += 1;
          isSound();
        }),
      );
      isSound();
      if (random(3) === 0) await new Promise((resolve) => setTimeout(resolve));
    }
    await Promise.all(saving);
    if (titles().includes(reverted)) count.dropped += 1;
    for (const alert of alerts.dialogs) alerts.close(alert);
    // 저장된 모양 그대로 듣는다. 합칠 때 버리거나 돌려받는 키가 없다.
    for (const [action, saved] of Object.entries(custom())) {
      expect(shown(action as Action)).toEqual(saved);
    }
    expect(settings.current).toEqual(stored);
  }
  expect(Math.min(count.kept, count.failed, count.dropped), JSON.stringify(count)).toBeGreaterThan(
    20,
  );
});
