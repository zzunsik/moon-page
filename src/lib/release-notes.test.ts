import { describe, expect, it } from 'vitest';
import changelog from '../../CHANGELOG.md?raw';
import { compareVersions, parseChangelog, releasesSince, type Release } from './release-notes';

/** 글만 이은 것. 모양은 뺀다. */
const textOf = (spans: { text: string }[]) => spans.map(({ text }) => text).join('');
/** 구간마다 종류와 글을 한 줄씩 적는다. */
const linesOf = ({ blocks }: Release) =>
  blocks.flatMap((block) =>
    block.type === 'list'
      ? block.items.map((item) => `- ${textOf(item)}`)
      : [`${block.type === 'heading' ? '# ' : ''}${textOf(block.spans)}`],
  );
const release = (version: string): Release => ({ version, date: null, blocks: [] });
const versions = (releases: readonly Release[]) => releases.map(({ version }) => version);

describe('parseChangelog', () => {
  it('버전마다 날짜, 소제목, 문단, 목록을 적힌 차례대로 읽고 머리말은 뺀다', () => {
    const source = [
      '# 변경 기록',
      '',
      '머리말이다.',
      '',
      '- 머리말의 목록',
      '',
      '## 0.2.0 - 2027-01-10',
      '',
      '등대를 고쳤습니다.',
      '',
      '### 읽기',
      '',
      '- 첫 항목',
      '- 둘째 항목',
      '',
      '### 서재',
      '- 붙어 있는 항목',
      '## 0.1.0',
      '- 마지막 항목',
    ];
    for (const newline of ['\n', '\r\n']) {
      expect(parseChangelog(source.join(newline))).toEqual([
        {
          version: '0.2.0',
          date: '2027-01-10',
          blocks: [
            { type: 'paragraph', spans: [{ text: '등대를 고쳤습니다.' }] },
            { type: 'heading', spans: [{ text: '읽기' }] },
            { type: 'list', items: [[{ text: '첫 항목' }], [{ text: '둘째 항목' }]] },
            { type: 'heading', spans: [{ text: '서재' }] },
            { type: 'list', items: [[{ text: '붙어 있는 항목' }]] },
          ],
        },
        {
          version: '0.1.0',
          date: null,
          blocks: [{ type: 'list', items: [[{ text: '마지막 항목' }]] }],
        },
      ]);
    }
  });

  it('줄을 바꿔 쓴 항목과 문단은 하나로 잇는다', () => {
    const [only] = parseChangelog(
      '## 1.0.0\n긴 문단이\n이어진다.\n\n- 긴 항목이\n  이어진다.\n- 다음',
    );
    expect(linesOf(only)).toEqual(['긴 문단이 이어진다.', '- 긴 항목이 이어진다.', '- 다음']);
  });

  it('링크는 글자만 남기고 단추 이름의 대괄호와 HTML은 글자 그대로 둔다', () => {
    const [only] = parseChangelog(
      [
        '## 1.0.0',
        '- [파일 열기]를 누르고 [릴리스 노트](docs/a.md)의 "한계"를 본다',
        '- **굵은 [링크](https://example.com)** 뒤의 `코드`와 \\*별표\\*',
        '- <b>등대</b> <img src=x onerror=alert(1)>',
      ].join('\n'),
    );
    expect(only.blocks).toEqual([
      {
        type: 'list',
        items: [
          [{ text: '[파일 열기]를 누르고 릴리스 노트의 "한계"를 본다' }],
          [
            { text: '굵은 링크', style: 'strong' },
            { text: ' 뒤의 ' },
            { text: '코드', style: 'code' },
            { text: '와 *별표*' },
          ],
          [{ text: '<b>등대</b> <img src=x onerror=alert(1)>' }],
        ],
      },
    ]);
  });

  it('버전이 없는 글에서는 아무것도 나오지 않는다', () => {
    expect(parseChangelog('')).toEqual([]);
    expect(parseChangelog('# 변경 기록\n\n- 머리말뿐이다')).toEqual([]);
  });
});

describe('실제 CHANGELOG.md', () => {
  const releases = parseChangelog(changelog);

  /** 구현과 따로, 줄의 앞머리 기호와 글 안의 기호만 지운다. */
  const plain = (line: string) =>
    line
      .replace(/\[([^[\]]+)\]\([^()]*\)/g, '$1')
      .replace(/\*\*|`/g, '')
      .replace(/\\(?=[!-/:-@[-`{-~])/g, '');
  const source = changelog.split(/\r?\n/);
  const isRelease = (line: string) => line.startsWith('## ');
  const first = source.findIndex(isRelease);

  it('모든 버전의 번호와 날짜가 적힌 차례대로 있다', () => {
    const titles = source.filter(isRelease).map((line) => line.slice(3).trim());
    expect(titles.length).toBeGreaterThan(1);
    expect(releases.map(({ version, date }) => `${version} - ${date}`)).toEqual(titles);
    for (const { date } of releases) expect(date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('소제목, 문단, 목록의 글이 빠짐없이 있다', () => {
    const written = source
      .slice(first)
      .filter((line) => line.trim() !== '' && !isRelease(line))
      .map((line) => plain(line.replace(/^#{3,} +/, '# ').trim()));
    // 여러 줄에 걸친 항목은 한 줄로 이어지므로 이은 글로 견준다.
    expect(releases.flatMap(linesOf).join(' ')).toBe(written.join(' '));
  });

  it('버전마다 보일 글이 있고 마크다운 기호가 남지 않는다', () => {
    for (const each of releases) {
      const lines = linesOf(each).map((line) => line.replace(/^[#-] /, ''));
      expect(lines.length, each.version).toBeGreaterThan(0);
      for (const line of lines) expect(line).not.toMatch(/^\s*(#|[-*+] |\d+\. |>)|\*\*|`|\]\(|^$/);
    }
  });
});

describe('releasesSince', () => {
  const all = ['0.3.0', '0.2.0', '0.1.1', '0.1.0'].map(release);

  it('확인한 버전 다음부터 지금 버전까지 새것부터다', () => {
    expect(versions(releasesSince(all, '0.2.0', '0.1.0'))).toEqual(['0.2.0', '0.1.1']);
    expect(versions(releasesSince(all, '0.2.0', '0.1.1'))).toEqual(['0.2.0']);
  });

  it('어디까지 확인했는지 모르면 지금 버전뿐이다', () => {
    expect(versions(releasesSince(all, '0.2.0', null))).toEqual(['0.2.0']);
  });

  it('지금 버전의 글이 없으면 비어 있다', () => {
    expect(releasesSince(all, '0.2.0-rc.1', null)).toEqual([]);
    expect(releasesSince(all, '0.4.0', '0.3.0')).toEqual([]);
  });

  it('글자 순서가 아니라 SemVer로 견준다', () => {
    const tens = ['0.10.0', '0.9.0', '0.2.0'].map(release);
    expect(versions(releasesSince(tens, '0.10.0', '0.9.0'))).toEqual(['0.10.0']);
    expect(versions(releasesSince(tens, '0.10.0', '0.2.0'))).toEqual(['0.10.0', '0.9.0']);
    expect(versions(releasesSince(all, '0.2.0', '0.2.0-rc.1'))).toEqual(['0.2.0']);
  });
});

it('compareVersions는 SemVer의 차례를 따른다', () => {
  // https://semver.org/#spec-item-11 의 예에 번호가 두 자리인 것을 더했다.
  const ascending = [
    '0.9.0',
    '0.10.0',
    '1.0.0-alpha',
    '1.0.0-alpha.1',
    '1.0.0-alpha.beta',
    '1.0.0-beta',
    '1.0.0-beta.2',
    '1.0.0-beta.11',
    '1.0.0-rc.1',
    '1.0.0',
    '2.0.0',
    '2.1.0',
    '2.1.1',
  ];
  for (const [i, one] of ascending.entries()) {
    for (const [j, other] of ascending.entries()) {
      expect(Math.sign(compareVersions(one, other)), `${one} 와 ${other}`).toBe(Math.sign(i - j));
    }
  }
  expect(compareVersions('1.0.0+build.1', '1.0.0')).toBe(0);
});
