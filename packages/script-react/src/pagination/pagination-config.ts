import type { ScriptFormat } from '@dreamloom/script-core'

/** Page geometry for the paged preview, in CSS px (96dpi). */
export type PaginationConfig = {
  pageWidth: number
  pageHeight: number
  marginTop: number
  marginBottom: number
  marginLeft: number
  marginRight: number
  /** Desk-colored strip height between two pages. */
  pageGap: number
  /** Derived: pageHeight - marginTop - marginBottom. */
  contentHeight: number
}

type PaginationConfigInput = Omit<PaginationConfig, 'contentHeight'>

const make = (input: PaginationConfigInput): PaginationConfig => ({
  ...input,
  contentHeight: input.pageHeight - input.marginTop - input.marginBottom,
})

/** Per-format page geometry: US Letter for hollywood, A4 for asian. */
export const PAGINATION_CONFIGS: Record<ScriptFormat, PaginationConfig> = {
  // US Letter 8.5×11in; 32px top/bottom margins (屏幕预览从 1in 收紧),
  // 1.5in left (binding), 1in right.
  hollywood: make({
    pageWidth: 816,
    pageHeight: 1056,
    marginTop: 32,
    marginBottom: 32,
    marginLeft: 144,
    marginRight: 96,
    pageGap: 32,
  }),
  // A4 210×297mm; 32px top/bottom, 1in left/right.
  asian: make({
    pageWidth: 794,
    pageHeight: 1123,
    marginTop: 32,
    marginBottom: 32,
    marginLeft: 96,
    marginRight: 96,
    pageGap: 32,
  }),
}
