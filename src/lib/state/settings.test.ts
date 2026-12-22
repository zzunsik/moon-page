import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { SettingsPatch } from '../ipc/commands';
import { mockSettings } from '../ipc/mock/settings';
import { alerts } from './alerts.svelte';
import { SettingsState } from './settings.svelte';

type Reply = (cmd: string, patch: SettingsPatch) => unknown;
let reply: Reply;
let settings: SettingsState;

beforeEach(() => {
  reply = () => mockSettings;
  mockIPC((cmd, args) => reply(cmd, (args as { patch: SettingsPatch }).patch));
  settings = new SettingsState();
});

afterEach(() => {
  for (const alert of alerts.dialogs) alerts.close(alert);
  clearMocks();
});

const failure = (code: string) => () => {
  throw { code, retry: false };
};
const titles = () => alerts.dialogs.map(({ title }) => title);

it('저장소를 열지 못하면 알리고 설정은 비어 있다', async () => {
  reply = failure('db_corrupt');
  await settings.load();

  expect(titles()).toEqual(['저장된 데이터가 손상되었습니다.']);
  expect(settings.current).toBeNull();
  expect(settings.failed).toBe(true);
});

it('저장하면 돌아온 값을 화면에 적용한다', async () => {
  await settings.load();
  reply = (_, patch) => ({ ...mockSettings, ...patch, 'typo.size': 22 });
  await settings.save({ 'theme.name': 'sepia' });

  expect(settings.current).toEqual({ ...mockSettings, 'theme.name': 'sepia', 'typo.size': 22 });
});

it('저장에 실패하면 알리고 미리 보던 색도 저장된 값으로 돌아간다', async () => {
  await settings.load();
  const custom = { background: '#112233', text: '#ddeeff' };
  settings.preview({ 'theme.custom': custom });
  expect(settings.current?.['theme.custom']).toEqual(custom);

  reply = failure('internal');
  await settings.save({ 'theme.custom': custom });

  expect(settings.current).toEqual(mockSettings);
  expect(titles()).toEqual(['예상하지 못한 문제가 생겼습니다.']);
});

it('앞의 저장이 끝난 뒤에 다음 것을 보내고, 앞의 것이 실패해도 이어 간다', async () => {
  await settings.load();
  const sent: unknown[] = [];
  let fail: (reason: unknown) => void = () => {};
  reply = (_, patch) => {
    sent.push(patch['theme.name']);
    if (sent.length > 1) return { ...mockSettings, ...patch };
    return new Promise((_, reject) => (fail = reject));
  };
  const first = settings.save({ 'theme.name': 'dark' });
  const second = settings.save({ 'theme.name': 'sepia' });
  await new Promise((resolve) => setTimeout(resolve));
  expect(sent).toEqual(['dark']);

  fail({ code: 'internal', retry: false });
  await Promise.all([first, second]);
  expect(sent).toEqual(['dark', 'sepia']);
  expect(settings.current?.['theme.name']).toBe('sepia');
});
