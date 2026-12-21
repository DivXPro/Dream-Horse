import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { CaretLeft, CaretRight, Check, CircleNotch, ClockCounterClockwise, X } from '@phosphor-icons/react'
import type { ReplaceEntityImageCommand } from '@dreamloom/script-core'
import { Button } from '@/components/ui/button'
import { IconSwap } from '@/components/ui/icon-swap'
import { ImageOverlayButton } from '@/components/ui/icon-tooltip'
import { useTranslation } from '@/i18n'
import { errorText } from '@/i18n/ui-error.js'
import { cn } from '@/lib/utils'

export type EntityCardImageHistory = {
  /** Newest first. Selecting a version keeps its original position. */
  versions: readonly { assetId: string; url: string }[]
  currentAssetId: string | undefined
  onSelect: (assetId: string) => Promise<void>
}

export function hasImageHistory(history: EntityCardImageHistory | undefined): history is EntityCardImageHistory {
  return !!history && history.versions.length >= (history.currentAssetId ? 2 : 1)
}

function HistoryPhoto({ url, alt, attempt, onReady, onError }: {
  url: string
  alt: string
  attempt: number
  onReady: (url: string) => void
  onError: (url: string) => void
}) {
  const [loaded, setLoaded] = useState<{ front: string; back?: string }>({ front: url })
  const requested = useRef<HTMLImageElement>(null)
  const loading = loaded.front !== url
  const layers = loading ? [loaded.front, url] : loaded.back ? [loaded.back, loaded.front] : [loaded.front]

  // A previously decoded back layer can return to the front without another load event.
  useLayoutEffect(() => {
    if (requested.current?.complete && requested.current.naturalWidth > 0) {
      if (loading) setLoaded({ front: url, back: loaded.front })
      onReady(url)
    }
  }, [url, loaded.front, loading, attempt, onReady])

  return layers.map((source) => {
    const selected = source === url
    return (
      <img
        key={selected && attempt ? source + ':' + attempt : source}
        ref={selected ? requested : undefined}
        data-testid={selected ? 'image-history-preview' : undefined}
        src={source}
        alt={selected ? alt : ''}
        draggable={false}
        className={cn(
          'absolute inset-0 size-full select-none object-cover',
          selected && loading && 'opacity-0',
          selected && !loading && loaded.back && 'motion-safe:animate-in motion-safe:fade-in motion-safe:duration-150',
        )}
        onLoad={selected ? () => {
          if (loading) setLoaded({ front: url, back: loaded.front })
          onReady(url)
        } : undefined}
        onError={selected ? () => onError(url) : undefined}
      />
    )
  })
}

function HistoryReel({ history, previewId, saving, onPreview }: {
  history: EntityCardImageHistory
  previewId: string
  saving: boolean
  onPreview: (assetId: string) => void
}) {
  const { t } = useTranslation()
  const { versions, currentAssetId } = history
  const rail = useRef<HTMLDivElement>(null)
  const stripId = useId()
  const [pageSize, setPageSize] = useState(4)
  // Remember an image on the page, so resizing keeps that part of the history in view.
  const [anchor, setAnchor] = useState(() => previewId)
  useLayoutEffect(() => {
    const el = rail.current
    if (!el) return
    const measure = () => {
      if (!el.clientWidth) return
      const style = getComputedStyle(el)
      const thumb = parseFloat(style.getPropertyValue('--thumb'))
      const nav = parseFloat(style.getPropertyValue('--nav'))
      const gap = parseFloat(style.columnGap)
      const capacity = (width: number) => Math.max(1, Math.floor((width + gap) / (thumb + gap)))
      const allFit = versions.length <= capacity(el.clientWidth)
      setPageSize(allFit ? versions.length : capacity(el.clientWidth - 2 * (nav + gap)))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [versions.length])

  const index = Math.max(0, versions.findIndex(version => version.assetId === anchor))
  const page = Math.floor(index / pageSize)
  const pages = Math.ceil(versions.length / pageSize)
  const first = page * pageSize
  const goToPage = (next: number) => setAnchor(versions[next * pageSize]!.assetId)

  return (
    <div ref={rail} data-testid="image-history-reel"
      className="absolute inset-x-2 bottom-2 grid items-center gap-x-1 [--thumb:40px] [--nav:28px] pointer-coarse:[--thumb:44px] pointer-coarse:[--nav:44px] motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-1 motion-safe:duration-200"
      style={{ gridTemplateColumns: pages > 1 ? 'var(--nav) minmax(0, 1fr) var(--nav)' : 'minmax(0, 1fr)' }}
    >
      {pages > 1 && (
        <ImageOverlayButton label={t('entity.imageHistory.newer')} aria-controls={stripId}
          disabled={saving || page === 0} className="justify-self-center" onClick={() => goToPage(page - 1)}>
          <CaretLeft />
        </ImageOverlayButton>
      )}
      <div id={stripId} className="grid min-w-0 justify-center gap-x-1"
        style={{ gridTemplateColumns: `repeat(${Math.min(pageSize, versions.length)}, minmax(0, var(--thumb)))` }}>
        {versions.slice(first, first + pageSize).map((version, offset) => {
          const number = versions.length - first - offset
          const current = version.assetId === currentAssetId
          const label = t(current ? 'entity.imageHistory.previewCurrent' : 'entity.imageHistory.preview', { number })
          return (
            <button key={version.assetId} data-testid={`image-history-version-${version.assetId}`}
              type="button" title={label} aria-label={label} aria-pressed={version.assetId === previewId}
              aria-current={current} disabled={saving}
              className="relative h-(--thumb) min-w-0 rounded-lg border border-transparent p-0.5 outline-white transition-colors hover:bg-white/20 focus-visible:outline-2 aria-pressed:border-white"
              onClick={() => {
                setAnchor(version.assetId)
                onPreview(version.assetId)
              }}>
              <img src={version.url} alt="" draggable={false} className="size-full rounded-[5px] border border-white/30 object-cover" />
              {current && (
                <span aria-hidden className="absolute top-1 right-1 grid size-3.5 place-items-center rounded-full border border-white/95 bg-[#4b5646] text-white">
                  <Check weight="bold" className="size-2.5" />
                </span>
              )}
            </button>
          )
        })}
      </div>
      {pages > 1 && (
        <>
          <ImageOverlayButton label={t('entity.imageHistory.older')} aria-controls={stripId}
            disabled={saving || page === pages - 1} className="justify-self-center" onClick={() => goToPage(page + 1)}>
            <CaretRight />
          </ImageOverlayButton>
          <span role="status" className="col-span-full mt-0.5 text-center text-[10px] leading-3 font-medium text-white/90 tabular-nums">
            {page + 1} / {pages}
          </span>
        </>
      )}
    </div>
  )
}

/** The ordinary media and the history controls occupy the same card image rectangle. */
export function EntityImageHistory({ history, slot, alt, children }: {
  history: EntityCardImageHistory | undefined
  slot: ReplaceEntityImageCommand['slot']
  alt: string
  children: ReactNode
}) {
  const { t } = useTranslation()
  const id = useId()
  const frame = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const [selection, setSelection] = useState<{
    slot: typeof slot; current: string | undefined; preview: string
  } | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [readyUrl, setReadyUrl] = useState('')
  const [failedUrl, setFailedUrl] = useState('')
  const [attempt, setAttempt] = useState(0)
  const available = hasImageHistory(history)
  const reviewing = available && selection !== null && selection.slot === slot && selection.current === history.currentAssetId
  const index = reviewing ? Math.max(0, history.versions.findIndex(v => v.assetId === selection.preview)) : 0
  const preview = reviewing ? history.versions[index] : undefined
  const photoFailed = preview !== undefined && failedUrl === preview.url
  const ready = preview !== undefined && preview.url === readyUrl && !photoFailed

  useEffect(() => {
    if (selection && !reviewing) setSelection(null)
  }, [selection, reviewing])
  useEffect(() => {
    if (!reviewing || saving) return
    const outside = (event: Event) => {
      if (event.target instanceof Node && !frame.current?.contains(event.target)) setSelection(null)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      setSelection(null)
      trigger.current?.focus({ preventScroll: true })
    }
    document.addEventListener('click', outside, true)
    document.addEventListener('keydown', escape, true)
    return () => {
      document.removeEventListener('click', outside, true)
      document.removeEventListener('keydown', escape, true)
    }
  }, [reviewing, saving])

  const choose = (assetId: string) => {
    if (!available || preview?.assetId === assetId) return
    setError('')
    setFailedUrl('')
    setAttempt(0)
    setSelection({ slot, current: history.currentAssetId, preview: assetId })
  }
  const apply = async (restoreFocus: boolean) => {
    if (saving || !ready || !preview || !history) return
    const focusedBeforeSave = document.activeElement
    setSaving(true)
    setError('')
    try {
      await history.onSelect(preview.assetId)
      setSelection(null)
      if (restoreFocus && (document.activeElement === focusedBeforeSave || document.activeElement === document.body)) {
        trigger.current?.focus({ preventScroll: true })
      }
    } catch (cause) {
      setError(errorText(cause, t) || t('common.error'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div ref={frame} tabIndex={available ? -1 : undefined} className={cn(
      'group group/image-actions absolute inset-0 rounded-[inherit] [--image-action-size:1.5rem] pointer-coarse:[--image-action-size:2.75rem]',
      available && [
        '[--image-action-step:calc(var(--image-action-size)+var(--spacing))]',
        '[&_[role=tablist]]:max-w-[calc(100%-var(--spacing)*4-var(--image-action-step)*2)]',
      ],
    )}>
      {available && (
        <div data-testid="image-history-actions" className={cn(
          'image-card-actions nodrag absolute top-2 right-2 z-20 flex items-center gap-1',
          !reviewing && 'image-hover-action group-has-[[data-image-preview]]/image-actions:right-[calc(var(--spacing)*2+var(--image-action-step))]',
        )}>
          {preview && preview.assetId !== history.currentAssetId && (
            <ImageOverlayButton data-testid="image-history-apply" tone="confirm" side="bottom"
              label={t('entity.imageHistory.apply')} disabled={saving || !ready}
              aria-busy={saving || (!ready && !photoFailed)}
              className="motion-safe:animate-in motion-safe:fade-in motion-safe:duration-150"
              onClick={(event) => void apply(event.detail === 0)}>
              {saving ? <CircleNotch className="animate-spin" /> : <Check weight="bold" />}
            </ImageOverlayButton>
          )}
          <ImageOverlayButton data-testid="image-history-toggle" key="toggle" ref={trigger}
            label={t(reviewing ? 'common.cancel' : 'entity.imageHistory.open')} side="bottom"
            aria-expanded={reviewing} aria-controls={reviewing ? id : undefined} disabled={saving} focusableWhenDisabled
            onClick={(event) => {
              if (reviewing) {
                setSelection(null)
                if (event.detail > 0) event.currentTarget.blur()
              } else {
                setReadyUrl('')
                choose(history.currentAssetId ?? history.versions[0]!.assetId)
              }
            }}>
            <IconSwap state={reviewing ? 'b' : 'a'} iconA={<ClockCounterClockwise />} iconB={<X />} />
          </ImageOverlayButton>
        </div>
      )}
      {reviewing && preview ? (
        <div id={id} role="group" aria-label={t('entity.imageHistory.open')} className="nodrag absolute inset-0 isolate overflow-hidden bg-muted">
          <HistoryPhoto url={preview.url} alt={`${alt} · V${history.versions.length - index}`}
            attempt={attempt} onReady={setReadyUrl} onError={setFailedUrl} />
          <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-2/5 bg-gradient-to-t from-black/65 to-transparent" />
          {(error || photoFailed) && (
            <div role="alert" className="absolute inset-x-2 top-14 flex max-h-1/3 items-center justify-between gap-2 overflow-auto rounded-lg bg-background/95 px-2.5 py-1.5 text-xs text-foreground">
              {photoFailed ? t('entity.imageHistory.loadFailed') : error}
              {photoFailed && <Button size="xs" variant="ghost" onClick={() => {
                setReadyUrl('')
                setFailedUrl('')
                setAttempt(value => value + 1)
              }}>{t('common.retry')}</Button>}
            </div>
          )}
          <HistoryReel history={history} previewId={preview.assetId} saving={saving} onPreview={choose} />
        </div>
      ) : children}
    </div>
  )
}
