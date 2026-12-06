import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  CircleNotch as LoaderCircle,
  Plus,
  Trash,
} from '@phosphor-icons/react'
import type { DramaMedium } from '@dreamloom/script-core'
import { Button, destructiveActionClassName } from '@/components/ui/button'
import { useAppRuntime } from '../runtime.js'
import { useHashRoute } from '../router.js'
import { setWritingEntry } from '../dramas/api.js'
import {
  createFilmBeat,
  deleteFilmBeat,
  getFilmBlueprint,
  reorderFilmBeats,
  saveFilmBlueprint,
  updateFilmBeat,
} from '../outline/api.js'
import type { FilmBeat, FilmBlueprint } from '../outline/api.js'
import { useTranslation } from '../i18n/index.js'
import { errorText } from '../i18n/ui-error.js'
import { NO_SUGGESTIONS } from '@/lib/no-suggestions'

type SaveStatus = 'idle' | 'saving' | 'saved' | 'error'

const EMPTY_BLUEPRINT: FilmBlueprint = {
  logline: '',
  synopsis: '',
  runtimeMinutes: null,
  createdAt: 0,
  updatedAt: 0,
}

export function FilmBlueprintView({
  medium,
}: {
  medium: DramaMedium
}) {
  const { dramaId, session } = useAppRuntime()
  const { navigate } = useHashRoute()
  const { t } = useTranslation()
  const [blueprint, setBlueprint] = useState<FilmBlueprint>(EMPTY_BLUEPRINT)
  const [beats, setBeats] = useState<FilmBeat[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [overviewStatus, setOverviewStatus] = useState<SaveStatus>('idle')
  const [beatsStatus, setBeatsStatus] = useState<SaveStatus>('idle')
  const mounted = useRef(false)
  const overviewTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const beatTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>())
  const pendingPatches = useRef(new Map<string, Partial<FilmBeat>>())
  const latestBlueprint = useRef<FilmBlueprint>(EMPTY_BLUEPRINT)
  const overviewRevision = useRef(0)
  const overviewSavedRevision = useRef(0)
  const overviewSaving = useRef(false)
  const overviewAgain = useRef(false)
  const overviewBackground = useRef(false)
  const beatSaving = useRef(new Set<string>())
  const beatAgain = useRef(new Set<string>())
  const beatBackground = useRef(new Set<string>())

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    void getFilmBlueprint(dramaId)
      .then((payload) => {
        if (cancelled) return
        const next = payload.blueprint ?? EMPTY_BLUEPRINT
        latestBlueprint.current = next
        overviewRevision.current = 0
        overviewSavedRevision.current = 0
        setBlueprint(next)
        setBeats(payload.beats)
        setOverviewStatus('idle')
        setBeatsStatus('idle')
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

  function scheduleOverviewSave() {
    if (overviewTimer.current) clearTimeout(overviewTimer.current)
    overviewTimer.current = setTimeout(() => runOverviewSave(), 650)
  }

  function runOverviewSave(background = !mounted.current) {
    if (overviewTimer.current) {
      clearTimeout(overviewTimer.current)
      overviewTimer.current = null
    }
    if (overviewRevision.current <= overviewSavedRevision.current) {
      if (mounted.current && !background) setOverviewStatus('saved')
      return
    }
    if (overviewSaving.current) {
      overviewAgain.current = true
      overviewBackground.current ||= background
      return
    }
    const revision = overviewRevision.current
    const snapshot = latestBlueprint.current
    overviewSaving.current = true
    if (mounted.current && !background) setOverviewStatus('saving')
    let failed = false
    void saveFilmBlueprint(dramaId, {
      logline: snapshot.logline,
      synopsis: snapshot.synopsis,
      runtimeMinutes: snapshot.runtimeMinutes,
    })
      .then(() => {
        overviewSavedRevision.current = Math.max(overviewSavedRevision.current, revision)
        if (!mounted.current || background) return
        if (overviewRevision.current <= overviewSavedRevision.current) {
          setOverviewStatus('saved')
          setError(null)
        }
      })
      .catch((cause: unknown) => {
        failed = true
        if (!mounted.current || background) return
        setOverviewStatus('error')
        setError(errorText(cause, t))
      })
      .finally(() => {
        overviewSaving.current = false
        const nextBackground = overviewBackground.current || background
        overviewBackground.current = false
        if (failed) {
          overviewAgain.current = false
          return
        }
        if (overviewAgain.current) {
          overviewAgain.current = false
          runOverviewSave(nextBackground)
          return
        }
        if (overviewRevision.current > overviewSavedRevision.current) scheduleOverviewSave()
      })
  }

  const setBlueprintField = (patch: Partial<FilmBlueprint>) => {
    const next = { ...latestBlueprint.current, ...patch }
    latestBlueprint.current = next
    setBlueprint(next)
    overviewRevision.current += 1
    if (!overviewSaving.current) setOverviewStatus('idle')
    scheduleOverviewSave()
  }

  function runBeatSave(beatId: string, background = !mounted.current) {
    const timer = beatTimers.current.get(beatId)
    if (timer) clearTimeout(timer)
    beatTimers.current.delete(beatId)
    if (beatSaving.current.has(beatId)) {
      beatAgain.current.add(beatId)
      if (background) beatBackground.current.add(beatId)
      return
    }
    const pending = pendingPatches.current.get(beatId)
    if (!pending) return
    pendingPatches.current.delete(beatId)
    beatSaving.current.add(beatId)
    if (mounted.current && !background) setBeatsStatus('saving')
    let failed = false
    void updateFilmBeat(dramaId, beatId, pending)
      .then(() => {
        if (!mounted.current || background) return
        setError(null)
      })
      .catch((cause: unknown) => {
        failed = true
        pendingPatches.current.set(beatId, {
          ...pending,
          ...(pendingPatches.current.get(beatId) ?? {}),
        })
        if (!mounted.current || background) return
        setBeatsStatus('error')
        setError(errorText(cause, t))
      })
      .finally(() => {
        beatSaving.current.delete(beatId)
        const nextBackground = beatBackground.current.delete(beatId) || background
        if (failed) {
          beatAgain.current.delete(beatId)
          return
        }
        if (beatAgain.current.delete(beatId)) {
          runBeatSave(beatId, nextBackground)
          return
        }
        if (
          mounted.current &&
          !background &&
          beatSaving.current.size === 0 &&
          pendingPatches.current.size === 0
        ) {
          setBeatsStatus('saved')
        }
      })
  }

  const patchBeat = (beatId: string, patch: Partial<FilmBeat>) => {
    setBeats((current) => current.map((beat) => (
      beat.id === beatId ? { ...beat, ...patch } : beat
    )))
    const merged = { ...(pendingPatches.current.get(beatId) ?? {}), ...patch }
    pendingPatches.current.set(beatId, merged)
    const existing = beatTimers.current.get(beatId)
    if (existing) clearTimeout(existing)
    if (!beatSaving.current.has(beatId)) setBeatsStatus('idle')
    beatTimers.current.set(beatId, setTimeout(() => runBeatSave(beatId), 650))
  }

  const addBeat = () => {
    const lastAct = beats[beats.length - 1]?.actLabel ?? t('outline.film.firstAct')
    void createFilmBeat(dramaId, {
      actLabel: lastAct,
      title: t('outline.film.newBeatTitle'),
      summary: '',
    })
      .then((beat) => setBeats((current) => [...current, beat]))
      .catch((cause: unknown) => setError(errorText(cause, t)))
  }

  const removeBeat = (beatId: string) => {
    const timer = beatTimers.current.get(beatId)
    if (timer) clearTimeout(timer)
    beatTimers.current.delete(beatId)
    pendingPatches.current.delete(beatId)
    beatAgain.current.delete(beatId)
    beatBackground.current.delete(beatId)
    void deleteFilmBeat(dramaId, beatId)
      .then(() => setBeats((current) => current.filter((beat) => beat.id !== beatId)))
      .catch((cause: unknown) => setError(errorText(cause, t)))
  }

  const flushRef = useRef<() => void>(() => {})
  flushRef.current = () => {
    runOverviewSave(true)
    for (const beatId of pendingPatches.current.keys()) runBeatSave(beatId, true)
  }

  useEffect(() => () => flushRef.current(), [])

  const moveBeat = (beatId: string, direction: -1 | 1) => {
    const index = beats.findIndex((beat) => beat.id === beatId)
    const target = index + direction
    if (index < 0 || target < 0 || target >= beats.length) return
    const next = [...beats]
    const [moved] = next.splice(index, 1)
    if (!moved) return
    next.splice(target, 0, moved)
    setBeats(next)
    void reorderFilmBeats(dramaId, next.map((beat) => beat.id))
      .catch((cause: unknown) => setError(errorText(cause, t)))
  }

  const groups = useMemo(() => {
    const out: { actLabel: string; beats: FilmBeat[] }[] = []
    for (const beat of beats) {
      const last = out[out.length - 1]
      if (last && last.actLabel === beat.actLabel) last.beats.push(beat)
      else out.push({ actLabel: beat.actLabel, beats: [beat] })
    }
    return out
  }, [beats])

  const openScript = () => {
    void setWritingEntry(dramaId, 'script').catch(() => {})
    const episodeId = session.getEpisodeIds()[0]
    navigate({ name: 'script', dramaId, ...(episodeId ? { episodeId } : {}) })
  }

  return (
    <div className="mx-auto h-full w-full max-w-4xl overflow-auto px-8 py-10" data-testid="film-blueprint-view">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-medium tracking-[0.16em] text-muted-foreground uppercase">
            {t('outline.film.kicker')}
          </p>
          <h1 className="mt-2 text-2xl font-semibold tracking-[-0.03em]">
            {t('outline.film.title')}
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
            {t('outline.film.description')}
          </p>
        </div>
        <Button type="button" onClick={openScript}>
          {t('outline.film.openScript')}
          <ArrowRight data-icon="inline-end" />
        </Button>
      </div>

      {error && (
        <div className="mt-6 rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
          {error}
        </div>
      )}

      {loading ? (
        <p className="mt-8 text-sm text-muted-foreground" role="status">{t('outline.loading')}</p>
      ) : (
        <>
          <section className="mt-8 rounded-2xl border border-border bg-card p-5 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-sm font-medium">{t('outline.film.overview')}</h2>
              <span className="text-[11px] text-muted-foreground">
                {overviewStatus === 'saving'
                  ? t('outline.saving')
                  : overviewStatus === 'saved'
                    ? t('outline.saved')
                    : t('outline.autosaveHint')}
              </span>
            </div>
            <label className="mt-4 block text-xs font-medium text-muted-foreground">
              {t('outline.film.logline')}
              <textarea
                value={blueprint.logline}
                rows={2}
                placeholder={t('outline.film.loglinePlaceholder')}
                onChange={(event) => setBlueprintField({ logline: event.target.value })}
                onBlur={() => runOverviewSave()}
                className="mt-1.5 w-full resize-y rounded-xl border border-input bg-background px-3 py-2.5 text-sm leading-6 text-foreground outline-none placeholder:text-muted-foreground/50 focus-visible:border-ring"
              />
            </label>
            <label className="mt-4 block text-xs font-medium text-muted-foreground">
              {t('outline.film.synopsis')}
              <textarea
                value={blueprint.synopsis}
                rows={4}
                placeholder={t('outline.film.synopsisPlaceholder')}
                onChange={(event) => setBlueprintField({ synopsis: event.target.value })}
                onBlur={() => runOverviewSave()}
                className="mt-1.5 w-full resize-y rounded-xl border border-input bg-background px-3 py-2.5 text-sm leading-6 text-foreground outline-none placeholder:text-muted-foreground/50 focus-visible:border-ring"
              />
            </label>
            <label className="mt-4 block text-xs font-medium text-muted-foreground">
              {t('outline.film.runtime')}
              <input
                value={blueprint.runtimeMinutes ?? ''}
                inputMode="numeric"
                placeholder="118"
                onChange={(event) => {
                  const value = event.target.value.trim()
                  setBlueprintField({
                    runtimeMinutes: value === '' ? null : Math.max(0, Number(value) || 0),
                  })
                }}
                onBlur={() => runOverviewSave()}
                className="mt-1.5 h-8 w-28 rounded-lg border border-input bg-background px-2.5 text-sm text-foreground outline-none focus-visible:border-ring"
              />
            </label>
          </section>

          <section className="mt-8">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-medium">{t('outline.film.beats')}</h2>
                <div className="mt-1 flex min-h-4 items-center gap-2 text-xs text-muted-foreground">
                  <p>{t('outline.film.beatCount', { count: beats.length })}</p>
                  <span aria-hidden>·</span>
                  <span className="flex items-center gap-1">
                    {beatsStatus === 'saving' && <LoaderCircle className="size-3 animate-spin" />}
                    {beatsStatus === 'saving'
                      ? t('outline.saving')
                      : beatsStatus === 'saved'
                        ? t('outline.saved')
                        : beatsStatus === 'error'
                          ? t('outline.saveFailed')
                          : t('outline.autosaveHint')}
                  </span>
                </div>
              </div>
              <Button type="button" variant="outline" onClick={addBeat}>
                <Plus data-icon="inline-start" />
                {t('outline.film.addBeat')}
              </Button>
            </div>

            {beats.length === 0 ? (
              <div className="mt-5 rounded-2xl border border-dashed border-border bg-card/40 px-6 py-12 text-center">
                <p className="text-sm font-medium">{t('outline.film.emptyTitle')}</p>
                <p className="mt-2 text-sm text-muted-foreground">{t('outline.film.emptyHint')}</p>
                <Button type="button" className="mt-5" onClick={addBeat}>
                  <Plus data-icon="inline-start" />
                  {t('outline.film.addFirstBeat')}
                </Button>
              </div>
            ) : (
              <div className="mt-5 space-y-7">
                {groups.map((group, groupIndex) => (
                  <div key={`${group.actLabel}-${groupIndex}`}>
                    <div className="mb-3 flex items-center gap-3">
                      <span className="text-xs font-medium tracking-[0.14em] text-muted-foreground uppercase">
                        {group.actLabel}
                      </span>
                      <span className="h-px flex-1 bg-border" />
                    </div>
                    <div className="space-y-3">
                      {group.beats.map((beat) => {
                        const index = beats.findIndex((item) => item.id === beat.id)
                        return (
                          <article
                            key={beat.id}
                            className="rounded-2xl border border-border bg-card p-4 shadow-sm"
                            data-testid={`film-beat-${beat.id}`}
                          >
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="w-8 text-xs font-medium tabular-nums text-muted-foreground">
                                {String(index + 1).padStart(2, '0')}
                              </span>
                              <input
                                aria-label={t('outline.film.beatTitle')}
                                value={beat.title}
                                {...NO_SUGGESTIONS}
                                onChange={(event) => patchBeat(beat.id, { title: event.target.value })}
                                onBlur={() => runBeatSave(beat.id)}
                                className="min-w-40 flex-1 rounded-lg border border-transparent bg-transparent px-2 py-1 text-sm font-medium outline-none hover:border-border focus:border-ring"
                              />
                              <input
                                aria-label={t('outline.film.actLabel')}
                                value={beat.actLabel}
                                onChange={(event) => patchBeat(beat.id, { actLabel: event.target.value })}
                                onBlur={() => runBeatSave(beat.id)}
                                className="w-24 rounded-lg border border-transparent bg-transparent px-2 py-1 text-xs text-muted-foreground outline-none hover:border-border focus:border-ring"
                              />
                              <div className="flex items-center gap-1">
                                <Button
                                  type="button"
                                  size="icon-sm"
                                  variant="ghost"
                                  aria-label={t('outline.film.moveUp')}
                                  disabled={index === 0}
                                  onClick={() => moveBeat(beat.id, -1)}
                                >
                                  <ArrowUp />
                                </Button>
                                <Button
                                  type="button"
                                  size="icon-sm"
                                  variant="ghost"
                                  aria-label={t('outline.film.moveDown')}
                                  disabled={index === beats.length - 1}
                                  onClick={() => moveBeat(beat.id, 1)}
                                >
                                  <ArrowDown />
                                </Button>
                                <Button
                                  type="button"
                                  size="icon-sm"
                                  variant="ghost"
                                  aria-label={t('outline.film.deleteBeat')}
                                  className={destructiveActionClassName}
                                  onClick={() => removeBeat(beat.id)}
                                >
                                  <Trash />
                                </Button>
                              </div>
                            </div>
                            <div className="mt-3 grid gap-3 sm:grid-cols-[minmax(0,1fr)_7rem_7rem]">
                              <textarea
                                aria-label={t('outline.film.beatSummary')}
                                value={beat.summary}
                                rows={3}
                                placeholder={t('outline.film.beatSummaryPlaceholder')}
                                onChange={(event) => patchBeat(beat.id, { summary: event.target.value })}
                                onBlur={() => runBeatSave(beat.id)}
                                className="resize-y rounded-xl border border-input bg-background px-3 py-2 text-sm leading-6 outline-none placeholder:text-muted-foreground/50 focus-visible:border-ring"
                              />
                              <input
                                aria-label={t('outline.film.beatType')}
                                value={beat.beatType ?? ''}
                                placeholder={t('outline.film.beatTypePlaceholder')}
                                onChange={(event) => patchBeat(beat.id, { beatType: event.target.value || null })}
                                onBlur={() => runBeatSave(beat.id)}
                                className="h-9 rounded-lg border border-input bg-background px-2.5 text-xs outline-none placeholder:text-muted-foreground/50 focus-visible:border-ring"
                              />
                              <input
                                aria-label={t('outline.film.approxMinute')}
                                value={beat.approxMinute ?? ''}
                                inputMode="numeric"
                                placeholder={t('outline.film.minutePlaceholder')}
                                onChange={(event) => {
                                  const value = event.target.value.trim()
                                  patchBeat(beat.id, {
                                    approxMinute: value === '' ? null : Math.max(0, Number(value) || 0),
                                  })
                                }}
                                onBlur={() => runBeatSave(beat.id)}
                                className="h-9 rounded-lg border border-input bg-background px-2.5 text-xs outline-none placeholder:text-muted-foreground/50 focus-visible:border-ring"
                              />
                            </div>
                          </article>
                        )
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}
      <p className="mt-8 text-xs leading-5 text-muted-foreground">
        {medium === 'film' ? t('outline.film.footnote') : ''}
      </p>
    </div>
  )
}
