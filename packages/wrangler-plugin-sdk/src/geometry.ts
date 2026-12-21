import type { InteractionRect } from '@dreamloom/wrangler/web'

type Size = Pick<InteractionRect, 'width' | 'height'>
type Point = Pick<InteractionRect, 'x' | 'y'>

export function getVideoRects(
  viewport: Size,
  video: Size,
  fit: 'contain' | 'cover' = 'contain',
): { videoRect: InteractionRect | undefined; visibleVideoRect: InteractionRect | undefined } {
  if (![viewport.width, viewport.height, video.width, video.height].every(
    (dimension) => Number.isFinite(dimension) && dimension > 0,
  )) {
    return { videoRect: undefined, visibleVideoRect: undefined }
  }

  const widthScale = viewport.width / video.width
  const heightScale = viewport.height / video.height
  const scale = fit === 'cover' ? Math.max(widthScale, heightScale) : Math.min(widthScale, heightScale)
  const width = video.width * scale
  const height = video.height * scale
  const videoRect = { x: (viewport.width - width) / 2, y: (viewport.height - height) / 2, width, height }
  const x = Math.max(0, videoRect.x)
  const y = Math.max(0, videoRect.y)
  return {
    videoRect,
    visibleVideoRect: {
      x,
      y,
      width: Math.min(viewport.width, videoRect.x + width) - x,
      height: Math.min(viewport.height, videoRect.y + height) - y,
    },
  }
}

export function videoPointToStage(videoRect: InteractionRect, { x, y }: Point): Point {
  return { x: videoRect.x + x * videoRect.width, y: videoRect.y + y * videoRect.height }
}
