import type { Shot } from '@dreamloom/script-core'
import { useState } from 'react'
import { ArrowRight, DotsThree as MoreHorizontal, Trash as Trash2 } from '@phosphor-icons/react'
import { useTranslation } from '@/i18n/index.js'
import type { ImageGenJobStatus } from '../imagegen/api.js'
import { CanvasContextMenu, type CanvasMenuEntry } from '../production/CanvasContextMenu.js'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from './ui/alert-dialog.js'
import { Button } from './ui/button.js'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './ui/dropdown-menu.js'
import { ImageArea } from './ImageArea.js'
import { ImageGenerationOverlay } from './ImageGenerationOverlay.js'
import { cn } from '@/lib/utils'

export type ShotCardProps = {
  shot: Shot
  /** Derived display number, e.g. "01-01". */
  number: string
  /** Resolved image url, or null for the placeholder. */
  imageUrl: string | null
  generationStatus?: ImageGenJobStatus | undefined
  /** Card click — opens the canvas focused on this shot. */
  onOpen?(): void
  /** Deleting a shot is board-local; the canvas owns editing and reordering. */
  onDelete?(): void
}

/** Read-only shot thumbnail with its number and generation status. */
export function ShotCard({ shot, number, imageUrl, generationStatus, onOpen, onDelete }: ShotCardProps) {
  const { t } = useTranslation()
  const label = `SHOT ${number}`
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const entries: Extract<CanvasMenuEntry, { type: 'item' }>[] = [
    ...(onOpen ? [{
      type: 'item' as const,
      key: 'open',
      label: t('storyboard.board.open'),
      icon: <ArrowRight />,
      onSelect: onOpen,
    }] : []),
    {
      type: 'item',
      key: 'delete',
      label: t('storyboard.card.deleteCard'),
      icon: <Trash2 />,
      destructive: true,
      onSelect: () => setConfirmOpen(true),
    },
  ]

  return (
    <>
      <div
        data-testid={`shot-card-${shot.id}`}
        className={`relative min-h-36 w-64 shrink-0 self-stretch overflow-hidden rounded-xl bg-card ring-1 ring-foreground/10 ${
          onOpen ? 'transition-colors hover:bg-accent/40' : ''
        }`}
        onContextMenu={(event) => {
          if (!onDelete) return
          event.preventDefault()
          event.stopPropagation()
          setContextMenu({ x: event.clientX, y: event.clientY })
        }}
      >
        {/* The thumbnail fills the card without sizing the horizontal row. */}
        <ImageArea
          imageUrl={imageUrl}
          alt={label}
          className="absolute inset-0 rounded-[inherit]"
          badge={
            <span className="pointer-events-none absolute left-2 top-2 z-10 rounded-md bg-background/85 px-1.5 py-0.5 text-xs font-semibold tracking-wide">
              {label}
            </span>
          }
          actions={
            <>
              <ImageGenerationOverlay
                busy={generationStatus !== undefined}
                status={generationStatus && t(`generationQueue.status.${generationStatus}`)}
              />
              {onOpen && (
                <button
                  type="button"
                  aria-label={label}
                  className="absolute inset-0 z-[1] cursor-pointer rounded-[inherit] outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={onOpen}
                />
              )}
              {onDelete && (
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={<Button variant="outline" size="icon-xs" />}
                    className={cn(
                      'image-hover-action absolute top-2 z-20 pointer-coarse:pointer-events-auto pointer-coarse:opacity-100',
                      imageUrl ? 'right-9' : 'right-2',
                    )}
                    aria-label={t('storyboard.card.more')}
                  >
                    <MoreHorizontal weight="bold" />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-max">
                    {entries.map((entry) => (
                      <DropdownMenuItem
                        key={entry.key}
                        variant={entry.destructive ? 'destructive' : 'default'}
                        onClick={entry.onSelect}
                      >
                        {entry.icon}
                        {entry.label}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </>
          }
        />
      </div>

      {onDelete && (
        <>
          <CanvasContextMenu
            open={contextMenu !== null}
            anchor={contextMenu}
            label={label}
            entries={entries}
            testIdPrefix={`board-shot-${shot.id}`}
            onOpenChange={(open) => {
              if (!open) setContextMenu(null)
            }}
          />
          <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>{t('storyboard.card.deleteTitle')}</AlertDialogTitle>
                <AlertDialogDescription>{t('storyboard.card.deleteDescription')}</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
                <AlertDialogAction variant="destructive" onClick={onDelete}>
                  {t('storyboard.card.confirmDelete')}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </>
      )}
    </>
  )
}
