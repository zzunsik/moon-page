import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it } from 'vitest';
import App from './App.svelte';
import { mockAppInfo } from './lib/ipc/mock/app';

/** 화면이 부른 명령의 답이 오고 다시 그려질 때까지 기다린다. */
const answered = () => new Promise((done) => setTimeout(done));

describe('서재 화면', () => {
  afterEach(() => {
    clearMocks();
  });

  it('제목을 보여 주고, 버전은 묻지도 보여 주지도 않는다', async () => {
    const calls: string[] = [];
    mockIPC((cmd) => {
      calls.push(cmd);
      if (cmd === 'app_info') {
        return mockAppInfo;
      }
      throw new Error(`예상하지 못한 명령: ${cmd}`);
    });

    render(App);
    await answered();

    expect(screen.getByRole('heading', { level: 1, name: '서재' })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/버전|Moon Page/);
    expect(calls).toEqual([]);
  });

  it('명령이 실패해도 버전에 관한 안내를 보여 주지 않는다', async () => {
    mockIPC(() => {
      throw new Error('실패');
    });

    render(App);
    await answered();

    expect(screen.getByRole('heading', { level: 1, name: '서재' })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/버전/);
  });
});
