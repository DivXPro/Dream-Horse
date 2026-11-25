import type { Shot } from '@dreamloom/script-core'
import { useTranslation } from '@/i18n/index.js'
import type { ImageGenJobStatus } from '../imagegen/api.js'
import { ImageArea } from './ImageArea.js'
import { ImageGenerationOverlay } from './ImageGenerationOverlay.js'

export type ShotCardProps = {
  shot: Shot
  /** Derived display number, e.g. "01-01". */
  number: string
  /** Resolved image url, or null for the placeholder. */
  imageUrl: string | null
  generationStatus?: ImageGenJobStatus | undefined
  /** Card click — opens the canvas focused on this shot. */
  onOpen?(): void
}

/** Read-only shot thumbnail with its number and generation status. */
export function ShotCard({ shot, number, imageUrl, generationStatus, onOpen }: ShotCardProps) {
  const { t } = useTranslation()
  const label = `SHOT ${number}`

  return (
    <div
      data-testid={`shot-card-${shot.id}`}
      className={`relative min-h-36 w-64 shrink-0 self-stretch overflow-hidden rounded-xl bg-card ring-1 ring-foreground/10 ${
        onOpen ? 'cursor-pointer transition-colors hover:bg-accent/40' : ''
      }`}
      onClick={() => onOpen?.()}
    >
      {/* The thumbnail fills the card without sizing the horizontal row. */}
      <ImageArea
        imageUrl={imageUrl}
        alt={label}
        className="absolute inset-0 rounded-[inherit]"
        badge={
          <span className="absolute left-2 top-2 z-10 rounded-md bg-background/85 px-1.5 py-0.5 text-xs font-semibold tracking-wide">
            {label}
          </span>
        }
        actions={
          <ImageGenerationOverlay
            busy={generationStatus !== undefined}
            status={generationStatus && t(`generationQueue.status.${generationStatus}`)}
          />
        }
      />
    </div>
  )
}
