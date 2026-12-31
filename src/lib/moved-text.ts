import type { MovedFolder } from './ipc/types/MovedFolder';
import { text } from './strings/ko';

/** 폴더가 어떻게 바뀌었는지. */
export function movedText({ title, name, into }: MovedFolder): string {
  if (into === undefined) return text('folder.moved.renamed', { title, name });
  if (name === title) return text('folder.moved.into', { title, into });
  return text('folder.moved.into.renamed', { title, into, name });
}
