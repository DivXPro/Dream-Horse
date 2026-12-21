/**
 * Pure page-break computation: given top-level block heights and the page
 * content height, return the indexes of blocks that START a new page.
 * Rules (per the spec):
 * - breaks only at block boundaries;
 * - exact fits fit (no break);
 * - a block taller than a whole page stays on its page and overflows;
 * - never break before the first block.
 */
export function computePageBreaks(blockHeights: number[], contentHeight: number): number[] {
  const breaks: number[] = []
  let used = 0
  blockHeights.forEach((height, index) => {
    if (height === 0) return
    // `used > 0` keeps a zero-height run from emitting a break for an empty
    // page: only a page that already holds content can overflow.
    if (index > 0 && used > 0 && used + height > contentHeight) {
      breaks.push(index)
      used = 0
    }
    used += height
  })
  return breaks
}
