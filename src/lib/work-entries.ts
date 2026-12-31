import type { LibraryItem } from './ipc/types/LibraryItem';
import type { LibraryView } from './ipc/types/LibraryView';
import type { ShelfGroup } from './ipc/types/ShelfGroup';
import type { Volume } from './ipc/types/Volume';
import { percentOf } from './reading-status';
import { text } from './strings/ko';

/** 묶음 한 칸(LIB-13). */
export interface GroupEntry {
  shelf: ShelfGroup;
  /** 보이는 이름. 책 없이 하위 폴더 하나만 든 폴더는 "가 / 나"로 줄인다. 이때 `shelf`는 "가"다. */
  title: string;
  /** 이 칸에 줄여 보이는 묶음. 바깥부터고, 줄이지 않았으면 `shelf` 하나다. */
  line: readonly ShelfGroup[];
  /** 하위 폴더의 묶음(이름 순)과, 그 뒤의 책과 작품(서재의 정렬). */
  items: Entry[];
  /** 함께 풀리는 하위 폴더의 묶음. 책이 없어 보이지 않는 것은 세지 않는다. */
  folders: number;
}

/** 서재의 한 칸. 책, 작품, 묶음 가운데 하나다. */
export type Entry = LibraryItem | GroupEntry;

export function isGroup(entry: Entry): entry is GroupEntry {
  return 'shelf' in entry;
}

/** 묶음마다 한 칸으로 모은 서재. 묶음이 앞이고, 묶음에 들지 않은 것이 뒤다. 책이 없는 폴더의 묶음은 뺀다. */
export function groupedShelf({ items, groups = [] }: LibraryView): Entry[] {
  const inside = new Map(groups.map(({ group }) => [group, [] as LibraryItem[]]));
  const rest: LibraryItem[] = [];
  for (const item of items) ((item.group && inside.get(item.group)) || rest).push(item);
  const below = new Map<number | undefined, ShelfGroup[]>();
  for (const shelf of groups) below.set(shelf.parent, [...(below.get(shelf.parent) ?? []), shelf]);

  const gather = (parent?: number): GroupEntry[] =>
    (below.get(parent) ?? []).flatMap((shelf) => {
      const folders = gather(shelf.group);
      const books = inside.get(shelf.group)!;
      const count = folders.reduce((count, each) => count + 1 + each.folders, 0);
      if (shelf.folder && books.length === 0) {
        if (folders.length === 0) return [];
        const [only] = folders;
        const title = text('group.nested', { outer: shelf.title, inner: only.title });
        if (folders.length === 1) {
          const line = [shelf, ...only.line];
          return [{ shelf, title, line, items: only.items, folders: count }];
        }
      }
      const items = [...folders, ...books];
      return [{ shelf, title: shelf.title, line: [shelf], items, folders: count }];
    });
  return [...gather(), ...rest];
}

/** 서재에서 번호가 `group`인 묶음의 칸. 다른 묶음 안에 있어도 찾는다. */
export function findGroup(entries: readonly Entry[], group: number): GroupEntry | undefined {
  for (const entry of entries) {
    if (!isGroup(entry)) continue;
    const found = entry.shelf.group === group ? entry : findGroup(entry.items, group);
    if (found) return found;
  }
  return undefined;
}

/** "폴더 · 12권"이나 "묶음 · 12권". */
export function groupStatus(group: GroupEntry): string {
  const count = entryBooks(group).length;
  return text(group.shelf.folder ? 'group.status.folder' : 'group.status', { count });
}

/** 묶음과 그 하위 폴더에 든 책과 작품. */
export function itemsIn(group: GroupEntry): LibraryItem[] {
  return group.items.flatMap((entry) => (isGroup(entry) ? itemsIn(entry) : [entry]));
}

/** 서재의 칸을 가리키는 이름. 작품은 이어 읽을 책이 바뀌어도 그대로다. */
export function entryKey(entry: Entry): string {
  if (isGroup(entry)) return groupKey(entry.shelf.group);
  return entry.work ? workKey(entry.work.work) : String(entry.book);
}
export const groupKey = (group: number) => `group-${group}`;
export const workKey = (work: number) => `work-${work}`;

/** 칸에 보이는 제목. */
export function entryTitle(entry: Entry): string {
  return isGroup(entry) ? entry.title : (entry.work?.title ?? entry.title);
}

/** 칸에 든 책의 번호. */
export function entryBooks(entry: Entry): number[] {
  if (isGroup(entry)) return entry.items.flatMap(entryBooks);
  return entry.work ? entry.work.volumes.map(({ item }) => item.book) : [entry.book];
}

/** 칸 안으로 들어가면 보이는 칸. 들어갈 수 없는 책이면 `null`이다. */
export function entryContents(entry: Entry): Entry[] | null {
  if (isGroup(entry)) return entry.items;
  return entry.work ? entry.work.volumes.map(({ item }) => item) : null;
}

/** `keys`를 따라 차례로 들어간 칸. 없어졌거나 이제 들어갈 수 없는 칸이 있으면 그 앞까지다. */
export function enteredEntries(items: readonly Entry[], keys: readonly string[]): Entry[] {
  const entered: Entry[] = [];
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
export function isReading(item: Entry): boolean {
  if (isGroup(item)) return false;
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

/** 다른 묶음에서 옮겨 올 책. */
export interface Moving {
  from: ShelfGroup;
  /** 권수. */
  count: number;
}

/** 고른 칸이 지금 어느 묶음에 몇 권씩 있는지. 묶음에 없는 것은 뺀다. */
export function groupsOf(items: readonly LibraryItem[], groups: readonly ShelfGroup[]): Moving[] {
  return groups.flatMap((from) => {
    const inside = items.filter(({ group }) => group === from.group);
    return inside.length > 0 ? [{ from, count: inside.flatMap(entryBooks).length }] : [];
  });
}

/**
 * 고른 책을 한 작품으로 만들 때 묶음이 바뀌면 알릴 말. `into`는 작품이 들어갈 묶음의 번호다. 모두 같은 자리에
 * 있으면 `null`이다.
 */
export function workPlaceNotice(
  items: readonly LibraryItem[],
  groups: readonly ShelfGroup[],
  into: number | undefined,
): string | null {
  if (items.every(({ group }) => group === into)) return null;
  const place = groups.find(({ group }) => group === into);
  return place ? text('work.group.place', { title: place.title }) : text('work.group.place.none');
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
