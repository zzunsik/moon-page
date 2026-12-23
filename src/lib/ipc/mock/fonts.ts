import type { FontInfo } from '../types/FontInfo';

/** 고르는 파일. 이름은 파일에 적힌 것이고, 내용이 같으면 복사본의 이름도 같다. */
const picked = { family: '프리텐다드 굵게', file_name: 'b01d.otf' };

/** 불러온 글꼴. Rust처럼 복사본이 같은 글꼴은 한 번만 둔다. */
export class MockFonts {
  list: FontInfo[];

  constructor(count: number) {
    this.list = Array.from({ length: count }, (_, i) =>
      i === 0
        ? { id: 1, ...picked }
        : { id: i + 1, family: `지어낸 글꼴 ${i + 1}`, file_name: `${i + 1}.ttf` },
    );
  }

  import(): FontInfo {
    const same = this.list.find(({ file_name }) => file_name === picked.file_name);
    if (same) return same;
    const font = { id: Math.max(0, ...this.list.map(({ id }) => id)) + 1, ...picked };
    this.list = [...this.list, font];
    return font;
  }

  remove(font: number): void {
    this.list = this.list.filter(({ id }) => id !== font);
  }
}
