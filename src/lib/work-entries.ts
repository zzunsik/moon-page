import type { LibraryItem } from './ipc/types/LibraryItem';
import type { Volume } from './ipc/types/Volume';
import { percentOf } from './reading-status';
import { text } from './strings/ko';

/** 서재의 칸을 가리키는 이름. 작품은 이어 읽을 책이 바뀌어도 그대로다. */
export function entryKey({ book, work }: LibraryItem): string {
  return work ? `work-${work.work}` : String(book);
}

/** 칸에 보이는 제목. */
export function entryTitle({ title, work }: LibraryItem): string {
  return work?.title ?? title;
}

/** 칸에 든 책의 번호. */
export function entryBooks({ book, work }: LibraryItem): number[] {
  return work ? work.volumes.map(({ item }) => item.book) : [book];
}

/** 칸 안으로 들어가면 보이는 칸. 들어갈 수 없는 책이면 `null`이다. */
export function entryContents({ work }: LibraryItem): LibraryItem[] | null {
  return work ? work.volumes.map(({ item }) => item) : null;
}

/** `keys`를 따라 차례로 들어간 칸. 없어졌거나 이제 들어갈 수 없는 칸이 있으면 그 앞까지다. */
export function enteredEntries(
  items: readonly LibraryItem[],
  keys: readonly string[],
): LibraryItem[] {
  const entered: LibraryItem[] = [];
  let shown = items;
  for (const key of keys) {
    const entry = shown.find((item) => entryKey(item) === key);
    const contents = entry && entryContents(entry);
    if (!contents) break;
    entered.push(entry);
    shown = contents;
  }
  return entered;
}

/** 칸에 진행 선을 보일지. 읽는 중인 책과 작품이다. */
export function isReading(item: LibraryItem): boolean {
  const percent = percentOf(item.work ?? item);
  return item.last_opened_at !== null && percent !== null && percent < 100;
}

/** 칸의 책을 다른 작품으로 옮기면 그 책이 들었던 작품이 어떻게 되는지. 작품에 들지 않았으면 `null`이다. */
export function moveNotice({ work, hidden_work }: LibraryItem): string | null {
  const from = work ?? hidden_work;
  if (!from) return null;
  const { title, removed } = from;
  const count = work?.volumes.length ?? 1;
  // 뺀 책이 두 권 이상이면 그 책들로 작품이 남는다.
  if (removed > 1) return text('work.group.moves.kept', { title, count, removed });
  const notice = text('work.group.moves', { title, count });
  return removed === 0 ? notice : `${notice} ${text('work.group.moves.removed', { removed })}`;
}

/** "2/3 파일 · 41%"나 "3/3 파일 · 다 읽음". 읽은 적이 없으면 "파일 3개 · 새 책"이다. */
export function workStatus({ last_opened_at, work }: LibraryItem): string {
  if (!work) return '';
  const count = work.volumes.length;
  if (last_opened_at === null) {
    return `${text('work.files', { count })} · ${text('library.status.new')}`;
  }
  const place = text('work.place', { position: work.position, count });
  const percent = percentOf(work);
  if (percent === null) return place;
  return `${place} · ${percent === 100 ? text('library.status.done') : `${percent}%`}`;
}

/** 파일 순서 목록의 "2.1MB · 다 읽음". */
export function volumeStatus({ item, size }: Volume): string {
  const percent = percentOf(item);
  const state =
    item.last_opened_at === null
      ? text('work.volume.unread')
      : percent === 100
        ? text('work.volume.done')
        : text('work.volume.reading', { percent: percent ?? 0 });
  return size === null ? state : `${sizeText(size)} · ${state}`;
}

export function sizeText(size: number): string {
  const megabytes = size / (1024 * 1024);
  if (megabytes >= 1) return text('work.size.mb', { size: megabytes.toFixed(1) });
  return text('work.size.kb', { size: Math.max(1, Math.round(size / 1024)) });
}

/** 묶을 책의 제목에서 작품 제목의 처음 값을 짓는다. 제목마다 같은 앞부분에서 권수 표시를 뗀다. */
export function suggestTitle(titles: string[]): string {
  const [first, ...rest] = titles.map((title) => [...title.normalize('NFC')]);
  let length = first.length;
  for (const title of rest) {
    let same = 0;
    while (same < length && title[same] === first[same]) same += 1;
    length = same;
  }
  const shared = first.slice(0, length).join('');
  const name = shared
    .replace(/[\s\d\p{P}]+$/u, '')
    .replace(/\s제$/u, '')
    .trim();
  return [...name].length > 1 ? name : titles[0];
}

/** `from`번째를 `to`번째로 옮긴 새 배열. */
export function moved<T>(list: T[], from: number, to: number): T[] {
  const next = [...list];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}
