import { useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import type { EpisodeId } from '@dreamloom/script-core'
import { useAppRuntime } from '../runtime.js'
import { listEpisodeOutlines, saveEpisodeOutline } from '../outline/api.js'
import type { EpisodeOutline } from '../outline/api.js'
import { OutlineMarkdownEditor } from '../outline/OutlineMarkdownEditor.js'
import { useTranslation } from '../i18n/index.js'
import { errorText } from '../i18n/ui-error.js'

function OutlinePage({
  episodeId,
  outline,
  documentTitle,
}: {
  episodeId: EpisodeId
  outline?: EpisodeOutline
  documentTitle: string
}) {
  const { dramaId } = useAppRuntime()
  const { t } = useTranslation()
  const [synopsis, setSynopsis] = useState(outline?.synopsis ?? '')
  const durationMinutes = useRef<number | null>(outline?.durationMinutes ?? null)
  const mounted = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const dirty = useRef(false)
  const saving = useRef(false)
  const again = useRef(false)
  const background = useRef(false)
  const latest = useRef(outline?.synopsis ?? '')
  const lastSaved = useRef(outline?.synopsis ?? '')

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  useEffect(() => {
    const nextSynopsis = outline?.synopsis ?? ''
    setSynopsis(nextSynopsis)
    durationMinutes.current = outline?.durationMinutes ?? null
    latest.current = nextSynopsis
    lastSaved.current = nextSynopsis
    dirty.current = false
    if (timer.current) clearTimeout(timer.current)
  }, [episodeId, outline?.synopsis, outline?.durationMinutes])

  function scheduleSave() {
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => runSave(), 650)
  }

  function runSave(backgroundSave = !mounted.current) {
    if (timer.current) {
      clearTimeout(timer.current)
      timer.current = null
    }
    const snapshot = latest.current
    if (snapshot === lastSaved.current) {
      dirty.current = false
      return
    }
    if (saving.current) {
      again.current = true
      background.current ||= backgroundSave
      return
    }
    saving.current = true
    dirty.current = false
    let failed = false
    void saveEpisodeOutline(dramaId, episodeId, {
      synopsis: snapshot,
      durationMinutes: durationMinutes.current,
    })
      .then(() => {
        lastSaved.current = snapshot
      })
      .catch((cause: unknown) => {
        failed = true
        dirty.current = true
        if (!mounted.current || backgroundSave) return
        toast.error(errorText(cause, t))
      })
      .finally(() => {
        saving.current = false
        const nextBackground = background.current || backgroundSave
        background.current = false
        if (failed) {
          again.current = false
          return
        }
        if (again.current) {
          again.current = false
          runSave(nextBackground)
          return
        }
        if (dirty.current) scheduleSave()
      })
  }

  const flushRef = useRef<() => void>(() => {})
  flushRef.current = () => runSave(true)
  useEffect(() => () => flushRef.current(), [])

  return (
    <div className="outline-page h-full overflow-auto" data-outline-page="" data-testid={`series-outline-${episodeId}`}>
      <OutlineMarkdownEditor
        value={synopsis}
        sourceMode={false}
        documentTitle={documentTitle}
        onChange={(value) => {
          latest.current = value
          setSynopsis(value)
          dirty.current = true
          scheduleSave()
        }}
        onBlur={() => runSave()}
      />
    </div>
  )
}
export function SeriesOutlineView({ episodeId }: { episodeId: EpisodeId }) {
  const { dramaId, dramaName, session } = useAppRuntime()
  const { t } = useTranslation()
  const [version, setVersion] = useState(0)
  const [outlines, setOutlines] = useState<Record<string, EpisodeOutline>>({})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => session.subscribe(() => setVersion((value) => value + 1)), [session])

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    void listEpisodeOutlines(dramaId)
      .then((rows) => {
        if (!cancelled) setOutlines(Object.fromEntries(rows.map((row) => [row.episodeId, row])))
      })
      .catch((cause: unknown) => {
        if (!cancelled) setError(errorText(cause, t))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [dramaId, t])

  const episodeIds = useMemo(() => session.getEpisodeIds(), [session, version])
  const currentEpisodeId = episodeIds.includes(episodeId) ? episodeId : episodeIds[0]
  if (!currentEpisodeId) return null
  const currentOutline = outlines[currentEpisodeId]

  return (
    <div className="h-full min-h-0" data-testid="series-outline-view" data-episode-id={currentEpisodeId}>
      {error && (
        <div className="mx-8 mt-6 rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive" role="alert">
          {error}
        </div>
      )}
      {loading ? (
        <p className="px-8 py-8 text-sm text-muted-foreground" role="status">{t('outline.loading')}</p>
      ) : (
        <OutlinePage
          key={currentEpisodeId}
          episodeId={currentEpisodeId}
          documentTitle={`${dramaName ?? t('outline.series.untitled')} - ${
            session.getEpisodeTitle(currentEpisodeId) ?? t('outline.series.untitled')
          }`}
          {...(currentOutline ? { outline: currentOutline } : {})}
        />
      )}
    </div>
  )
}
