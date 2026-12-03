import { DotsThree as MoreHorizontal, Palette, Pencil, Plus, Translate, Trash as Trash2 } from '@phosphor-icons/react'
import { useState } from 'react'
import { artStyleDisplayName, BUILT_IN_ART_STYLES, findArtStyle } from '@dreamloom/script-core'
import { Button } from '@/components/ui/button'
import { CatalogLoading } from '@/components/CatalogLoading'
import { MediumIcon } from '@/components/MediumIcon'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { deleteDrama, type DramaSummary } from '../dramas/api.js'
import { RenameDramaDialog } from '../components/RenameDramaDialog.js'
import { DramaArtStyleDialog } from '../components/DramaArtStyleDialog.js'
import { LANGUAGE_LABELS, useTranslation } from '@/i18n/index.js'
import { errorText } from '@/i18n/ui-error.js'
import { MediaLibraryView } from './MediaLibraryView.js'

type PortalViewProps = {
  mode: 'dramas' | 'media'
  dramas: DramaSummary[]
  loading: boolean
  error: string | null
  onOpenDrama: (dramaId: string) => void
  onNewDrama: () => void
  onRetry: () => void
  onDramaUpdated: (drama: DramaSummary) => void
  onEditDramaLanguage: (drama: DramaSummary) => void
  onDramaDeleted: (dramaId: string) => void
}

function formatCreatedAt(createdAt: number, locale: string): string {
  return new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' }).format(createdAt)
}

function PortalLoading() {
  const { t } = useTranslation()

  return (
    <CatalogLoading label={t('media.portal.loading')} listLabel={t('media.portal.listAria')}>
      <div aria-hidden="true" className="flex aspect-[3/4] min-w-0 items-center justify-center rounded-lg border border-dashed bg-card/30">
        <div className="flex flex-col items-center gap-3 motion-safe:animate-pulse">
          <span className="size-11 rounded-full border bg-background" />
          <span className="h-3 w-16 rounded-full bg-foreground/8" />
        </div>
      </div>
      {['w-2/3', 'w-4/5', 'w-1/2'].map((titleWidth) => (
        <div
          key={titleWidth}
          aria-hidden="true"
          className="relative aspect-[3/4] min-w-0 overflow-hidden rounded-l-sm rounded-r-lg border bg-gradient-to-br from-card to-muted/60 shadow-sm"
        >
          <div className="absolute inset-y-0 left-0 w-1.5 bg-primary/10" />
          <div className="flex h-full flex-col p-5 motion-safe:animate-pulse">
            <div className="flex h-5 items-center gap-2">
              <span className="size-4 rounded-sm bg-foreground/10" />
              <span className="h-2.5 w-16 rounded-full bg-foreground/8" />
            </div>
            <span className="mt-2 h-2.5 w-24 rounded-full bg-foreground/6" />
            <span className={`mt-auto h-4 rounded-full bg-foreground/10 ${titleWidth}`} />
            <span className="mt-3 h-2.5 w-16 rounded-full bg-foreground/6" />
          </div>
        </div>
      ))}
    </CatalogLoading>
  )
}

export function PortalView({
  mode,
  dramas,
  loading,
  error,
  onOpenDrama,
  onNewDrama,
  onRetry,
  onDramaUpdated,
  onEditDramaLanguage,
  onDramaDeleted,
}: PortalViewProps) {
  const [renameTarget, setRenameTarget] = useState<DramaSummary | null>(null)
  const [styleTarget, setStyleTarget] = useState<DramaSummary | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<DramaSummary | null>(null)
  const [deleteConfirm, setDeleteConfirm] = useState('')
  const [deletePending, setDeletePending] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const { t, i18n } = useTranslation()

  const deleteName = deleteTarget?.name.trim() ?? ''
  const canDelete =
    deleteTarget !== null && deleteName.length > 0 && deleteConfirm.trim() === deleteName
  const showDeleteMismatch = deleteConfirm.trim().length > 0 && !canDelete

  const openDelete = (drama: DramaSummary) => {
    setDeleteTarget(drama)
    setDeleteConfirm('')
    setDeleteError(null)
  }

  const closeDelete = () => {
    setDeleteTarget(null)
    setDeleteConfirm('')
    setDeleteError(null)
  }

  const confirmDelete = async () => {
    if (!deleteTarget || !canDelete || deletePending) return
    setDeletePending(true)
    setDeleteError(null)
    try {
      await deleteDrama(deleteTarget.id)
      onDramaDeleted(deleteTarget.id)
      closeDelete()
    } catch (cause) {
      setDeleteError(errorText(cause, t))
    } finally {
      setDeletePending(false)
    }
  }

  if (mode === 'media') return <MediaLibraryView />

  return (
    <div className="min-h-full overflow-auto">
      <div className="w-full px-6 py-9 sm:px-8 xl:px-12">
        <section>
          {error ? (
            <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-5">
              <p className="text-sm text-destructive">{error}</p>
              <Button variant="outline" size="sm" className="mt-3" onClick={onRetry}>{t('common.retry')}</Button>
            </div>
          ) : loading ? (
            <PortalLoading />
          ) : (
            <div
              role="list"
              aria-label={t('media.portal.listAria')}
              className="catalog-card-grid"
            >
              <article role="listitem" className="min-w-0">
                <button
                  type="button"
                  onClick={onNewDrama}
                  className="flex aspect-[3/4] w-full flex-col items-center justify-center gap-3 rounded-lg border border-dashed bg-card/30 text-muted-foreground transition-colors hover:border-accent-action/50 hover:bg-accent-action/5 hover:text-accent-action"
                >
                  <span className="flex size-11 items-center justify-center rounded-full border border-accent-action/30 bg-background text-accent-action">
                    <Plus aria-hidden="true" className="size-5" />
                  </span>
                  <span className="text-sm font-medium">{t('shell.dramas.create')}</span>
                </button>
              </article>
              {dramas.map((drama) => {
                const preset = findArtStyle(BUILT_IN_ART_STYLES, drama.artStyle)
                const styleLabel = drama.artStyleName ?? (preset
                  ? artStyleDisplayName(preset, i18n.language)
                  : drama.artStyle)
                return <article key={drama.id} role="listitem" className="relative aspect-[3/4] min-w-0 overflow-hidden rounded-l-sm rounded-r-lg border bg-gradient-to-br from-card to-muted shadow-md transition-transform hover:-translate-y-0.5 hover:shadow-lg">
                  <button
                    type="button"
                    aria-label={t('media.portal.openAria', { name: drama.name })}
                    aria-describedby={styleLabel ? `drama-default-style-${drama.id}` : undefined}
                    onClick={() => onOpenDrama(drama.id)}
                    className="flex h-full w-full flex-col p-5 text-left"
                  >
                    <span aria-hidden="true" className="absolute inset-y-0 left-0 w-1.5 bg-primary/25" />
                    <span className="flex min-w-0 items-center gap-2 text-muted-foreground">
                      <MediumIcon
                        medium={drama.medium ?? 'series'}
                        className="size-5 shrink-0"
                      />
                      <span className="shrink-0 text-xs font-medium">
                        {t(`shell.dramas.${drama.medium ?? 'series'}`)}
                      </span>
                      {drama.primaryLanguage && (
                        <>
                          <span aria-hidden="true" className="h-3 w-px shrink-0 bg-border" />
                          <span lang={drama.primaryLanguage} className="truncate text-xs font-medium">
                            {LANGUAGE_LABELS[drama.primaryLanguage]}
                          </span>
                        </>
                      )}
                    </span>
                    {styleLabel && (
                      <span id={`drama-default-style-${drama.id}`} title={styleLabel} className="mt-2 min-w-0 truncate text-xs font-medium text-muted-foreground">
                        {styleLabel}
                      </span>
                    )}
                    <span className="mt-auto pt-8 line-clamp-3 text-lg font-semibold tracking-wide">{drama.name}</span>
                    <span className="mt-2 text-xs text-muted-foreground">{t('media.portal.createdAt', { date: formatCreatedAt(drama.createdAt, i18n.language) })}</span>
                  </button>
                  <div className="absolute top-2 right-2">
                    <DropdownMenu>
                      <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={t('media.portal.actionsAria', { name: drama.name })}><MoreHorizontal /></Button>} />
                      <DropdownMenuContent align="end" className="w-auto min-w-36 whitespace-nowrap">
                        <DropdownMenuItem onClick={() => setRenameTarget(drama)}>
                          <Pencil />
                          {t('media.portal.rename')}
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => onEditDramaLanguage(drama)}>
                          <Translate />
                          {t('media.portal.editLanguage')}
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => setStyleTarget(drama)}>
                          <Palette />
                          {t('media.portal.editStyle')}
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          data-testid="script-delete-item"
                          className="focus:bg-destructive/10! focus:text-destructive! focus:**:text-destructive! data-highlighted:bg-destructive/10! data-highlighted:text-destructive! data-highlighted:**:text-destructive!"
                          onClick={() => openDelete(drama)}
                        >
                          <Trash2 />
                          {t('common.delete')}
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </article>
              })}
            </div>
          )}
        </section>
      </div>
      <RenameDramaDialog
        drama={renameTarget}
        onOpenChange={(open) => { if (!open) setRenameTarget(null) }}
        onRenamed={onDramaUpdated}
      />
      {styleTarget && (
        <DramaArtStyleDialog drama={styleTarget} onClose={() => setStyleTarget(null)} onSaved={onDramaUpdated} />
      )}
      <AlertDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open && !deletePending) closeDelete()
        }}
      >
        <AlertDialogContent data-testid="script-delete-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>{t('media.portal.deleteTitle')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('media.portal.deleteDescription')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="grid gap-1.5">
            <Input
              id="script-delete-confirm-name"
              data-testid="script-delete-input"
              aria-label={t('media.portal.nameLabel')}
              aria-invalid={showDeleteMismatch || undefined}
              autoComplete="off"
              autoFocus
              disabled={deletePending}
              placeholder={t('media.portal.namePlaceholder')}
              value={deleteConfirm}
              onChange={(event) => {
                setDeleteConfirm(event.target.value)
                setDeleteError(null)
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && canDelete) {
                  event.preventDefault()
                  void confirmDelete()
                }
              }}
            />
            {deleteError ? (
              <p role="alert" className="text-xs text-destructive">{deleteError}</p>
            ) : showDeleteMismatch ? (
              <p role="alert" className="text-xs text-destructive">{t('media.portal.nameMismatch')}</p>
            ) : null}
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deletePending}>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              data-testid="script-delete-confirm"
              disabled={!canDelete || deletePending}
              onClick={() => void confirmDelete()}
            >
              {deletePending ? t('media.portal.deleting') : t('common.delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
