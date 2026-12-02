import { useEffect, useState } from 'react'
import { ArrowUpRight } from '@phosphor-icons/react'
import type { DramaMedium } from '@dreamloom/script-core'
import { PromptBar } from '@/components/ui/prompt-bar'
import { AttachmentChips } from '../agent/AttachmentChips.js'
import type { DraftAttachment } from '../agent/attachment-api.js'
import { useAppRuntime } from '../runtime.js'
import { useHashRoute } from '../router.js'
import { setWritingEntry } from '../dramas/api.js'
import type { WritingEntry } from '../dramas/api.js'
import { requestAgentPrompt } from '../agent/prompt-request.js'
import { useTranslation } from '../i18n/index.js'

export function WritingStartView({
  dramaName,
  medium,
}: {
  dramaName: string
  medium: DramaMedium
}) {
  const { dramaId } = useAppRuntime()
  const { navigate } = useHashRoute()
  const { t } = useTranslation()
  const [input, setInput] = useState('')
  const [files, setFiles] = useState<DraftAttachment[]>([])
  const structureEntry: WritingEntry = medium === 'film' ? 'blueprint' : 'outline'

  useEffect(() => {
    if (medium === 'interactive') navigate({ name: 'script', dramaId })
  }, [dramaId, medium, navigate])

  if (medium === 'interactive') return null

  const choose = (entry: WritingEntry) => {
    void setWritingEntry(dramaId, entry).catch(() => {})
    navigate(entry === 'script'
      ? { name: 'script', dramaId }
      : entry === 'outline'
        ? { name: 'outline', dramaId }
        : { name: 'blueprint', dramaId })
  }

  const send = () => {
    const text = input.trim()
    if (!text && files.length === 0) return
    choose('script')
    requestAgentPrompt({ text, files: files.flatMap((item) => item.file ? [item.file] : []) })
    setInput('')
    setFiles([])
  }

  const addFiles = (selected: File[]) => {
    setFiles((current) => [
      ...current,
      ...selected.map((file) => ({ key: crypto.randomUUID(), file, status: 'ready' as const })),
    ])
  }

  const cardClassName = 'group grid grid-rows-[112px_1fr] overflow-hidden rounded-xl border border-border/70 bg-card text-left shadow-[0_1px_2px_rgba(0,0,0,0.025)] transition-[border-color,box-shadow,transform] duration-200 hover:-translate-y-0.5 hover:border-foreground/20 hover:shadow-[0_10px_28px_-18px_rgba(0,0,0,0.25)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

  return (
    <main className="min-h-0 flex-1 overflow-auto" data-testid="writing-start-view">
      <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col justify-center px-6 py-12 sm:px-8 lg:py-16">
        <header className="text-center">
          <p className="text-xs font-medium text-muted-foreground">
            {medium === 'film' ? t('start.filmEyebrow') : t('start.seriesEyebrow')}
            <span className="mx-2 text-border">/</span>
            {dramaName}
          </p>
          <h1 className="mt-5 text-3xl font-semibold tracking-[-0.035em] text-balance sm:text-4xl">
            {medium === 'film' ? t('start.filmTitle') : t('start.seriesTitle')}
          </h1>
          <p className="mx-auto mt-4 max-w-xl text-sm leading-6 text-muted-foreground">
            {medium === 'film' ? t('start.filmDescription') : t('start.seriesDescription')}
          </p>
        </header>

        <div className="mx-auto mt-10 w-full max-w-xl">
          <PromptBar
            value={input}
            onValueChange={setInput}
            onSubmit={send}
            placeholder={t('start.agentPlaceholder')}
            inputLabel={t('start.agentInputLabel')}
            submitAriaLabel={t('start.agentSend')}
            clearAriaLabel={t('common.clear')}
            attachmentLabel={t('agent.chat.attachments')}
            attachmentPickerLabel={t('agent.chat.pickAttachment')}
            canSubmit={input.trim().length > 0 || files.length > 0}
            onFilesSelected={addFiles}
            attachments={files.length > 0 ? (
              <AttachmentChips
                items={files}
                onRemove={(item) => setFiles((current) => current.filter((file) => file.key !== item.key))}
                onRetry={() => {}}
              />
            ) : undefined}
            autoFocus
            testId="start-prompt-bar"
            inputTestId="start-agent-input"
          />
        </div>

        <div className="mx-auto mt-8 w-full max-w-xl text-center">
          <p className="text-xs text-muted-foreground">{t('start.manualEntry')}</p>
          <div className="mt-4 grid grid-cols-1 gap-4 min-[440px]:grid-cols-2">
            <button
              type="button"
              data-testid="start-script"
              aria-label={t('start.directScript')}
              onClick={() => choose('script')}
              className={cardClassName}
            >
              <span className="block overflow-hidden bg-[#f7f6f2]">
                <img
                  src="/start/write-script.webp"
                  alt=""
                  className="size-full object-cover transition-transform duration-300 group-hover:scale-[1.025]"
                />
              </span>
              <span className="flex items-center justify-between gap-3 px-4 py-4">
                <span className="text-sm font-medium text-foreground">{t('start.directScript')}</span>
                <ArrowUpRight className="size-4 shrink-0 text-muted-foreground transition-[color,transform] duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-foreground" />
              </span>
            </button>
            <button
              type="button"
              data-testid={medium === 'film' ? 'start-blueprint' : 'start-outline'}
              aria-label={medium === 'film' ? t('start.buildFilmBlueprint') : t('start.buildSeriesOutline')}
              onClick={() => choose(structureEntry)}
              className={cardClassName}
            >
              <span className="block overflow-hidden bg-[#f7f6f2]">
                <img
                  src="/start/story-blueprint.webp"
                  alt=""
                  className="size-full object-cover transition-transform duration-300 group-hover:scale-[1.025]"
                />
              </span>
              <span className="flex items-center justify-between gap-3 px-4 py-4">
                <span className="text-sm font-medium text-foreground">
                  {medium === 'film' ? t('start.buildFilmBlueprint') : t('start.buildSeriesOutline')}
                </span>
                <ArrowUpRight className="size-4 shrink-0 text-muted-foreground transition-[color,transform] duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-foreground" />
              </span>
            </button>
          </div>
        </div>
      </div>
    </main>
  )
}
