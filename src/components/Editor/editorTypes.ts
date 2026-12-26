import type { SearchOptions } from '../../lib/textSearch'

export type OutlineHeading = {
  level: number
  text: string
  pos: number
}

export type FindReport = {
  count: number
  current: number
  error: string | null
}

export type ReplaceReport = FindReport & {
  replaced: number
}

export type LocateTextResult = 'found' | 'ambiguous' | 'missing'

export type LiveEditorApi = {
  find: (query: string, options: SearchOptions, index: number | null) => FindReport
  replace: (
    query: string,
    options: SearchOptions,
    template: string,
    index: number,
    all: boolean,
  ) => ReplaceReport
  clearFind: (focusEditor: boolean) => void
  scrollToPosition: (pos: number, select: boolean) => void
  focus: () => void
  getOutline: () => OutlineHeading[]
  locateText: (text: string) => LocateTextResult
}

export type SelectedImage = {
  pos: number
  src: string
  alt: string
  resolvedSrc: string
  dom: HTMLElement
}

export type TableContext = {
  inTable: boolean
  left: number
  top: number
  width: number
}
