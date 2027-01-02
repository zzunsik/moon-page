import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, describe, expect, it } from 'vitest';
import type { Release } from '../release-notes';
import { allReleases, ReleaseNotes } from './release-notes.svelte';

afterEach(clearMocks);

const all: Release[] = ['0.2.0', '0.1.1', '0.1.0'].map((version) => ({
  version,
  date: null,
  blocks: [],
}));
const unseen = (notes: ReleaseNotes) => notes.unseen.map(({ version }) => version);

/** 앱이 부른 명령. `fail`이면 명령이 실패한다. */
function recordCalls(fail = false): string[] {
  const calls: string[] = [];
  mockIPC((cmd) => {
    calls.push(cmd);
    if (fail) throw { code: 'db_busy', retry: true };
    return null;
  });
  return calls;
}

describe('ReleaseNotes', () => {
  it('업데이트를 알리기 전에는 보일 것이 없고, 알리면 확인하지 않은 구간만 보인다', () => {
    const calls = recordCalls();
    const notes = new ReleaseNotes(all);
    expect(unseen(notes)).toEqual([]);

    notes.updated('0.2.0', '0.1.0');
    expect(unseen(notes)).toEqual(['0.2.0', '0.1.1']);
    notes.updated('0.2.0', null);
    expect(unseen(notes)).toEqual(['0.2.0']);
    expect(calls, '닫기 전에는 적지 않는다').toEqual([]);
  });

  it('현재 버전의 글이 없으면 보일 것도 없고 적지도 않는다', () => {
    const calls = recordCalls();
    const notes = new ReleaseNotes(all);
    notes.updated('0.3.0-rc.1', null);
    expect(unseen(notes)).toEqual([]);
    expect(calls).toEqual([]);
  });

  it('닫으면 비우고 확인한 것을 한 번 적는다', () => {
    const calls = recordCalls();
    const notes = new ReleaseNotes(all);
    notes.updated('0.2.0', '0.1.1');
    notes.seen();
    expect(unseen(notes)).toEqual([]);
    expect(calls).toEqual(['app_release_notes_seen']);
  });

  // 처리하지 않은 거절이 남으면 vitest가 실패로 끝낸다.
  it('적지 못해도 비운 채로 둔다', async () => {
    const calls = recordCalls(true);
    const notes = new ReleaseNotes(all);
    notes.updated('0.2.0', '0.1.1');
    notes.seen();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(calls).toEqual(['app_release_notes_seen']);
    expect(unseen(notes)).toEqual([]);
  });
});

it('앱에 든 글은 새 버전부터다', () => {
  const numbers = allReleases.map(({ version }) => version);
  expect(numbers.slice(-2)).toEqual(['0.1.1', '0.1.0']);
});
