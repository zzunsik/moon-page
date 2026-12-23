import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { Channel } from '../ipc/commands';
import type { SearchEvent } from '../ipc/types/SearchEvent';
import type { SearchHit } from '../ipc/types/SearchHit';
import { BookSearch } from './search.svelte';

/** 아직 번호를 받지 않은 검색. */
interface Started {
  query: string;
  order: number;
  send: (event: SearchEvent) => void;
  answer: (id: number) => void;
  fail: (reason: unknown) => void;
}
let started: Started[];
let cancelled: number[];
let gone: number[];
let errors: unknown[];
let byte: number;
let search: BookSearch;

beforeEach(() => {
  [started, cancelled, gone, errors, byte] = [[], [], [], [], 0];
  mockIPC((command, args) => {
    if (command === 'search_cancel') {
      cancelled.push((args as { search: number }).search);
      return null;
    }
    const { query, order, results } = args as {
      query: string;
      order: number;
      results: Channel<SearchEvent>;
    };
    return new Promise((answer, fail) => {
      started.push({ query, order, send: (event) => results.onmessage(event), answer, fail });
    });
  });
  search = new BookSearch({
    session: () => 1,
    byte: () => byte,
    go: (hit) => gone.push(hit.byte),
    onclear: () => {},
    onerror: (reason) => errors.push(reason),
  });
});

afterEach(clearMocks);

const hits = (...bytes: number[]): SearchEvent => ({
  type: 'hits',
  items: bytes.map((byte): SearchHit => ({ byte, before: '', match: '달', after: '' })),
});
const done: SearchEvent = { type: 'done', total: 0, truncated: false };
const start = (query: string) => {
  search.query = query;
  search.start();
  return started[started.length - 1];
};
const found = () => search.hits.map(({ byte }) => byte);
const settled = () => new Promise((resolve) => setTimeout(resolve));

it('앞 검색의 결과가 새 검색의 결과보다 늦게 와도 섞이지 않는다', async () => {
  const first = start('달');
  first.send(hits(1, 2));
  const second = start('별');
  second.send(hits(30));
  first.send(hits(3));
  first.send({ type: 'cancelled' });
  expect(found()).toEqual([30]);
  expect(search.status).toBe('searching');

  second.send(hits(40));
  second.send(done);
  first.send(hits(4));
  expect(found()).toEqual([30, 40]);
  expect(search.status).toBe('done');

  // 앞 검색의 번호가 이제야 와도 그것만 멈춘다.
  second.answer(2);
  first.answer(1);
  await settled();
  expect(cancelled).toEqual([1]);
});

it('누른 차례대로 순번을 매긴다', () => {
  expect(['달', '별', '달'].map((query) => start(query).order)).toEqual([1, 2, 3]);
});

it('늦게 온 앞 검색의 실패는 새 검색을 건드리지 않는다', async () => {
  const first = start('달');
  const second = start('별');
  first.fail({ code: 'internal', retry: false });
  first.send({ type: 'failed', code: 'io' });
  await settled();
  second.send(hits(5));
  expect([errors, search.status, found()]).toEqual([[], 'searching', [5]]);
});

it('취소하면 찾은 것은 남기고 뒤에 온 것은 버린다', () => {
  const running = start('달');
  running.send(hits(1));
  search.cancel();
  running.send(hits(2));
  running.send(done);
  expect([search.status, found()]).toEqual(['stopped', [1]]);
});

it('빈칸뿐이면 보내지 않고, 너무 길다는 답은 칸 아래에 보인다', async () => {
  search.query = ' 　';
  search.start();
  expect([started.length, search.problem]).toEqual([0, '찾을 말을 입력하세요.']);

  start('달'.repeat(1_001)).fail({ code: 'input_too_long', retry: false });
  await settled();
  expect([search.status, search.problem, errors]).toEqual([
    'idle',
    '검색어는 1,000자까지 쓸 수 있습니다.',
    [],
  ]);
});

it('처음에는 읽는 자리에서 가장 가까운 결과로 가고 끝에서는 멈춘다', () => {
  start('달').send(hits(10, 20, 30));
  const from = (at: number, direction: 'next' | 'prev') => {
    [byte, search.picked, gone.length] = [at, null, 0];
    search.step(direction);
    return gone[0];
  };
  expect([from(0, 'next'), from(20, 'next'), from(21, 'next'), from(31, 'next')]).toEqual([
    10, 20, 30, 10,
  ]);
  expect([from(35, 'prev'), from(20, 'prev'), from(5, 'prev')]).toEqual([30, 20, 30]);

  from(21, 'next');
  search.step('next');
  expect([gone, search.picked]).toEqual([[30], 2]);
  search.step('prev');
  search.step('prev');
  search.step('prev');
  expect([gone, search.picked]).toEqual([[30, 20, 10], 0]);
});
