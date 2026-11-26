import { forwardRef, useEffect, useId, useImperativeHandle, useRef, useState } from 'react'
import { cn } from '@/lib/utils'

export type ImageInpaintCanvasHandle = {
  exportMask(): Promise<{ blob: Blob; width: number; height: number } | null>
  clear(): void
  undo(): void
}

type Point = { x: number; y: number }

/** Visual-only brush color; the exported PNG uses transparency for the edit area. */
const INPAINT_VISIBLE_STROKE = '#7fc46e'

export type InpaintStroke = {
  points: Point[]
  width: number
}

type Size = { width: number; height: number }

type CoverRect = {
  scale: number
  width: number
  height: number
  offsetX: number
  offsetY: number
}

/** Geometry used by both the visible SVG mask and pointer hit-testing. */
export function coverRect(image: Size, box: Size): CoverRect {
  if (image.width <= 0 || image.height <= 0 || box.width <= 0 || box.height <= 0) {
    return { scale: 0, width: 0, height: 0, offsetX: 0, offsetY: 0 }
  }
  const scale = Math.max(box.width / image.width, box.height / image.height)
  const width = image.width * scale
  const height = image.height * scale
  return {
    scale,
    width,
    height,
    offsetX: (box.width - width) / 2,
    offsetY: (box.height - height) / 2,
  }
}

/** Convert a pointer inside the image frame to natural-image pixel space. */
export function pointerToImagePoint(
  point: Point,
  image: Size,
  box: Size,
): Point | null {
  const cover = coverRect(image, box)
  if (cover.scale <= 0) return null
  const x = (point.x - cover.offsetX) / cover.scale
  const y = (point.y - cover.offsetY) / cover.scale
  if (x < 0 || y < 0 || x > image.width || y > image.height) return null
  return { x, y }
}

function strokePath(stroke: InpaintStroke): string {
  const first = stroke.points[0]
  if (!first) return ''
  if (stroke.points.length === 1) return `M ${first.x} ${first.y} l 0.01 0`
  return stroke.points
    .map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x} ${point.y}`)
    .join(' ')
}

/**
 * Transparent SVG brush layer over a cover-fitted image. Strokes are stored in
 * natural-image coordinates so the exported mask stays aligned no matter how
 * far the canvas is zoomed or how large the image is.
 */
export const ImageInpaintCanvas = forwardRef<
  ImageInpaintCanvasHandle,
  {
    imageUrl: string
    brushPercent: number
    disabled?: boolean
    className?: string
    onMaskChange?(hasMask: boolean): void
  }
>(function ImageInpaintCanvas(
  { imageUrl, brushPercent, disabled = false, className, onMaskChange },
  ref,
) {
  const [imageSize, setImageSize] = useState<Size | null>(null)
  const [strokes, setStrokes] = useState<InpaintStroke[]>([])
  const [cursor, setCursor] = useState<Point | null>(null)
  const activePointer = useRef<number | null>(null)
  const sourceRef = useRef<HTMLImageElement>(null)
  const hatchId = `inpaint-hatch-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`

  const readSize = (image: HTMLImageElement) => {
    if (image.naturalWidth > 0 && image.naturalHeight > 0) {
      setImageSize({ width: image.naturalWidth, height: image.naturalHeight })
    }
  }

  useEffect(() => {
    activePointer.current = null
    setStrokes([])
    setCursor(null)
    setImageSize(null)
    const image = sourceRef.current
    if (image?.complete) readSize(image)
  }, [imageUrl])

  useEffect(() => {
    onMaskChange?.(strokes.length > 0)
  }, [onMaskChange, strokes.length])

  useEffect(() => {
    if (disabled) {
      activePointer.current = null
      setCursor(null)
    }
  }, [disabled])

  useImperativeHandle(ref, () => ({
    async exportMask() {
      if (!imageSize || strokes.length === 0) return null
      const canvas = document.createElement('canvas')
      canvas.width = imageSize.width
      canvas.height = imageSize.height
      const ctx = canvas.getContext('2d')
      if (!ctx) return null
      ctx.fillStyle = '#000'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.globalCompositeOperation = 'destination-out'
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      for (const stroke of strokes) {
        ctx.lineWidth = stroke.width
        if (stroke.points.length === 1) {
          const point = stroke.points[0]!
          ctx.beginPath()
          ctx.arc(point.x, point.y, stroke.width / 2, 0, Math.PI * 2)
          ctx.fill()
        } else if (stroke.points.length > 1) {
          ctx.beginPath()
          for (const [index, point] of stroke.points.entries()) {
            if (index === 0) ctx.moveTo(point.x, point.y)
            else ctx.lineTo(point.x, point.y)
          }
          ctx.stroke()
        }
      }
      return await new Promise<{ blob: Blob; width: number; height: number } | null>((resolve) => {
        if (typeof canvas.toBlob !== 'function') {
          resolve(null)
          return
        }
        canvas.toBlob(
          (blob) => resolve(blob ? { blob, width: canvas.width, height: canvas.height } : null),
          'image/png',
        )
      })
    },
    clear() {
      activePointer.current = null
      setStrokes([])
    },
    undo() {
      activePointer.current = null
      setStrokes((current) => current.slice(0, -1))
    },
  }), [imageSize, strokes])

  const pointerPoint = (event: React.PointerEvent<SVGSVGElement>): Point | null => {
    if (!imageSize) return null
    const rect = event.currentTarget.getBoundingClientRect()
    return pointerToImagePoint(
      { x: event.clientX - rect.left, y: event.clientY - rect.top },
      imageSize,
      { width: rect.width, height: rect.height },
    )
  }

  const endStroke = (event: React.PointerEvent<SVGSVGElement>) => {
    if (activePointer.current !== event.pointerId) return
    activePointer.current = null
    if (event.type !== 'pointerup' || !pointerPoint(event)) setCursor(null)
  }

  const hatchStep = imageSize ? Math.max(8, imageSize.width * 0.012) : 8
  const brushWidth = imageSize ? Math.max(1, (imageSize.width * brushPercent) / 100) : 1

  return (
    <>
      <img
        ref={sourceRef}
        data-testid="inpaint-source-image"
        src={imageUrl}
        alt=""
        aria-hidden="true"
        className="hidden"
        onLoad={(event) => readSize(event.currentTarget)}
      />
      {imageSize && (
        <svg
          data-testid="inpaint-mask-canvas"
          viewBox={`0 0 ${imageSize.width} ${imageSize.height}`}
          preserveAspectRatio="xMidYMid slice"
          className={cn(
            'nodrag nopan absolute inset-0 h-full w-full touch-none overflow-hidden rounded-[calc(1.5rem-1px)]',
            disabled ? 'pointer-events-none' : 'cursor-crosshair',
            className,
          )}
          aria-label="Inpaint mask"
          onPointerDown={(event) => {
            if (disabled || activePointer.current !== null || event.button !== 0) return
            event.preventDefault()
            event.stopPropagation()
            const point = pointerPoint(event)
            if (!point) return
            activePointer.current = event.pointerId
            event.currentTarget.setPointerCapture?.(event.pointerId)
            setStrokes((current) => [...current, { points: [point], width: brushWidth }])
            setCursor(point)
          }}
          onPointerMove={(event) => {
            if (disabled) return
            const point = pointerPoint(event)
            setCursor(point)
            if (!point || activePointer.current !== event.pointerId) return
            event.preventDefault()
            setStrokes((current) => {
              const last = current.at(-1)
              if (!last) return current
              return [...current.slice(0, -1), { ...last, points: [...last.points, point] }]
            })
          }}
          onPointerUp={endStroke}
          onPointerCancel={endStroke}
          onLostPointerCapture={endStroke}
          onPointerLeave={() => {
            if (activePointer.current === null) setCursor(null)
          }}
        >
          <defs>
            <pattern
              id={hatchId}
              width={hatchStep}
              height={hatchStep}
              patternUnits="userSpaceOnUse"
              patternTransform="rotate(45)"
            >
              <rect width="100%" height="100%" fill={INPAINT_VISIBLE_STROKE} fillOpacity={0.18} />
              <line
                x1={0}
                y1={0}
                x2={0}
                y2={hatchStep}
                stroke={INPAINT_VISIBLE_STROKE}
                strokeOpacity={0.55}
                strokeWidth={Math.max(1, imageSize.width * 0.0035)}
              />
            </pattern>
          </defs>
          {strokes.map((stroke, index) => (
            <g key={index} pointerEvents="none">
              <path
                d={strokePath(stroke)}
                fill="none"
                stroke={INPAINT_VISIBLE_STROKE}
                strokeOpacity={0.34}
                strokeWidth={stroke.width}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path
                d={strokePath(stroke)}
                fill="none"
                stroke={`url(#${hatchId})`}
                strokeOpacity={0.9}
                strokeWidth={stroke.width}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </g>
          ))}
          {cursor && (
            <circle
              cx={cursor.x}
              cy={cursor.y}
              r={brushWidth / 2}
              fill="none"
              stroke={INPAINT_VISIBLE_STROKE}
              strokeOpacity={0.9}
              strokeWidth={Math.max(1, imageSize.width * 0.002)}
              pointerEvents="none"
            />
          )}
        </svg>
      )}
    </>
  )
})
