import { tick } from 'svelte';
import { toAppError } from '../errors';
import { openChannel } from '../ipc/channels';
import {
  readerChoose,
  readerClose,
  readerNextFile,
  readerOpen,
  readerSavePosition,
  readerSeek,
  readerSegment,
} from '../ipc/commands';
import type { BookEvent } from '../ipc/types/BookEvent';
import type { Candidate } from '../ipc/types/Candidate';
import type { Direction } from '../ipc/types/Direction';
import type { NextFile } from '../ipc/types/NextFile';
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
  /** 다시 연 것이면 앞의 세션. 위치를 저장하지 못했어도 보던 자리에서 연다. */
  resume: number | null;
  /** 책을 파일부터 다시 연다. `resume`은 지금 세션이다. */
  reopen: (book: number, resume: number | null) => void;
  /** 열지 못했거나 열지 않기로 해 서재로 돌아간다. */
  leave: () => void;
  /** 그 자리가 지금 화면에 보이는지. */
  shows: (at: SegmentAt) => boolean;
}

/** 앞의 책이 다 닫힌 때. 같은 책을 다시 열면 닫을 때 쓴 위치에서 열려야 한다. */
let previous: Promise<void> = Promise.resolve();
/** 앞의 책에서 읽은 것이 저장소에 다 들어간 때. 읽지 못하고 닫은 책은 기다리지 않는다. */
let written: Promise<void> = Promise.resolve();
/** 지금 열린 책의 위치를 보내는 것. */
let currentSaver: PositionSaver | null = null;

/** 닫은 책의 마지막 위치가 서재 목록에 나올 때까지 기다린다. */
export async function lastBookWritten(): Promise<void> {
  // 화면을 바꾸면 새 화면이 먼저 만들어진다. 앞의 책이 닫기를 시작한 뒤에 본다.
  await Promise.resolve();
  await written;
}

/** 열린 책과 닫는 중인 책의 위치를 Rust에 다 보낼 때까지 기다린다. */
export async function positionsSent(): Promise<void> {
  await currentSaver?.finish();
  await written;
}

/** 읽기 화면에 열린 책. 화면 하나에 한 번만 쓴다. */
export class OpenBook {
  /** 읽을 수 있게 된 책. */
  ready = $state.raw<ReadyBook | null>(null);
  /** 어느 책에서 이어 읽을지 물을 후보. */
  candidates = $state.raw<Candidate[] | null>(null);
  /** 후보를 물을 때 골라 둘 책. `null`은 "새 책"이다. */
  picked: number | null = null;
  /** 지금 읽는 자리. 화면이 옮길 때마다 바뀐다. */
  at = $state.raw<SegmentAt | null>(null);
  /** 화면이 아니라 여기서 자리를 옮긴 횟수. 바뀌면 화면을 `at`에서 새로 그린다. */
  jumps = $state(0);
  /** 작품에서 이 책 다음의 파일. 책의 끝에 닿아야 묻는다. */
  next = $state.raw<NextFile | null>(null);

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
  /** 마지막으로 시작한 열기나 고르기. 끝나야 닫을 세션을 안다. */
  #opening: Promise<void>;
  #early: BookEvent[] = [];
  /** 지금 읽는 책. 다른 책을 골랐거나 합쳤으면 열라고 한 책이 아니다. */
  #book: number;
  #session: number | null = null;
  #closed = false;
  #askedNext = false;
  /** 위치가 저장되지 않는다는 알림을 치운다. 알리지 않았으면 `null`이다. */
  #dismissNotSaved: (() => void) | null = null;

  constructor(options: Options) {
    this.#options = options;
    this.#book = options.book;
    currentSaver = this.#saver;
    // 화면을 바꿀 때 새 화면이 먼저 만들어지고 앞의 화면이 닫힌다. 앞의 책이 닫기를 시작한 뒤에 본다.
    this.#opening = Promise.resolve()
      .then(() => (this.#closed ? undefined : previous))
      .then(() => this.#open());
  }

  async #open(): Promise<void> {
    if (this.#closed) return;
    try {
      const result = await readerOpen(
        this.#options.book,
        this.#events.channel,
        this.#options.resume,
      );
      this.#session = result.session;
      if (this.#closed) return;
      if (result.type === 'ready') this.#start(result);
      else this.#ask(result.candidates, result.candidates[0]?.book ?? null);
    } catch (reason) {
      this.#fail(reason);
    }
  }

  /** 후보에서 고른다. `null`은 "새 책"이다. */
  choose(pick: number | null): void {
    this.#opening = this.#choose(pick, this.candidates ?? []);
  }

  async #choose(pick: number | null, candidates: Candidate[]): Promise<void> {
    this.candidates = null;
    try {
      const ready = await readerChoose(this.#session!, pick);
      // 고르면 세션이 새로 생기고 앞의 번호는 없어진다.
      this.#session = ready.session;
      if (!this.#closed) this.#start(ready);
    } catch (reason) {
      // 파일이 바뀌었으면 후보도 다시 찾아야 한다. 나머지는 세션이 그대로라 다시 고를 수 있다.
      if (this.#closed || toAppError(reason).code === 'file_changed') return this.#fail(reason);
      this.#ask(candidates, pick);
      // 나중에 띄운 대화 상자가 위에 온다.
      await tick();
      const retry = () => this.choose(pick);
      alerts.show(reason, { on: { retry, relocate: () => void files.pick() } });
    }
  }

  #ask(candidates: Candidate[], picked: number | null): void {
    this.picked = picked;
    this.candidates = candidates;
  }

  /** 파일부터 다시 연다. 열지 못했으면 그 전의 세션을 넘겨 보던 자리를 잃지 않는다. */
  #reopen = (): void => {
    this.#options.reopen(this.#book, this.#session ?? this.#options.resume);
  };

  /** 지금 읽는 책의 번호. */
  get id(): number {
    return this.#book;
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

  /** 다음 파일을 묻는다. 실패하면 알리고, 다시 시도하면 `retry`를 부른다. */
  async loadNext(retry: () => void = () => void this.loadNext()): Promise<void> {
    this.#askedNext = true;
    try {
      const next = await readerNextFile(this.#session!);
      if (!this.#closed) this.next = next;
    } catch (reason) {
      this.failed(reason, retry);
    }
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
    alerts.show(reason, { on: { retry, reopen: this.#reopen } });
  }

  /** 마지막 위치를 저장하고 닫는다. 화면이 사라질 때 부른다. */
  close(): void {
    this.#closed = true;
    if (currentSaver === this.#saver) currentSaver = null;
    this.#events.close();
    toasts.clear();
    this.#dismissNotSaved?.();
    previous = this.#opening.then(async () => {
      if (this.#session === null) return;
      await this.#saver.finish();
      // 닫지 못해도 할 수 있는 일이 없고, 다음 책은 열려야 한다.
      await readerClose(this.#session).catch(() => {});
    });
    if (this.ready) written = previous;
  }

  #start(ready: ReadyBook): void {
    this.#book = ready.book;
    this.at = ready.start;
    this.ready = ready;
    for (const event of this.#early.splice(0)) this.#handle(event);
  }

  #fail(reason: unknown): void {
    if (this.#closed) return;
    this.#options.leave();
    const reopen = this.#reopen;
    // 옮긴 파일을 다시 고르면 앞부분이 같은 책을 찾아 읽던 곳에서 열린다.
    const relocate = () => void files.pick();
    alerts.show(reason, { on: { retry: reopen, reopen, relocate } });
  }

  #handle(event: BookEvent): void {
    switch (event.type) {
      case 'identity':
        this.#book = event.book;
        // 다른 책에 합쳤으면 작품의 다른 자리일 수 있다.
        if (this.#askedNext) void this.loadNext();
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
        alerts.show({ code: 'file_changed', retry: false }, { on: { reopen: this.#reopen } });
        return;
      case 'position_not_saved':
        this.#dismissNotSaved = alerts.showPositionNotSaved(this.#reopen);
        return;
      case 'job_failed':
        // 같은 실패를 두 번 알리지 않는다.
        if (this.#dismissNotSaved) return;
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
