import type { UpdateStatus } from '../types/UpdateStatus';

/** `app_update_check_now` 명령의 목 응답. */
export const mockUpdateStatus: UpdateStatus = { type: 'available', version: '9.9.0' };
