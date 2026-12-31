/** 알림 글의 한 부분. `long`이면 길 때 한 줄에 들어가게 줄여 보인다. */
export interface MessagePart {
  text: string;
  long?: boolean;
}

export interface Toast {
  message: string | readonly MessagePart[];
  /** 있으면 닫을 때까지 남는다(docs/DESIGN.md 8장). */
  action?: { label: string; run: () => void };
  /**
   * 행동 단추가 있어도 10초 뒤에 사라지고, 다른 알림이 있으면 그 뒤에 보인다. 놓쳐도 되는 내용일 때만 쓴다.
   * 초점이나 포인터가 올라가 있는 동안에는 시간이 가지 않는다.
   */
  passing?: boolean;
  /** 행동 단추가 없어도 닫을 때까지 남긴다. 다시 볼 수 없는 내용일 때 쓴다. */
  stays?: boolean;
}

/** 창 아래의 알림. 오래된 것부터 하나씩 보인다. */
class Toasts {
  queue = $state.raw<Toast[]>([]);

  show(toast: Toast): void {
    const waits = (each: Toast) => !toast.passing && each.passing;
    this.queue = [
      ...this.queue.filter((each) => !waits(each)),
      toast,
      ...this.queue.filter((each) => waits(each)),
    ];
  }

  close(toast: Toast): void {
    this.queue = this.queue.filter((each) => each !== toast);
  }

  /** 읽던 책을 닫으면 그 책에 관한 알림의 단추는 할 일이 없다. */
  clear(): void {
    this.queue = [];
  }
}

export const toasts = new Toasts();
