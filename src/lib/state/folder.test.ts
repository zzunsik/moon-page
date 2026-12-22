import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { Channel } from '../ipc/commands';
import { mockBooks, mockLibrary } from '../ipc/mock/library';
import type { FolderProgress } from '../ipc/types/FolderProgress';
import type { FolderResult } from '../ipc/types/FolderResult';
import { alerts } from './alerts.svelte';
import { FolderState } from './folder.svelte';

let commands: string[];
let progress: Channel<FolderProgress>;
let answer: (result: FolderResult) => void;
let fail: (reason: unknown) => void;
let folder: FolderState;

beforeEach(() => {
  commands = [];
  mockIPC((command, args) => {
    commands.push(command);
    if (command === 'library_list') return mockLibrary(mockBooks, 'recent');
    progress = (args as { progress: Channel<FolderProgress> }).progress;
    return new Promise<FolderResult>((resolve, reject) => {
      answer = resolve;
      fail = reject;
    });
  });
  folder = new FolderState();
});

afterEach(() => {
  for (const alert of alerts.dialogs) alerts.close(alert);
  clearMocks();
});

// Tauri는 채널 메시지끼리의 차례만 보장한다. 알림이 명령의 응답보다 늦을 수 있다.
it('진행 알림이 결과보다 늦게 와도 목록을 다시 받고 결과를 남긴다', async () => {
  const adding = folder.add();
  const result: FolderResult = {
    added: 12,
    skipped_existing: 0,
    skipped_unreadable: 0,
    limit_reached: null,
    cancelled: false,
  };
  answer(result);
  await adding;
  progress.onmessage({ scanned: 0, added: 0, skipped: 0 });

  expect(commands).toEqual(['library_add_folder', 'library_list']);
  expect(folder.progress).toBeNull();
  expect(folder.result).toEqual(result);
});

it('진행 알림 없이 실패해도 그 앞에 넣은 책을 보이게 목록을 다시 받는다', async () => {
  const adding = folder.add();
  fail({ code: 'internal', retry: false });
  await adding;

  expect(commands).toEqual(['library_add_folder', 'library_list']);
});

it('폴더를 고르지 않으면 목록을 다시 받지 않는다', async () => {
  const adding = folder.add();
  fail({ code: 'cancelled', retry: false });
  await adding;

  expect(commands).toEqual(['library_add_folder']);
});
