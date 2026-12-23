#!/usr/bin/env node
// Rust 벤치를 짧게 돌려 크게 느려진 것을 잡는다(docs/architecture.md 9장). CI의 perf job이 부른다.
// 수치 목표(NF-PERF)를 판정하지 않는다. 기준값은 CI의 Windows 러너에서 잰 것이라 다른 PC에서는 뜻이 없다.
//
// 사용: node scripts/perf-check.mjs                     기준값의 5배를 넘은 벤치가 있으면 실패한다
//       node scripts/perf-check.mjs --repeat <횟수> <파일>  되풀이해 잰 값을 파일에 쓴다. 판정하지 않는다
//       node scripts/perf-check.mjs --record <파일>...     그 값들의 중앙값을 새 기준값으로 적는다
// 종료 코드: 0 통과, 1 느려졌거나 기준값과 벤치가 어긋남, 2 사용법·cargo 오류.

import './node-version.mjs';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { percentile } from './perf-stats.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const baselinePath = join(root, 'scripts/perf-baseline.json');
/** 손으로 돌린 벤치의 결과(target/criterion)와 섞이지 않게 따로 둔다. */
const resultsDir = join(root, 'target/perf/criterion');

/** 기준값의 몇 배까지 봐주는지. 러너마다 빠르기가 달라 작은 차이는 판정하지 않는다. */
export const LIMIT = 5;

/** @typedef {Record<string, number>} Times 벤치 이름마다 걸린 시간(ns) */

/**
 * 기준값과 맞지 않는 벤치마다 그 까닭을 돌려준다.
 *
 * @param {Times} times @param {Times} baseline
 */
export function regressions(times, baseline) {
  const problems = [];
  for (const name of new Set([...Object.keys(baseline), ...Object.keys(times)])) {
    const [time, base] = [times[name], baseline[name]];
    if (time === undefined) {
      problems.push(`${name}: 결과가 없습니다. 벤치를 지웠으면 기준값에서도 지웁니다`);
    } else if (base === undefined) {
      problems.push(`${name}: 기준값이 없습니다. docs/testing.md "성능"대로 기준값을 다시 잽니다`);
    } else if (!(time <= base * LIMIT)) {
      problems.push(`${name}: ${ms(time)}, 기준값 ${ms(base)}의 ${(time / base).toFixed(1)}배`);
    }
  }
  return problems;
}

/** 되풀이해 잰 값들의 중앙값. @param {Times[]} runs @returns {Times} */
export function medians(runs) {
  const names = [...new Set(runs.flatMap((run) => Object.keys(run)))].sort();
  return Object.fromEntries(
    names.map((name) => {
      const values = runs.map((run) => run[name]);
      if (values.includes(undefined)) throw new Error(`${name}의 값이 없는 회차가 있습니다`);
      return [name, Math.round(percentile(values, 0.5))];
    }),
  );
}

const ms = (/** @type {number} */ ns) =>
  `${ns < 1e9 ? (ns / 1e6).toPrecision(3) : Math.round(ns / 1e6)}ms`;

/** criterion이 폴더에 남긴 결과를 읽는다. @param {string} dir @returns {Times} */
export function readResults(dir) {
  const found = readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((path) =>
    /(^|[\\/])new[\\/]benchmark\.json$/.test(path),
  );
  const read = (/** @type {string[]} */ ...path) =>
    JSON.parse(readFileSync(join(dir, ...path), 'utf8'));
  return Object.fromEntries(
    found.map((path) => [
      read(path).full_id,
      read(path, '..', 'estimates.json').median.point_estimate,
    ]),
  );
}

/** @returns {Times} */
function bench() {
  const { scripts } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const [command, ...args] = scripts['perf:rust'].split(' ');
  rmSync(resultsDir, { recursive: true, force: true });
  const { status } = spawnSync(command, [...args, '--', '--quick', '--noplot'], {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, CRITERION_HOME: resultsDir },
  });
  if (status !== 0) {
    console.error('벤치를 돌리지 못했습니다.');
    process.exit(2);
  }
  return readResults(resultsDir);
}

function main([option, ...rest]) {
  if (option === undefined) {
    const baseline = JSON.parse(readFileSync(baselinePath, 'utf8'));
    const times = bench();
    for (const [name, time] of Object.entries(times)) {
      const ratio = baseline[name] ? ` (기준값의 ${(time / baseline[name]).toFixed(2)}배)` : '';
      console.log(`${name}: ${ms(time)}${ratio}`);
    }
    const problems = regressions(times, baseline);
    if (problems.length === 0) {
      console.log(`모두 기준값의 ${LIMIT}배 안입니다.`);
      return 0;
    }
    console.error(`기준값(scripts/perf-baseline.json)과 맞지 않습니다. 상한은 ${LIMIT}배입니다:`);
    for (const problem of problems) console.error(`- ${problem}`);
    return 1;
  }
  if (option === '--repeat' && rest.length === 2 && Number(rest[0]) > 0) {
    const runs = Array.from({ length: Number(rest[0]) }, bench);
    writeFileSync(rest[1], JSON.stringify(runs, null, 2) + '\n');
    return 0;
  }
  if (option === '--record' && rest.length > 0) {
    const runs = rest.flatMap((path) => JSON.parse(readFileSync(path, 'utf8')));
    const baseline = medians(runs);
    writeFileSync(baselinePath, JSON.stringify(baseline, null, 2) + '\n');
    console.log(`| 벤치 | 기준값(중앙값) | 가장 빠름 | 가장 느림 | 느림 ÷ 기준값 |`);
    console.log('|---|---:|---:|---:|---:|');
    for (const [name, base] of Object.entries(baseline)) {
      const values = runs.map((run) => run[name]);
      const [low, high] = [Math.min(...values), Math.max(...values)];
      const spread = (high / base).toFixed(2);
      console.log(`| ${name} | ${ms(base)} | ${ms(low)} | ${ms(high)} | ${spread} |`);
    }
    console.log(`\n${runs.length}번 잰 값입니다.`);
    return 0;
  }
  console.error('사용: node scripts/perf-check.mjs [--repeat <횟수> <파일> | --record <파일>...]');
  return 2;
}

if (import.meta.main) process.exitCode = main(process.argv.slice(2));
