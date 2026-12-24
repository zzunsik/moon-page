const DAY = 24 * 60 * 60 * 1000;
const relative = new Intl.RelativeTimeFormat('ko', { numeric: 'auto' });
const date = new Intl.DateTimeFormat('ko', { month: 'long', day: 'numeric' });
const fullDate = new Intl.DateTimeFormat('ko', { dateStyle: 'long' });

const midnight = (time: number) => new Date(time).setHours(0, 0, 0, 0);

/** 읽은 때를 "오늘", "어제", "11월 2일"처럼 적는다. */
export function ago(time: number, now = Date.now()): string {
  // 서머타임이 있는 곳에서는 하루가 23·25시간일 수 있어 반올림한다.
  const days = Math.round((midnight(now) - midnight(time)) / DAY);
  if (days < 7) return relative.format(-Math.max(0, days), 'day');
  const sameYear = new Date(time).getFullYear() === new Date(now).getFullYear();
  return (sameYear ? date : fullDate).format(time);
}
