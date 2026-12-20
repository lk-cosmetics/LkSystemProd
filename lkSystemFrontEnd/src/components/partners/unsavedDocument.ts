import type { PartnerDocType } from '@/services/partner.service';
import type { EditorState } from './DocumentEditor';

/**
 * Keeps a half-typed purchase or sale in the browser tab, so leaving the page
 * by accident (Back button, a menu link, a phone that reloads the tab after
 * the camera) does not lose it.
 */
export interface UnsavedDocument {
  state: EditorState;
  /** Files chosen but not uploaded: they cannot be kept, only asked for again. */
  files: number;
  /** The document as it was when the typing started. */
  base: string;
}

export const unsavedKey = (userId: string | number | undefined, docType: PartnerDocType, id: number | null) =>
  `lk:unsaved-document:${userId ?? 'anonymous'}:${docType}:${id ?? 'new'}`;

export function readUnsaved(key: string, initial: EditorState): UnsavedDocument | null {
  try {
    const raw = window.sessionStorage.getItem(key);
    if (!raw) return null;
    const saved = JSON.parse(raw) as UnsavedDocument;
    if (!Array.isArray(saved.state?.lines)) return null;
    // A saved draft that changed on the server since then wins over old typing.
    if (initial.id !== null) return saved.base === JSON.stringify(initial) ? saved : null;
    // "New purchase" from another partner's account is a different document.
    return !initial.partner || initial.partner === saved.state.partner ? saved : null;
  } catch {
    return null;
  }
}

export function writeUnsaved(key: string, value: UnsavedDocument) {
  try {
    window.sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Private mode or a full storage: the form still works, only without this net.
  }
}

export function clearUnsaved(key: string) {
  try {
    window.sessionStorage.removeItem(key);
  } catch {
    // Nothing was stored.
  }
}
