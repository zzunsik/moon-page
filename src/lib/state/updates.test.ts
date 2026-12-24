import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, expect, it } from 'vitest';
import { mockSettings } from '../ipc/mock/settings';
import { mockUpdateStatus } from '../ipc/mock/update';
import { Updates } from './updates.svelte';

afterEach(clearMocks);

it('저장이 끝나기 전에 다시 눌러도 저장과 확인은 한 번씩이다', async () => {
  const calls: string[] = [];
  const saving: (() => void)[] = [];
  const finishSaving = async () => {
    await new Promise((resolve) => setTimeout(resolve));
    for (const finish of saving.splice(0)) finish();
  };
  mockIPC((cmd) => {
    calls.push(cmd);
    if (cmd === 'app_update_check_now') return mockUpdateStatus;
    return new Promise((resolve) => saving.push(() => resolve(mockSettings)));
  });
  const updates = new Updates();
  updates.asking = true;

  const answers = [updates.answer(true), updates.answer(true)];
  await finishSaving();
  // 막지 않으면 두 번째 저장이 앞의 것이 끝난 뒤에 나간다.
  await finishSaving();
  await Promise.all(answers);

  expect(calls).toEqual(['settings_set', 'app_update_check_now']);
  expect(updates.asking).toBe(false);
  expect(updates.available).toBe('9.9.0');
});
