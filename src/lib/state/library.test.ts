import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { mockBooks, mockLibrary } from '../ipc/mock/library';
import type { LibrarySort } from '../ipc/types/LibrarySort';
import type { LibraryView } from '../ipc/types/LibraryView';
import { alerts } from './alerts.svelte';
import { LibraryState } from './library.svelte';

/** 아직 답하지 않은 명령. */
interface Pending {
  command: string;
  sort?: LibrarySort;
  answer: (value: LibraryView | null) => void;
  fail: (reason: unknown) => void;
}
let pending: Pending[];
let library: LibraryState;

beforeEach(() => {
  pending = [];
  mockIPC(
    (command, args) =>
      new Promise((answer, fail) => {
        pending.push({ command, sort: (args as { sort?: LibrarySort }).sort, answer, fail });
      }),
  );
  library = new LibraryState();
});

afterEach(() => {
  for (const alert of alerts.dialogs) alerts.close(alert);
  clearMocks();
});

const commands = () => pending.map(({ command }) => command);

it('정렬을 잇달아 바꾸면 늦게 온 앞의 목록을 버린다', async () => {
  const first = library.load('title');
  const second = library.load('added');
  const [title, added] = pending;
  const view = mockLibrary(mockBooks, 'added');

  added.answer(view);
  await second;
  title.answer(mockLibrary(mockBooks, 'title'));
  await first;

  expect(library.current).toEqual(view);
});

it('늦게 온 앞의 오류는 알리지 않는다', async () => {
  const first = library.load('title');
  const second = library.load('added');
  const [title, added] = pending;

  added.answer(mockLibrary(mockBooks, 'added'));
  await second;
  title.fail({ code: 'internal', retry: false });
  await first;

  expect(library.failed).toBe(false);
  expect(alerts.dialogs).toEqual([]);
});

it('파일을 고르는 동안 다시 찾기를 또 눌러도 창을 하나만 띄운다', async () => {
  const first = library.relocate(5);
  const again = library.relocate(5);
  expect(commands()).toEqual(['library_relocate']);
  expect(await again).toBe(false);

  // 고르지 않고 닫은 뒤에는 다시 고를 수 있다.
  pending[0].fail({ code: 'cancelled', retry: false });
  expect(await first).toBe(false);
  void library.relocate(5);
  expect(commands()).toEqual(['library_relocate', 'library_relocate']);
});
