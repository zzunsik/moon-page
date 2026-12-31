import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { FolderCheck } from '../ipc/types/FolderCheck';
import type { LibraryView } from '../ipc/types/LibraryView';
import type { MovedFolder } from '../ipc/types/MovedFolder';
import { alerts } from './alerts.svelte';
import { library } from './library.svelte';
import { MovedFoldersState, REST_MS } from './moved-folders.svelte';
import { view } from './view.svelte';

const novels: MovedFolder = { change: 0, group: 1, title: '소설', name: '장편' };
const travel: MovedFolder = { change: 1, group: 2, title: '여행', name: '길' };
const shelf: LibraryView = {
  continue: null,
  items: [],
  groups: [
    { group: 1, title: '소설', folder: true },
    { group: 2, title: '여행', folder: true },
  ],
};

let commands: string[];
let found: FolderCheck | null;
/** 비었으면 바로 답하고, 있으면 찾기의 답을 여기에 붙잡는다. */
let held: ((check: FolderCheck | null) => void)[] | null;
let applied: number;
let picked: (found: MovedFolder | null) => void;
let folders: MovedFoldersState;

const checks = () => commands.filter((each) => each === 'library_check_folders').length;
const names = () => folders.asked.map(({ name }) => name);

beforeEach(() => {
  vi.useFakeTimers();
  commands = [];
  found = { moved: [novels], lost: [1] };
  held = null;
  applied = 1;
  library.current = shelf;
  mockIPC((command) => {
    commands.push(command);
    if (command === 'library_list') return shelf;
    if (command === 'library_resolve_folders') return applied;
    if (command === 'library_find_folder') return new Promise((resolve) => (picked = resolve));
    if (!held) return found;
    return new Promise((resolve) => held!.push(resolve));
  });
  folders = new MovedFoldersState();
});

afterEach(() => {
  for (const alert of [...alerts.dialogs, ...alerts.bands]) alerts.close(alert);
  view.showLibrary();
  library.current = null;
  clearMocks();
  vi.useRealTimers();
});

it('등록한 폴더가 없으면 찾지 않는다', async () => {
  library.current = { ...shelf, groups: [{ group: 1, title: '밤' }] };
  await folders.check();
  expect(checks()).toBe(0);
});

it('창으로 돌아오면 30초에 한 번까지 보고, 일찍 돌아왔으면 30초가 됐을 때 본다', async () => {
  await folders.check();
  await vi.advanceTimersByTimeAsync(10_000);
  for (let i = 0; i < 5; i += 1) folders.returned();
  await vi.advanceTimersByTimeAsync(REST_MS - 10_001);
  expect(checks()).toBe(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(checks()).toBe(2);
  // 돌아오지 않으면 더 보지 않는다.
  await vi.advanceTimersByTimeAsync(10 * REST_MS);
  expect(checks()).toBe(2);
  folders.returned();
  await vi.advanceTimersByTimeAsync(0);
  expect(checks()).toBe(3);
});

it('읽는 중에는 창으로 돌아와도 보지 않고, 기다리던 것도 그만둔다', async () => {
  await folders.check();
  folders.returned();
  view.openBook(1);
  folders.returned();
  await vi.advanceTimersByTimeAsync(2 * REST_MS);
  expect(checks()).toBe(1);
});

it('찾는 동안 또 부탁받으면 겹쳐 돌지 않고, 앞의 답을 버리고 다시 본다', async () => {
  held = [];
  void folders.check();
  await vi.advanceTimersByTimeAsync(0);
  void folders.check();
  void folders.check();
  await vi.advanceTimersByTimeAsync(0);
  expect(checks()).toBe(1);
  held[0]({ moved: [novels], lost: [1] });
  await vi.advanceTimersByTimeAsync(0);
  expect(names()).toEqual([]);
  expect(checks()).toBe(2);
  held[1]({ moved: [travel], lost: [2] });
  await vi.advanceTimersByTimeAsync(0);
  expect(names()).toEqual(['길']);
  expect(checks()).toBe(2);
});

it('그만둔 찾기의 답은 보이던 것을 지우지 않는다', async () => {
  await folders.check();
  found = null;
  await folders.check();
  expect(names()).toEqual(['장편']);
});

it('닫은 변경은 다시 묻지 않지만 새 변경은 묻는다', async () => {
  await folders.check();
  folders.dismiss();
  await folders.check();
  expect(names()).toEqual([]);
  found = { moved: [novels, travel], lost: [1, 2] };
  await folders.check();
  expect(names()).toEqual(['길']);
});

it('묶음을 풀면 묻던 것도 사라진다', async () => {
  await folders.check();
  library.current = { ...shelf, groups: shelf.groups!.slice(1) };
  expect(names()).toEqual([]);
});

it('답하는 사이 또 바뀐 폴더의 수를 알리고 목록과 폴더를 다시 본다', async () => {
  await folders.check();
  applied = 0;
  found = { moved: [{ ...novels, change: 5, name: '단편' }], lost: [1] };
  await folders.resolve([{ change: 0, keep: false }]);
  await vi.advanceTimersByTimeAsync(0);
  expect(folders.late).toBe(1);
  expect(names()).toEqual(['단편']);
  expect(commands).toEqual([
    'library_check_folders',
    'library_resolve_folders',
    'library_list',
    'library_check_folders',
  ]);
});

it('읽는 중에 답하면 목록은 서재로 돌아올 때 받는다', async () => {
  await folders.check();
  view.openBook(1);
  await folders.resolve([{ change: 0, keep: true }]);
  expect(names()).toEqual([]);
  expect(commands).toEqual(['library_check_folders', 'library_resolve_folders']);
});

it('다시 찾은 폴더는 서재에서만 묻고, 제자리에 있으면 목록을 다시 받는다', async () => {
  const find = async (answer: MovedFolder | null) => {
    void folders.find(1);
    // 창을 고르는 동안 또 누른 것은 받지 않는다.
    void folders.find(1);
    await vi.advanceTimersByTimeAsync(0);
    picked(answer);
    await vi.advanceTimersByTimeAsync(0);
  };
  await find(novels);
  expect(folders.choosing).toEqual([novels]);
  folders.choosing = null;
  await find(null);
  expect(folders.choosing).toBe(null);
  expect(commands).toEqual([
    'library_find_folder',
    'library_find_folder',
    'library_list',
    'library_check_folders',
  ]);
  void folders.find(1);
  await vi.advanceTimersByTimeAsync(0);
  view.openBook(1);
  picked(novels);
  await vi.advanceTimersByTimeAsync(0);
  expect(folders.choosing).toBe(null);
});
