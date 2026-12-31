import { libraryCheckFolders, libraryFindFolder, libraryResolveFolders } from '../ipc/commands';
import type { FolderAnswer } from '../ipc/types/FolderAnswer';
import type { MovedFolder } from '../ipc/types/MovedFolder';
import type { GroupEntry } from '../work-entries';
import { alerts } from './alerts.svelte';
import { library } from './library.svelte';
import { view } from './view.svelte';

/** 창으로 돌아올 때 폴더를 보는 간격(ms). */
export const REST_MS = 30_000;

/** 이름이 바뀌거나 옮겨진 폴더(LIB-13). 찾는 일은 Rust의 뒤 작업이 한다. 화면은 기다리지 않는다. */
export class MovedFoldersState {
  /** 대화 상자에서 고르는 중인 폴더. */
  choosing = $state.raw<MovedFolder[] | null>(null);
  /** 답하는 사이 또 바뀌어 서재에 적지 못한 폴더의 수. */
  late = $state(0);

  #moved = $state.raw<MovedFolder[]>([]);
  #lost = $state.raw<readonly number[]>([]);
  /** 닫은 알림의 번호. 앱을 다시 켜면 다시 묻는다. */
  #dismissed = $state.raw<readonly number[]>([]);

  /** 물어볼 폴더. 그사이 묶음을 푼 것은 뺀다. */
  readonly asked = $derived(
    this.#moved.filter(
      ({ change, group }) =>
        !this.#dismissed.includes(change) &&
        library.current?.groups?.some((each) => each.group === group),
    ),
  );

  #last = -Infinity;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #checking = false;
  /** 보는 동안 또 부탁받았다. 앞의 답은 그 전의 폴더라 다시 본다. */
  #again = false;
  #busy = false;

  /** 등록한 폴더가 제자리에 있는지 본다. 서재를 그린 뒤에 부른다. 실패하면 알리지 않고 다음에 다시 본다. */
  check = async (): Promise<void> => {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    if (this.#checking) {
      this.#again = true;
      return;
    }
    if (!library.current?.groups?.some(({ folder }) => folder)) {
      this.#moved = [];
      this.#lost = [];
      return;
    }
    this.#checking = true;
    try {
      do {
        this.#again = false;
        this.#last = performance.now();
        const found = await libraryCheckFolders();
        if (!found || this.#again) continue;
        this.#moved = found.moved;
        this.#lost = found.lost;
      } while (this.#again && view.current.name === 'library');
    } catch {
      // 까닭은 Rust가 로그에 남겼다. 사용자가 시킨 일이 아니라 알리지 않는다.
    } finally {
      this.#checking = false;
    }
  };

  /** 창으로 돌아왔을 때 부른다. 본 지 30초가 안 됐으면 30초가 됐을 때 본다. */
  returned = (): void => {
    if (view.current.name !== 'library' || this.#timer !== undefined) return;
    const left = this.#last + REST_MS - performance.now();
    if (left <= 0) {
      void this.check();
      return;
    }
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      this.returned();
    }, left);
  };

  /** 제자리에 없는 폴더의 묶음 번호. "가 / 나"로 줄인 칸이면 그 가운데 바깥 것이다. 없으면 `undefined`다. */
  lostIn(group: GroupEntry): number | undefined {
    return group.line.find(({ group }) => this.#lost.includes(group))?.group;
  }

  /** 답을 서재에 적는다. 실패하면 알리고 물어볼 것을 그대로 둔다. */
  resolve = async (answers: FolderAnswer[]): Promise<void> => {
    if (this.#busy) return;
    this.#busy = true;
    try {
      this.late = answers.length - (await libraryResolveFolders(answers));
      const answered = answers.map(({ change }) => change);
      this.#moved = this.#moved.filter(({ change }) => !answered.includes(change));
    } catch (reason) {
      alerts.show(reason, { on: { retry: () => void this.resolve(answers) } });
      return;
    } finally {
      this.#busy = false;
    }
    await this.#reload();
  };

  /** 묶음의 폴더를 고르게 하고, 맞으면 변경할지 유지할지 묻는다. */
  find = async (group: number): Promise<void> => {
    if (this.#busy) return;
    this.#busy = true;
    try {
      const found = await libraryFindFolder(group);
      if (!found) await this.#reload();
      // 고르는 사이 다른 책이 열렸으면 책을 가리지 않는다.
      else if (view.current.name === 'library') this.choosing = [found];
    } catch (reason) {
      // 고르지 않고 닫은 것(cancelled)은 alerts가 알리지 않는다.
      alerts.show(reason, { on: { retry: () => void this.find(group) } });
    } finally {
      this.#busy = false;
    }
  };

  /** 알림을 닫는다. 이번 실행에서는 같은 변경을 다시 묻지 않는다. */
  dismiss = (): void => {
    this.late = 0;
    this.#dismissed = [...this.#dismissed, ...this.asked.map(({ change }) => change)];
  };

  /** 목록과 폴더를 다시 본다. 읽는 중이면 서재로 돌아올 때 본다. */
  async #reload(): Promise<void> {
    if (view.current.name !== 'library') return;
    await library.load();
    void this.check();
  }
}

export const movedFolders = new MovedFoldersState();
