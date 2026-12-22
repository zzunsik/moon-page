import { openChannel } from '../ipc/channels';
import {
  readerChoose,
  readerClose,
  readerOpen,
  readerSavePosition,
  readerSeek,
  readerSegment,
} from '../ipc/commands';
import type { BookEvent } from '../ipc/types/BookEvent';
import type { Candidate } from '../ipc/types/Candidate';
import type { Direction } from '../ipc/types/Direction';
import type { ReadyBook } from '../ipc/types/ReadyBook';
import type { SeekTo } from '../ipc/types/SeekTo';
import type { Segment } from '../ipc/types/Segment';
import type { SegmentAt } from '../ipc/types/SegmentAt';
import { alerts } from '../state/alerts.svelte';
import { files } from '../state/files.svelte';
import { toasts } from '../state/toasts.svelte';
import { text } from '../strings/ko';
import { PositionSaver } from './position-saver';

interface Options {
  book: number;
  /** 책을 처음부터 다시 연다. */
  reopen: () => void;
  /** 열지 못했거나 열지 않기로 해 서재로 돌아간다. */
  leave: () => void;
  /** 그 자리가 지금 화면에 보이는지. */
  shows: (at: SegmentAt) => boolean;
}

/** 앞의 책이 다 닫힌 때. 같은 책을 다시 열면 닫을 때 쓴 위치에서 열려야 한다. */
let previous: Promise<void> = Promise.resolve();

/** 읽기 화면에 열린 책. 화면 하나에 한 번만 쓴다. */
export class OpenBook {
  /** 읽을 수 있게 된 책. */
  ready = $state.raw<ReadyBook | null>(null);
  /** 어느 책에서 이어 읽을지 물을 후보. */
  candidates = $state.raw<Candidate[] | null>(null);
  /** 지금 읽는 자리. 화면이 옮길 때마다 바뀐다. */
  at = $state.raw<SegmentAt | null>(null);
  /** 화면이 아니라 여기서 자리를 옮긴 횟수. 바뀌면 화면을 `at`에서 새로 그린다. */
  jumps = $state(0);

  readonly #options: Options;
  readonly #events = openChannel<BookEvent>((event) => {
    // 응답보다 먼저 온 알림은 책이 보인 뒤에 다룬다.
    if (this.ready) this.#handle(event);
    else this.#early.push(event);
  });
  readonly #saver = new PositionSaver(
    (at) => readerSavePosition(this.#session!, at),
    (reason) => alerts.show(reason, { background: true }),
  );
  readonly #opened: Promise<void>;
  #early: BookEvent[] = [];
  #session: number | null = null;
  #closed = false;

  constructor(options: Options) {
    this.#options = options;
    // 화면을 바꿀 때 새 화면이 먼저 만들어지고 앞의 화면이 닫힌다. 앞의 책이 닫기를 시작한 뒤에 본다.
    this.#opened = Promise.resolve()
      .then(() => (this.#closed ? undefined : previous))
      .then(() => this.#open());
  }

  async #open(): Promise<void> {
    if (this.#closed) return;
    try {
      const result = await readerOpen(this.#options.book, this.#events.channel);
      this.#session = result.session;
      if (this.#closed) return;
      if (result.type === 'ready') this.#start(result);
      else this.candidates = result.candidates;
    } catch (reason) {
      this.#fail(reason);
    }
  }

  /** 후보에서 고른다. `null`은 "새 책"이다. */
  async choose(pick: number | null): Promise<void> {
    this.candidates = null;
    try {
      const ready = await readerChoose(this.#session!, pick);
      if (!this.#closed) this.#start(ready);
    } catch (reason) {
      this.#fail(reason);
    }
  }

  /** `from`에서 이어지는 조각. 책의 끝이면 `null`이다. */
  segment(from: number, direction: Direction): Promise<Segment | null> {
    return readerSegment(this.#session!, from, direction);
  }

  /** 화면이 옮긴 자리를 적고 저장한다. */
  moved(at: SegmentAt): void {
    if (this.#closed) return;
    this.at = at;
    this.#saver.save({ seg: at.segment.start, para: at.para, ch: at.ch });
  }

  async go(to: SeekTo): Promise<void> {
    try {
      const at = await readerSeek(this.#session!, to);
      if (this.#closed) return;
      this.moved(at);
      this.jumps += 1;
    } catch (reason) {
      this.failed(reason, () => void this.go(to));
    }
  }

  /** 읽는 중에 난 오류를 알린다. */
  failed(reason: unknown, retry: () => void): void {
    if (this.#closed) return;
    alerts.show(reason, { on: { retry, reopen: this.#options.reopen } });
  }

  /** 마지막 위치를 저장하고 닫는다. 화면이 사라질 때 부른다. */
  close(): void {
    this.#closed = true;
    this.#events.close();
    toasts.clear();
    previous = this.#opened.then(async () => {
      if (this.#session === null) return;
      await this.#saver.finish();
      // 닫지 못해도 할 수 있는 일이 없고, 다음 책은 열려야 한다.
      await readerClose(this.#session).catch(() => {});
    });
  }

  #start(ready: ReadyBook): void {
    this.at = ready.start;
    this.ready = ready;
    for (const event of this.#early.splice(0)) this.#handle(event);
  }

  #fail(reason: unknown): void {
    if (this.#closed) return;
    this.#options.leave();
    const { reopen } = this.#options;
    // 옮긴 파일을 다시 고르면 앞부분이 같은 책을 찾아 읽던 곳에서 열린다.
    const relocate = () => void files.pick();
    alerts.show(reason, { on: { retry: reopen, reopen, relocate } });
  }

  #handle(event: BookEvent): void {
    switch (event.type) {
      case 'identity':
        if (event.kind === 'new_edition') {
          toasts.show({
            message: text('edition.new'),
            action: { label: text('edition.restart'), run: () => void this.go('start') },
          });
        } else if (event.kind === 'merged' && event.saved_byte !== null) {
          void this.#offer(event.saved_byte);
        }
        return;
      case 'left_work':
        toasts.show({
          message: text('left_work.message', {
            work: event.work_title,
            title: event.title,
            kept: event.kept_in_title,
          }),
          stays: true,
        });
        return;
      case 'file_changed':
        alerts.show(
          { code: 'file_changed', retry: false },
          { on: { reopen: this.#options.reopen } },
        );
        return;
      case 'job_failed':
        alerts.show({ code: event.code, retry: false }, { background: true });
        return;
      // 장 이름과 목차는 #32가 보인다.
      case 'index_progress':
      case 'index_ready':
    }
  }

  /** 합친 책에서 읽던 곳이 지금 보이는 곳과 다르면 갈 수 있게 한다. */
  async #offer(byte: number): Promise<void> {
    try {
      const at = await readerSeek(this.#session!, { byte });
      if (this.#closed || this.#options.shows(at)) return;
      toasts.show({
        message: text('merged.elsewhere'),
        action: { label: text('merged.go'), run: () => void this.go({ byte }) },
      });
    } catch (reason) {
      this.failed(reason, () => void this.#offer(byte));
    }
  }
}
