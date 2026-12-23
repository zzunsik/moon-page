import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { LIMIT, medians, readResults, regressions } from './perf-check.mjs';

const dir = mkdtempSync(join(tmpdir(), 'moon-page-perf-'));
after(() => rmSync(dir, { recursive: true, force: true }));

test('기준값의 5배까지는 통과하고 넘으면 실패한다', () => {
  assert.equal(LIMIT, 5);
  assert.deepEqual(regressions({ index: 5e6 }, { index: 1e6 }), []);
  assert.deepEqual(regressions({ index: 0.1e6 }, { index: 1e6 }), []);
  assert.deepEqual(regressions({ index: 5.1e6, hash: 1 }, { index: 1e6, hash: 1 }), [
    'index: 5.10ms, 기준값 1.00ms의 5.1배',
  ]);
  assert.deepEqual(regressions({ index: 12e9 }, { index: 2e9 }), [
    'index: 12000ms, 기준값 2000ms의 6.0배',
  ]);
});

test('벤치와 기준값이 어긋나면 실패한다', () => {
  const [gone, added] = regressions({ added: 1 }, { gone: 1 });
  assert.match(gone, /^gone: 결과가 없습니다/);
  assert.match(added, /^added: 기준값이 없습니다/);
  assert.equal(regressions({ index: NaN }, { index: 1 }).length, 1);
});

test('새 기준값은 벤치마다 되풀이한 값의 중앙값이다', () => {
  const runs = [{ b: 3, a: 10 }, { b: 1, a: 1000 }, { b: 2, a: 20 }]; // prettier-ignore
  assert.deepEqual(medians(runs), { a: 20, b: 2 });
  assert.throws(() => medians([{ a: 1 }, {}]), /a의 값이 없는 회차/);
});

test('이번에 돌린 결과(new)만 벤치의 전체 이름으로 읽는다', () => {
  const write = (path, id, time) => {
    mkdirSync(join(dir, path), { recursive: true });
    writeFileSync(join(dir, path, 'benchmark.json'), JSON.stringify({ full_id: id }));
    const estimates = { mean: { point_estimate: 1 }, median: { point_estimate: time } };
    writeFileSync(join(dir, path, 'estimates.json'), JSON.stringify(estimates));
  };
  write('index/UTF-8_50MB/new', 'index/UTF-8/50MB', 5);
  write('index/UTF-8_50MB/base', 'index/UTF-8/50MB', 7);
  write('aux_hash/new', 'aux_hash', 3);
  assert.deepEqual(readResults(dir), { 'index/UTF-8/50MB': 5, aux_hash: 3 });
});

test('기준값마다 perf:rust가 돌리는 벤치 파일이 있다', () => {
  const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
  const command = JSON.parse(read('package.json')).scripts['perf:rust'];
  const benches = [...command.matchAll(/--bench (\S+)/g)].map(([, name]) => name);
  const manifest = [
    ...read('crates/moon-text/Cargo.toml').matchAll(/\[\[bench\]\]\nname = "(.+)"/g),
  ];
  assert.deepEqual(benches.toSorted(), manifest.map(([, name]) => name).toSorted());
});
