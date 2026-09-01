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
  // US Letter 8.5×11in; 1in margins, 1.5in left (binding).
  hollywood: make({
    pageWidth: 816,
    pageHeight: 1056,
    marginTop: 96,
    marginBottom: 96,
    marginLeft: 144,
    marginRight: 96,
    pageGap: 32,
  }),
  // A4 210×297mm; uniform 1in margins.
  asian: make({
    pageWidth: 794,
    pageHeight: 1123,
    marginTop: 96,
    marginBottom: 96,
    marginLeft: 96,
    marginRight: 96,
    pageGap: 32,
  }),
}
