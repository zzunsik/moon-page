import {
  groupCreate,
  groupDissolve,
  groupPut,
  groupRename,
  groupPutBack,
  groupTakeOut,
  libraryList,
  libraryRelocate,
  libraryRemove,
  libraryUpdateMeta,
  workAdd,
  workCreate,
  workDissolve,
  workReorder,
} from '../ipc/commands';
import type { LibrarySort } from '../ipc/types/LibrarySort';
import type { LibraryView } from '../ipc/types/LibraryView';
import { toAppError } from '../errors';
import { alerts } from './alerts.svelte';

/** 서재의 화면용 사본. 주인은 Rust의 저장소다. 책을 바꾸면 목록을 다시 받는다. */
export class LibraryState {
  /** 아직 받지 못했으면 `null`이다. */
  current = $state.raw<LibraryView | null>(null);
  /** 마지막으로 불러오다 실패했는지. */
  failed = $state(false);

  #sort: LibrarySort = 'recent';
  #latest = 0;
  #relocating = false;

  /** 목록을 받는다. 실패하면 알리고 보이던 목록을 둔다. */
  async load(sort: LibrarySort = this.#sort): Promise<void> {
    this.#sort = sort;
    const request = ++this.#latest;
    try {
      const view = await libraryList(sort);
      // 정렬을 잇달아 바꾸면 앞의 응답이 늦게 올 수 있다.
      if (request !== this.#latest) return;
      this.current = view;
      this.failed = false;
    } catch (reason) {
      if (request !== this.#latest) return;
      this.failed = true;
      alerts.show(reason, { on: { retry: () => void this.load() } });
    }
  }

  /** 제목과 작가를 고친다. 너무 길면 알리지 않고 `too_long`을 돌려준다. 입력칸 아래에 보일 오류다. */
  async updateMeta(
    book: number,
    title: string,
    author: string | null,
  ): Promise<'saved' | 'too_long' | 'failed'> {
    try {
      await libraryUpdateMeta(book, title, author);
    } catch (reason) {
      if (toAppError(reason).code === 'input_too_long') return 'too_long';
      alerts.show(reason);
      return 'failed';
    }
    await this.load();
    return 'saved';
  }

  /** 책을 서재에서 뺀다. 뺐는지를 돌려준다. */
  async remove(book: number, deleteHistory: boolean): Promise<boolean> {
    try {
      await libraryRemove(book, deleteHistory);
    } catch (reason) {
      alerts.show(reason);
      return false;
    }
    await this.load();
    return true;
  }

  /** 책을 작품으로 묶고 작품 번호를 돌려준다. 제목이 너무 길면 알리지 않고 `too_long`을 돌려준다. */
  async createWork(title: string, books: number[]): Promise<number | 'too_long' | 'failed'> {
    let work: number;
    try {
      work = await workCreate(title, books);
    } catch (reason) {
      if (toAppError(reason).code === 'input_too_long') return 'too_long';
      alerts.show(reason);
      return 'failed';
    }
    await this.load();
    return work;
  }

  /** 작품의 끝에 책을 더한다. 더했는지를 돌려준다. */
  addToWork(work: number, books: number[]): Promise<boolean> {
    return this.#change(() => workAdd(work, books));
  }

  /** 작품의 순서를 바꾼다. 바꿨는지를 돌려준다. */
  reorderWork(work: number, books: number[]): Promise<boolean> {
    return this.#change(() => workReorder(work, books));
  }

  /** 작품 묶음을 푼다. 풀었는지를 돌려준다. */
  dissolveWork(work: number): Promise<boolean> {
    return this.#change(() => workDissolve(work));
  }

  /** 묶음을 만들어 책을 넣고 묶음 번호를 돌려준다. 이름이 너무 길면 알리지 않고 `too_long`을 돌려준다. */
  async createGroup(title: string, books: number[]): Promise<number | 'too_long' | 'failed'> {
    let group: number;
    try {
      group = await groupCreate(title, books);
    } catch (reason) {
      if (toAppError(reason).code === 'input_too_long') return 'too_long';
      alerts.show(reason);
      return 'failed';
    }
    await this.load();
    return group;
  }

  /** 묶음에 책을 넣는다. 넣었는지를 돌려준다. */
  putInGroup(group: number, books: number[]): Promise<boolean> {
    return this.#change(() => groupPut(group, books));
  }

  /** 책을 묶음에서 뺀다. 뺐는지를 돌려준다. */
  takeOutOfGroup(books: number[]): Promise<boolean> {
    return this.#change(() => groupTakeOut(books));
  }

  /** 책을 파일이 있는 폴더의 묶음으로 되돌린다. 되돌렸는지를 돌려준다. */
  putBackInFolder(books: number[]): Promise<boolean> {
    return this.#change(() => groupPutBack(books));
  }

  /** 묶음의 이름을 고친다. 너무 길면 알리지 않고 `too_long`을 돌려준다. */
  async renameGroup(group: number, title: string): Promise<'saved' | 'too_long' | 'failed'> {
    try {
      await groupRename(group, title);
    } catch (reason) {
      if (toAppError(reason).code === 'input_too_long') return 'too_long';
      alerts.show(reason);
      return 'failed';
    }
    await this.load();
    return 'saved';
  }

  /** 서재의 묶음을 푼다. 풀었는지를 돌려준다. */
  dissolveGroup(group: number): Promise<boolean> {
    return this.#change(() => groupDissolve(group));
  }

  async #change(run: () => Promise<void>): Promise<boolean> {
    try {
      await run();
    } catch (reason) {
      alerts.show(reason);
      return false;
    }
    await this.load();
    return true;
  }

  /** 옮긴 파일을 고르게 한다. 책에 이었는지를 돌려준다. 고르는 창이 이미 떠 있으면 아무것도 하지 않는다. */
  async relocate(book: number): Promise<boolean> {
    if (this.#relocating) return false;
    this.#relocating = true;
    try {
      await libraryRelocate(book);
    } catch (reason) {
      const again = () => void this.relocate(book);
      alerts.show(reason, { on: { retry: again, relocate: again } });
      return false;
    } finally {
      this.#relocating = false;
    }
    await this.load();
    return true;
  }
}

export const library = new LibraryState();
