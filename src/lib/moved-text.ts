import type { MovedFolder } from './ipc/types/MovedFolder';
import { text } from './strings/ko';

/** 폴더가 어떻게 바뀌었는지. */
export function movedText({ title, name, into }: MovedFolder): string {
  if (into === undefined) {
    // [유지]를 고른 뒤 폴더의 이름을 원래대로 돌렸다.
    if (name === title) return text('folder.moved.same', { title });
    return text('folder.moved.renamed', { title, name });
  }
  if (name === title) return text('folder.moved.into', { title, into });
  return text('folder.moved.into.renamed', { title, into, name });
}
