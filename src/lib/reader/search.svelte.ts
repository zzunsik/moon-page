import { toAppError } from '../errors';
import { openChannel, type OpenChannel } from '../ipc/channels';
import { searchCancel, searchStart } from '../ipc/commands';
import type { SearchEvent } from '../ipc/types/SearchEvent';
import type { SearchHit } from '../ipc/types/SearchHit';
import { text } from '../strings/ko';
import { chapterAt } from './chapters';
import type { Direction } from './layout';

interface Options {
  session: () => number;
  /** 지금 읽는 자리의 원본 바이트. */
  byte: () => number;
  /** 찾은 곳으로 옮기고 강조한다. */
  go: (hit: SearchHit) => void;
  /** 새로 찾거나 결과를 비운다. 앞에서 강조한 것을 지운다. */
  onclear: () => void;
  onerror: (reason: unknown, retry: () => void) => void;
}

/** `stopped`는 취소했거나 원본을 읽지 못해 끝까지 찾지 못한 것이다. */
type Status = 'idle' | 'searching' | 'done' | 'stopped';

/** 열린 책에서 찾기. 결과는 서랍을 닫아도 남아 있어 F3으로 옮겨 다닐 수 있다. */
export class BookSearch {
  /** 검색 칸의 글. */
  query = $state('');
  /** 책에 나오는 차례다. */
  hits = $state.raw<readonly SearchHit[]>([]);
  status = $state<Status>('idle');
  /** 결과가 너무 많아 상한에서 멈췄다. */
  truncated = $state(false);
  /** 고른 결과의 번호. */
  picked = $state<number | null>(null);
  /** 검색 칸 아래에 보일 오류. */
  problem = $state<string | null>(null);

  readonly #options: Options;
  /** 지금 검색의 채널과 번호. 새로 찾거나 멈추면 앞의 채널로 늦게 온 결과는 버린다. */
  #running: { results: OpenChannel<SearchEvent>; id: Promise<number> } | null = null;

  /** 마지막으로 보낸 검색의 순번. 요청은 뒤바뀌어 도착할 수 있다. */
  #order = 0;

  constructor(options: Options) {
    this.#options = options;
  }

  /** 검색 칸의 글을 찾는다. 앞의 검색은 멈추고 결과를 비운다. */
  start(): void {
    this.clear();
    if (!this.query.trim()) {
      this.problem = text('search.required');
      return;
    }
    const results = openChannel<SearchEvent>((event) => this.#handle(event));
    this.#order += 1;
    const id = searchStart(this.#options.session(), this.query, this.#order, results.channel);
    const running = { results, id };
    this.#running = running;
    this.status = 'searching';
    id.catch((reason: unknown) => {
      if (this.#running !== running) return;
      this.#end('idle');
      if (toAppError(reason).code === 'input_too_long') {
        this.problem = text('search.too_long');
      } else {
        this.#options.onerror(reason, () => this.start());
      }
    });
  }

  /** 멈추고 그때까지 찾은 것은 남긴다. */
  cancel(): void {
    if (this.#running) this.#end('stopped');
  }

  /** 멈추고 결과를 비운다. 검색 칸의 글은 둔다. */
  clear(): void {
    this.#end('idle');
    this.hits = [];
    this.truncated = false;
    this.picked = null;
    this.problem = null;
    this.#options.onclear();
  }

  pick(index: number): void {
    const hit = this.hits[index];
    if (!hit) return;
    this.picked = index;
    this.#options.go(hit);
  }

  /** 다음이나 앞의 결과로 간다. 고른 것이 없으면 읽는 자리에서 가장 가까운 것부터다. 끝에서는 멈춘다. */
  step(direction: Direction): void {
    const last = this.hits.length - 1;
    if (last < 0) return;
    if (this.picked !== null) {
      this.pick(this.picked + (direction === 'next' ? 1 : -1));
      return;
    }
    const before = chapterAt(this.hits, this.#options.byte());
    if (direction === 'prev') {
      this.pick(before ?? last);
      return;
    }
    const at = before !== null && this.hits[before].byte === this.#options.byte();
    const next = at ? before : (before ?? -1) + 1;
    this.pick(next > last ? 0 : next);
  }

  #end(status: Status): void {
    const running = this.#running;
    this.#running = null;
    this.status = status;
    if (!running) return;
    running.results.close();
    // 번호는 늦게 올 수 있다. 받지 못했으면 멈출 것도 없다.
    void running.id.then(searchCancel).catch(() => {});
  }

  #handle(event: SearchEvent): void {
    switch (event.type) {
      case 'hits':
        this.hits = [...this.hits, ...event.items];
        return;
      case 'done':
        this.truncated = event.truncated;
        this.#finish('done');
        return;
      case 'cancelled':
        this.#finish('stopped');
        return;
      case 'failed':
        this.#finish('stopped');
        this.#options.onerror({ code: event.code, retry: false }, () => this.start());
        return;
      case 'progress':
    }
  }

  /** Rust가 끝냈다고 알렸다. */
  #finish(status: Status): void {
    this.#running = null;
    this.status = status;
  }
}
