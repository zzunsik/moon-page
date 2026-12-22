import type { LibraryItem } from '../types/LibraryItem';
import type { LibrarySort } from '../types/LibrarySort';
import type { LibraryView } from '../types/LibraryView';

/** 오늘에서 `daysAgo`일 전의 그 시각. 언제 시험해도 화면에 같은 글이 나온다. */
function at(daysAgo: number, hour: number, minute: number): number {
  const date = new Date();
  date.setDate(date.getDate() - daysAgo);
  return date.setHours(hour, minute, 0, 0);
}

/** 지어낸 책. 넣은 순서대로 번호가 커진다. */
export const mockBooks: LibraryItem[] = [
  book(1, '바람이 머무는 언덕', '윤서린', 1, at(8, 21, 0)),
  book(2, '달빛 정류장', '한여울', 0.42, at(1, 23, 42)),
  book(3, '아주 오래된 등대와 그 등대를 지키던 사람들의 긴 이야기', null, 0.07, at(3, 20, 0)),
  book(4, '별을 세는 밤', '도윤재', null, null),
  { ...book(5, '유리 정원', '서지안', 0.63, at(5, 9, 0)), missing: true },
  book(6, '겨울 바다의 편지', null, null, null),
];

function book(
  id: number,
  title: string,
  author: string | null,
  progress: number | null,
  last_opened_at: number | null,
): LibraryItem {
  return { book: id, title, author, progress, last_opened_at, missing: false };
}

/** 책 `count`권. 앞의 여섯 권은 `mockBooks`다. */
export function manyBooks(count: number): LibraryItem[] {
  const rest = Array.from({ length: Math.max(0, count - mockBooks.length) }, (_, i) =>
    book(mockBooks.length + 1 + i, `지어낸 이야기 ${i + 1}`, '아무개', null, null),
  );
  return [...mockBooks, ...rest].slice(0, count);
}

/** `library_list` 명령의 목 응답. */
export function mockLibrary(books: LibraryItem[], sort: LibrarySort = 'recent'): LibraryView {
  const opened = ({ last_opened_at }: LibraryItem) => last_opened_at ?? 0;
  const items = [...books].sort((a, b) => {
    if (sort === 'title') return a.title.localeCompare(b.title, 'ko');
    if (sort === 'added') return b.book - a.book;
    return opened(b) - opened(a) || b.book - a.book;
  });
  const [last] = [...books].sort((a, b) => opened(b) - opened(a));
  return {
    continue: last && opened(last) ? { item: last, chapter: '제12화 막차가 떠난 뒤' } : null,
    items,
  };
}
