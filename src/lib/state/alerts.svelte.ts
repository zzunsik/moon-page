import { errorAction, isShown, toAppError, type ErrorAction } from '../errors';
import { appOpenDataFolder } from '../ipc/commands';
import { text } from '../strings/ko';

export interface Alert {
  /** 같은 알림을 겹쳐 보이지 않으려고 쓴다. */
  id: string;
  title: string;
  /** 할 일 한 문장. */
  action?: string;
  /** 주 단추. `report`는 문제 보고서 복사, `null`은 없음이다. */
  primary: { label: string; run: () => unknown } | 'report' | null;
  /** 책을 열거나 읽다 난 오류인지. */
  ofBook?: boolean;
  /** 화면에서 이미 닫혔는지. 띄운 대화 상자가 채운다. 아직 띄우지 않았으면 없다. */
  isClosed?: () => boolean;
}

interface ShowOptions {
  /** 주 단추가 할 일. 오류의 주 단추에 맞는 것이 없으면 그 단추를 보이지 않는다. */
  on?: Partial<Record<Exclude<ErrorAction, 'report'>, () => unknown>>;
  /** 뒤에서 하던 일의 오류. 화면을 막지 않고 띠로 보인다. */
  background?: boolean;
  /** 책을 열거나 읽다 난 오류. 다른 책을 열면 아직 보이지 않았어도 치운다. */
  ofBook?: boolean;
}

/** 화면에 떠 있는 오류 대화 상자와 띠. */
class Alerts {
  /** 앞의 것부터 하나씩 보인다. */
  dialogs = $state.raw<Alert[]>([]);
  bands = $state.raw<Alert[]>([]);

  /**
   * 잡은 오류를 알린다. 새로 알렸으면 `true`다.
   *
   * 알리지 않는 코드이거나 같은 알림이 이미 떠 있으면 아무것도 하지 않는다.
   */
  show(reason: unknown, { on = {}, background = false, ofBook }: ShowOptions = {}): boolean {
    const error = toAppError(reason);
    if (!isShown(error)) return false;
    const action = errorAction(error);
    let primary: Alert['primary'] = null;
    if (action === 'report') {
      primary = action;
    } else if (action) {
      // 데이터 폴더를 여는 일은 어디서나 같다.
      const run = on[action] ?? (action === 'open_data_folder' ? this.openDataFolder : undefined);
      if (run) primary = { label: text(`action.${action}`), run };
    }
    return this.#add(background ? 'bands' : 'dialogs', {
      id: error.code,
      title: text(`error.${error.code}.title`),
      action: text(`error.${error.code}.action`),
      primary,
      ofBook,
    });
  }

  /** 데이터 폴더를 파일 탐색기로 연다. 열지 못하면 알린다. */
  openDataFolder = async (): Promise<void> => {
    try {
      await appOpenDataFolder();
    } catch (reason) {
      this.show(reason, { on: { retry: this.openDataFolder } });
    }
  };

  /** 지난 실행이 비정상 종료됐음을 알린다. */
  showRecovered(): void {
    this.#add('bands', { id: 'recovered', title: text('recovered.title'), primary: 'report' });
  }

  /** 읽는 위치가 저장되지 않음을 알린다. 돌려준 함수를 부르면 치운다. */
  showPositionNotSaved(reopen: () => void): () => void {
    const alert: Alert = {
      id: 'position_not_saved',
      title: text('position_not_saved.title'),
      action: text('position_not_saved.action'),
      primary: { label: text('action.reopen'), run: reopen },
    };
    this.#add('bands', alert);
    return () => this.close(alert);
  }

  /** 고른 글꼴을 쓸 수 없어 기본 글꼴로 보임을 알린다. 돌려준 함수를 부르면 치운다. */
  showFontUnusable(): () => void {
    const alert: Alert = {
      id: 'font_unusable',
      title: text('font_unusable.title'),
      action: text('font_unusable.action'),
      primary: null,
    };
    this.#add('bands', alert);
    return () => this.close(alert);
  }

  /** 앞의 키를 저장하지 못해, 그 키에 기대어 바꾼 것도 되돌렸음을 알린다. */
  showKeysReverted(): void {
    this.#add('dialogs', {
      id: 'keys_reverted',
      title: text('keys_reverted.title'),
      action: text('keys_reverted.action'),
      primary: null,
    });
  }

  close(alert: Alert): void {
    this.dialogs = this.dialogs.filter((each) => each !== alert);
    this.bands = this.bands.filter((each) => each !== alert);
  }

  /**
   * 새 책을 열 때 부른다. 떠 있던 오류 창이 책을 가리지 않고, 앞 책의 오류가 뒤늦게 뜨지 않는다. 아직 보이지
   * 않은 다른 오류는 남겨 이어서 보인다.
   */
  clearForBook(): void {
    this.dialogs = this.dialogs.filter(({ isClosed, ofBook }) => !isClosed && !ofBook);
  }

  #add(place: 'dialogs' | 'bands', alert: Alert): boolean {
    // 대화 상자의 close 이벤트는 닫힌 뒤에 늦게 온다. 그 사이의 알림은 떠 있는 것으로 세지 않는다.
    const open = this[place].filter((each) => !each.isClosed?.());
    if (open.some(({ id }) => id === alert.id)) return false;
    this[place] = [...open, alert];
    return true;
  }
}

export const alerts = new Alerts();
