import { cn } from '@/lib/utils'

function glyphSize(ratio: string, maxSize: number): { width: number; height: number } {
  const [rawWidth = 1, rawHeight = 1] = ratio.split(':').map(Number)
  const width = Number.isFinite(rawWidth) && rawWidth > 0 ? rawWidth : 1
  const height = Number.isFinite(rawHeight) && rawHeight > 0 ? rawHeight : 1
  const scale = maxSize / Math.max(width, height)
  return {
    width: Math.round(width * scale * 100) / 100,
    height: Math.round(height * scale * 100) / 100,
  }
}

export function AspectRatioGlyph({
  ratio,
  className,
}: {
  ratio: string
  className?: string
}) {
  const adaptive = ratio === 'adaptive'
  return (
    <span
      aria-hidden="true"
      data-aspect-ratio-glyph={ratio}
      className={cn(
        'flex size-6 shrink-0 items-center justify-center rounded-[8px] bg-muted/55 p-1.5 text-muted-foreground',
        className,
      )}
    >
      <span
        className={cn('rounded-[2px] bg-current', adaptive && 'border border-dashed border-current bg-transparent')}
        style={glyphSize(adaptive ? '1:1' : ratio, 12)}
      />
    </span>
  )
}
