/**
 * Notebook item types — the bookmark unit for jeeguru's Notebook.
 *
 * Modelled on Quizrr's notebooks (see ~/workspace/jeeguru-notebook/STUDY.md):
 * a bookmark is filed automatically into the notebook of its chapter — the
 * student never files anything by hand. Quizrr bookmarks questions only;
 * jeeguru's surfaces justify four kinds, all reopening their source.
 */
export type NotebookItemKind = 'question' | 'passage' | 'page' | 'concept'

export interface NotebookItem {
  id: string
  kind: NotebookItemKind
  /** Dedupe key: kind + natural ref (e.g. `question:<qid>`, `page:<file>|<page>`). */
  sourceKey: string
  /** Grouping: subject first (Physics / Chemistry / Mathematics / …). */
  subject: string
  /** Grouping: the chapter notebook this item lives in. */
  chapter: string
  /** Short display title (question identity line, `file · p.N`, card title…). */
  title: string
  /** Snapshot text so the notebook renders without refetching the source. */
  preview: string
  /** The student's own note on this item (Quizrr's per-question note). */
  note: string
  createdAt: string
  /* — reopen refs, subset by kind — */
  qid?: string
  file?: string
  page?: number
  /** Concept-sheet chapter key (the topics-list value), for concept sheets. */
  conceptChapter?: string
}

/** What a surface hands the store when the student taps the bookmark. */
export interface NotebookItemInput {
  kind: NotebookItemKind
  sourceKey: string
  subject: string
  chapter: string
  title: string
  preview: string
  qid?: string
  file?: string
  page?: number
  conceptChapter?: string
}

export const NOTEBOOK_KIND_LABEL: Record<NotebookItemKind, string> = {
  question: 'Question',
  passage: 'Passage',
  page: 'Notes page',
  concept: 'Concept',
}
