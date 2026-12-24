import type { AppError } from './ipc/types/AppError';
import type { ErrorCode } from './ipc/types/ErrorCode';
import { ko } from './strings/ko';

/** 화면에 알리지 않는 코드(docs/architecture.md 3.5절). */
export type SilentCode = 'index_pending' | 'cancelled';
export type ShownCode = Exclude<ErrorCode, SilentCode>;

/** 오류를 알리는 화면의 주 단추. `report`는 문제 보고서 복사다. */
export type ErrorAction = 'retry' | 'relocate' | 'reopen' | 'open_data_folder' | 'report';

/** 할 일이 "다시 시도"가 아닌 코드의 주 단추(docs/DESIGN.md 12장). */
const actions: Partial<Record<ShownCode, ErrorAction>> = {
  file_not_found: 'relocate',
  file_changed: 'reopen',
  db_corrupt: 'open_data_folder',
  db_restore_failed: 'open_data_folder',
  db_migration_failed: 'report',
  invalid_input: 'report',
  internal: 'report',
};

/** 오류의 주 단추. 다시 해 볼 것이 없으면 `null`이다. */
export function errorAction({ code, retry }: { code: ShownCode; retry: boolean }) {
  return actions[code] ?? (retry ? 'retry' : null);
}

/** 화면에 알릴 오류인지. */
export function isShown(error: AppError): error is AppError & { code: ShownCode } {
  return `error.${error.code}.title` in ko;
}

/** 잡은 값을 `AppError`로 본다. Rust가 준 것이 아니면 예상하지 못한 오류다. */
export function toAppError(reason: unknown): AppError {
  const { code, retry } = (reason ?? {}) as Partial<AppError>;
  const silent: SilentCode[] = ['index_pending', 'cancelled'];
  if (code && (silent.some((each) => each === code) || `error.${code}.title` in ko)) {
    return { code, retry: retry === true };
  }
  return { code: 'internal', retry: false };
}
