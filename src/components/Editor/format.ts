import type {
  EditorFormatAction,
  EditorFormatState,
  EditorTextStyle,
} from '../../../electron/types'

export type TextStyle = EditorTextStyle

export type FormatAction = EditorFormatAction

export type FormatState = EditorFormatState

export const emptyFormat: FormatState = {
  text: 'paragraph',
  bold: false,
  italic: false,
  strike: false,
  code: false,
  bullet: false,
  ordered: false,
  quote: false,
}

export const textStyles: { id: TextStyle; label: string }[] = [
  { id: 'paragraph', label: '正文' },
  { id: 'h1', label: 'H1' },
  { id: 'h2', label: 'H2' },
  { id: 'h3', label: 'H3' },
]
