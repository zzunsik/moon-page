import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { openChannel } from './channels';

/** Rust가 채널로 보내는 것처럼 콜백을 부른다. */
function send(id: number, index: number, message: string) {
  const internals = (
    window as unknown as {
      __TAURI_INTERNALS__: { runCallback: (id: number, data: unknown) => void };
    }
  ).__TAURI_INTERNALS__;
  internals.runCallback(id, { index, message });
}

beforeEach(() => {
  mockIPC(() => {});
});

afterEach(() => {
  clearMocks();
});

it('보낸 순서대로 받고, 닫은 뒤에 온 메시지는 버린다', () => {
  const received: string[] = [];
  const { channel, close } = openChannel<string>((message) => received.push(message));

  send(channel.id, 1, '둘째');
  send(channel.id, 0, '첫째');
  expect(received).toEqual(['첫째', '둘째']);

  close();
  send(channel.id, 2, '셋째');
  expect(received).toEqual(['첫째', '둘째']);
});
