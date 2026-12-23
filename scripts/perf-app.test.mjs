import assert from 'node:assert/strict';
import { test } from 'node:test';
import { between, parseMarks, report, spans, transfers } from './perf-app.mjs';

const marks = (...list) => list.map(([name, at]) => ({ name, at }));

test('앱의 기록에서 다 쓴 줄만 읽는다', () => {
  const text = '{"name":"start","at":1.5}\n{"name":"file_open","at":2}\n{"name":"pa';
  assert.deepEqual(parseMarks(text), marks(['start', 1.5], ['file_open', 2]));
  assert.deepEqual(parseMarks(''), []);
});

test('구간은 시작한 뒤에 처음 나온 끝까지다', () => {
  const all = marks(['page_shown', 5], ['file_open', 10], ['page_shown', 40], ['page_shown', 90]);
  assert.equal(between(all, 'file_open', 'page_shown'), 30);
  assert.equal(between(all, 'file_open', 'index_ready'), null);
  assert.equal(between(all, 'start', 'page_shown'), null);
});

test('끝나지 않은 구간은 세지 않는다', () => {
  const all = marks(['segment_start', 1], ['segment_end', 4], ['segment_start', 10]);
  assert.deepEqual(spans(all, 'segment'), [3]);
});

test('IPC 시간은 웹뷰가 기다린 시간에서 Rust의 시간을 뺀 것이다', () => {
  // 두 시계가 1,000ms 어긋나 있다.
  const web = marks(['segment_start', 0], ['segment_end', 9]);
  const rust = marks(['segment_start', 1002], ['segment_end', 1006]);
  assert.deepEqual(transfers(web, rust), [5]);
  assert.deepEqual(transfers(web, []), [], '짝이 맞지 않으면 재지 못한 것이다');
});

test('읽는 사이에 잠깐 늘었다 줄어든 Rust 메모리도 요약에 나온다', () => {
  const size = (now, peak) => ({
    count: 1,
    private: now,
    peak_private: peak,
    working: now,
    peak_working: peak,
  });
  const at = (now, peak) => ({
    rust: size(now, peak),
    renderer: size(90, 95),
    all: size(200, 210),
  });
  const lines = report({
    conditions: { mode: 'warm' },
    books: 1000,
    alone: [400],
    starts: [{ total: 900, before_run: 50, webview: 600, page: 200, draw: 50, list: 12 }],
    opens: {},
    reading: {
      first: { total: 150, rust: 9 },
      index: 3000,
      segment: { rust: [1], transfer: [1] },
      turns: { inside: [10], across: [20] },
      frames: [{ gap: 16, task: 0 }],
      memory: { before: at(20, 22), after_turns: at(24, 61.5), after_scroll: at(23, 61.5) },
    },
  });
  assert.ok(
    lines.includes('Rust 메모리가 가장 늘었을 때(NF-PERF-08, 색인하는 동안 포함): +41.5MB'),
    lines.join('\n'),
  );
});

test('콜드 결과에는 읽기 측정이 없어도 요약을 만든다', () => {
  const lines = report({
    conditions: { mode: 'cold' },
    books: 1000,
    alone: [400],
    starts: [{ total: 900, before_run: 50, webview: 600, page: 200, draw: 50, list: 12 }],
    opens: { 'utf8-start-50': [{ total: 150, rust: 9 }] },
  });
  assert.equal(lines[0], 'mode=cold');
  assert.ok(
    lines.includes('앱 시작 → 서재(NF-PERF-11), 가장 느린 값: 450.0ms'),
    '드라이버 없이 띄운 값에 그리는 시간을 더한다',
  );
  assert.ok(
    lines.includes(
      '파일 고름 → 첫 화면, utf8-start-50: 1번, 중앙값 150.0ms, p95 150.0ms, 최대 150.0ms',
    ),
  );
});
