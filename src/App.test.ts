import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it } from 'vitest';
import App from './App.svelte';
import { mockAppInfo } from './lib/ipc/mock/app';

describe('시작 화면', () => {
  afterEach(() => {
    clearMocks();
  });

  it('앱 이름과 Rust 명령에서 받은 버전을 보여 준다', async () => {
    const calls: string[] = [];
    mockIPC((cmd) => {
      calls.push(cmd);
      if (cmd === 'app_info') {
        return mockAppInfo;
      }
      throw new Error(`예상하지 못한 명령: ${cmd}`);
    });

    render(App);

    expect(screen.getByRole('heading', { level: 1, name: 'Moon Page' })).toBeInTheDocument();
    expect(await screen.findByText('버전 9.8.7')).toBeInTheDocument();
    expect(calls).toEqual(['app_info']);
  });

  it('명령이 실패하면 안내 문구를 보여 준다', async () => {
    mockIPC(() => {
      throw new Error('실패');
    });

    render(App);

    expect(await screen.findByText('버전을 불러오지 못했습니다.')).toBeInTheDocument();
  });
});
