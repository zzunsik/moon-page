import type { LibraryItem } from './ipc/types/LibraryItem';
import { text } from './strings/ko';

const DAY = 24 * 60 * 60 * 1000;

/** 자정에서 자정까지로 센 날 수. 서머타임으로 하루가 23시간이어도 맞게 반올림한다. */
function daysBetween(from: Date, to: Date): number {
  const midnight = (date: Date) =>
    new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  return Math.round((midnight(to) - midnight(from)) / DAY);
}

/** 며칠 전인지. 모양은 docs/DESIGN.md 12장이다. */
export function dayText(time: number, now = Date.now()): string {
  const [then, today] = [new Date(time), new Date(now)];
  const days = daysBetween(then, today);
  // 시계를 뒤로 돌렸으면 앞날일 수 있다.
  if (days <= 0) return text('when.today');
  if (days === 1) return text('when.yesterday');
  if (days < 7) return text('when.days', { days });
  if (days < 14) return text('when.last_week');
  const [year, month, day] = [then.getFullYear(), then.getMonth() + 1, then.getDate()];
  return year === today.getFullYear()
    ? text('when.date', { month, day })
    : text('when.date.year', { year, month, day });
}

/** 오늘과 어제는 시각까지 적는다. 예: 어제 밤 11:42 */
export function timeText(time: number, now = Date.now()): string {
  const day = dayText(time, now);
  const then = new Date(time);
  if (daysBetween(then, new Date(now)) > 1) return day;
  const hours = then.getHours();
  const part =
    hours < 6
      ? 'dawn'
      : hours < 12
        ? 'morning'
        : hours < 18
          ? 'afternoon'
          : hours < 21
            ? 'evening'
            : 'night';
  return text('when.time', {
    day,
    part: text(`when.time.${part}`),
    hour: hours % 12 || 12,
    minute: String(then.getMinutes()).padStart(2, '0'),
  });
}

/** 읽은 만큼(0~1). 책의 끝까지 본 것만 1이다. 서재의 값(Rust)과 같다. */
export function progressOf(byte: number, size: number, finished: boolean): number {
  if (finished) return 1;
  return size > 0 ? Math.min(0.99, byte / size) : 0;
}

/** 읽은 만큼의 백분율. 다 읽지 않았으면 99를 넘지 않는다. */
export function percentOf(item: { progress: number }): number;
export function percentOf(item: Pick<LibraryItem, 'progress'>): number | null;
export function percentOf({ progress }: Pick<LibraryItem, 'progress'>): number | null {
  if (progress === null) return null;
  return progress === 1 ? 100 : Math.min(99, Math.round(progress * 100));
}

/** 표지 아래의 상태 한 줄. */
export function statusText(
  item: Pick<LibraryItem, 'progress' | 'last_opened_at'>,
  now = Date.now(),
): string {
  if (item.last_opened_at === null) return text('library.status.new');
  const percent = percentOf(item);
  if (percent === 100) return text('library.status.done');
  const when = dayText(item.last_opened_at, now);
  return percent === null ? when : text('library.status.reading', { percent, when });
}
