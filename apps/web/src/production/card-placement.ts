export type CanvasPoint = { x: number; y: number }
type CardSize = { width: number; height: number }
export type CanvasBox = CanvasPoint & CardSize

export const productionCardSizes = {
  stage: { width: 569, height: 356 },
  image: { width: 320, height: 356 },
  video: { width: 288, height: 206 },
  text: { width: 320, height: 310 },
  label: { width: 240, height: 64 },
  field: { width: 640, height: 420 },
  character: { width: 320, height: 356 },
  set: { width: 320, height: 356 },
  prop: { width: 320, height: 356 },
  roll: { width: 760, height: 480 },
  shoot: { width: 569, height: 356 },
}

export const productionFieldMinSize = { width: 280, height: 180 }

const gap = 24

function overlaps(a: CanvasBox, b: CanvasBox): boolean {
  return a.x < b.x + b.width + gap && a.x + a.width + gap > b.x &&
    a.y < b.y + b.height + gap && a.y + a.height + gap > b.y
}

/** Find the closest open spot inside the given area, starting at the preferred point. */
export function findCardPosition(
  area: CanvasBox,
  size: CardSize,
  obstacles: CanvasBox[],
  preferred = { x: area.x + (area.width - size.width) / 2, y: area.y + (area.height - size.height) / 2 },
): CanvasPoint | undefined {
  const maxX = area.x + area.width - size.width
  const maxY = area.y + area.height - size.height
  if (maxX < area.x || maxY < area.y) return undefined

  const clampX = (x: number) => Math.min(maxX, Math.max(area.x, x))
  const clampY = (y: number) => Math.min(maxY, Math.max(area.y, y))
  const start = { x: clampX(preferred.x), y: clampY(preferred.y) }
  const nearby = obstacles.filter((box) => overlaps(area, box))
  if (!nearby.some((box) => overlaps({ ...start, ...size }, box))) return start

  const xs = new Set([start.x, area.x, maxX])
  const ys = new Set([start.y, area.y, maxY])
  for (const box of nearby) {
    xs.add(clampX(box.x - gap - size.width))
    xs.add(clampX(box.x + box.width + gap))
    ys.add(clampY(box.y - gap - size.height))
    ys.add(clampY(box.y + box.height + gap))
  }
  let closest: CanvasPoint | undefined
  let bestDistance = Infinity
  for (const x of xs) {
    for (const y of ys) {
      const distance = Math.hypot(x - start.x, y - start.y)
      if (distance >= bestDistance || nearby.some((box) => overlaps({ x, y, ...size }, box))) continue
      closest = { x, y }
      bestDistance = distance
    }
  }
  return closest
}
