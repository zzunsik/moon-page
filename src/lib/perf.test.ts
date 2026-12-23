// @vitest-environment node
import { build, type Rollup } from 'vite';
import { afterEach, expect, test, vi } from 'vitest';

const names = ['library_shown', 'page_shown', 'segment_start', 'segment_end', 'performance.mark'];

/** 앱의 화면을 묶어, 계측에서만 쓰는 말 가운데 결과에 든 것을 돌려준다. */
async function markers(perf: string | undefined): Promise<string[]> {
  vi.stubEnv('VITE_PERF', perf);
  const built = (await build({
    configFile: 'vite.config.ts',
    logLevel: 'error',
    build: { write: false, minify: false },
  })) as Rollup.RollupOutput;
  const code = built.output.map((file) => (file.type === 'chunk' ? file.code : '')).join('\n');
  expect(code).toContain('library_list');
  return names.filter((name) => code.includes(name));
}

afterEach(() => vi.unstubAllEnvs());

test('배포 화면에는 계측이 없고 계측 빌드에만 있다', { timeout: 60_000 }, async () => {
  expect(await markers('1')).toEqual(names);
  expect(await markers(undefined)).toEqual([]);
});
