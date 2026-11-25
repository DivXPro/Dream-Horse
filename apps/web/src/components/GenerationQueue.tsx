import { useContext, useEffect, useId, useRef, useState } from 'react'
import { CaretDown, Image, VideoCamera } from '@phosphor-icons/react'
import { cn } from '@/lib/utils'
import { useTranslation } from '@/i18n/index.js'
import { useAppRuntime } from '../runtime.js'
import { useActiveGenerationJobs } from './useActiveGenerationJobs.js'
import { ImageJobStoreContext, isActiveImageJob, OPTIMISTIC_IMAGE_JOB_PREFIX, useImageJobSnapshot } from '../imagegen/imageJobStore.js'
import type { ActiveGenerationJob } from './useActiveGenerationJobs.js'

export function GenerationQueue({ chatOpen }: { chatOpen: boolean }) {
  const { imageGen, videoGen } = useAppRuntime()
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const listId = useId()
  const surfaceRef = useRef<HTMLDivElement>(null)
  const toggleRef = useRef<HTMLButtonElement>(null)
  const store = useContext(ImageJobStoreContext)
  const polledJobs = useActiveGenerationJobs(store ? videoGen : (imageGen ?? videoGen), store ? 'video' : undefined)
  const imageJobs = useImageJobSnapshot(store)
  const jobs = store ? [
    ...imageJobs.filter(isActiveImageJob).filter(({ id }) => !id.startsWith(OPTIMISTIC_IMAGE_JOB_PREFIX))
      .map((job): ActiveGenerationJob => ({
        id: job.id, kind: 'image', status: job.status, createdAt: job.createdAt,
        label: typeof job.request?.prompt === 'string'
          ? job.request.prompt.trim().replace(/\s+/g, ' ').slice(0, 120) || null : null,
      })),
    ...polledJobs,
  ].sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0) || a.id.localeCompare(b.id)) : polledJobs
  const total = jobs.length

  useEffect(() => {
    if (!open) return
    const dismissOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !surfaceRef.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', dismissOutside)
    return () => document.removeEventListener('pointerdown', dismissOutside)
  }, [open])

  if (!open && total === 0) return null

  return (
    <div
      ref={surfaceRef}
      data-open={open}
      data-chat-open={chatOpen}
      className={cn(
        'dl-generation-queue fixed z-50 overflow-hidden border border-border bg-popover text-popover-foreground shadow-sm',
        // 始终锚定在 Agent 表面的右上角:收起时是 64px 悬浮图标,展开后是聊天面板。
        chatOpen ? 'right-4 bottom-[calc(60vh_+_1.5rem)]' : 'right-4 bottom-[calc(4rem_+_1.5rem)]',
      )}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !open) return
        event.preventDefault()
        setOpen(false)
        toggleRef.current?.focus()
      }}
    >
      <div className="dl-generation-queue-header">
        {open && (
          <>
            <span className="truncate pl-2.5 text-xs font-medium">{t('generationQueue.shortTitle')}</span>
            <span aria-live="polite" className="mr-1.5 whitespace-nowrap text-xs tabular-nums text-muted-foreground">
              {t('generationQueue.active', { total })}
            </span>
          </>
        )}
        <button
          ref={toggleRef}
          type="button"
          aria-label={open ? t('generationQueue.close') : t('generationQueue.open', { total })}
          aria-expanded={open}
          aria-controls={listId}
          className={cn('cursor-pointer outline-none', open ? 'dl-generation-queue-caret' : 'dl-generation-queue-toggle')}
          onClick={() => setOpen((previous) => !previous)}
        >
          {open ? (
            <CaretDown className="size-3.5" aria-hidden="true" />
          ) : (
            <>
              <span aria-hidden="true" className="dl-generation-queue-title truncate pl-2.5 text-left text-xs font-medium">
                {t('generationQueue.shortTitle')}
              </span>
              <span aria-hidden="true" className="dl-generation-queue-count whitespace-nowrap tabular-nums">
                {total > 99 ? '99+' : total}
              </span>
            </>
          )}
        </button>
      </div>
      <div
        id={listId}
        role="region"
        aria-label={t('generationQueue.title')}
        aria-hidden={!open}
        inert={!open}
        className="dl-generation-queue-body"
      >
        <div className="min-h-0 overflow-hidden">
          <div className="border-t border-border">
            {total === 0 ? (
              <p className="px-4 py-6 text-center text-sm text-muted-foreground">{t('generationQueue.empty')}</p>
            ) : (
              <ul className="dl-generation-queue-items divide-y divide-border overflow-y-auto px-3">
                {jobs.map((job) => {
                  const JobIcon = job.kind === 'image' ? Image : VideoCamera
                  const kind = t(`generationQueue.kind.${job.kind}`)
                  return (
                    <li key={`${job.kind}:${job.id}`} className="flex items-center gap-2.5 py-2">
                      <JobIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                      <p className="min-w-0 flex-1 truncate text-sm" title={job.label ?? kind}>
                        {job.label ?? kind}
                      </p>
                      <span className="shrink-0 text-xs text-muted-foreground">{t(`generationQueue.status.${job.status}`)}</span>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
