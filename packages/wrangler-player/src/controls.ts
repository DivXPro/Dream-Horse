import type { FilmPlayerControlsContext, FilmPlayerLabels } from './player-view.js'

export function formatTime(milliseconds: number | undefined): string {
  const seconds = milliseconds === undefined ? 0 : Math.floor(milliseconds / 1000)
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

export function mountDefaultControls({ container, player }: FilmPlayerControlsContext, labels: FilmPlayerLabels) {
  const document = container.ownerDocument
  const start = document.createElement('button')
  const toggle = document.createElement('button')
  const retry = document.createElement('button')
  const timing = document.createElement('span')
  const current = document.createElement('span')
  const duration = document.createElement('span')
  const listeners = new AbortController()
  const { signal } = listeners
  timing.className = 'wrangler-time'
  timing.append(current, ' / ', duration)
  current.dataset.wranglerTime = 'current'
  duration.dataset.wranglerTime = 'duration'
  for (const button of [start, toggle, retry]) button.type = 'button'
  start.textContent = labels.start
  retry.textContent = labels.retry
  start.dataset.wranglerControl = 'start'
  toggle.dataset.wranglerControl = 'playback'
  retry.dataset.wranglerControl = 'retry'
  container.append(start, toggle, retry, timing)

  start.addEventListener('click', () => player.restart(), { signal })
  toggle.addEventListener('click', () => {
    if (player.snapshot().paused) void player.play()
    else player.pause()
  }, { signal })
  retry.addEventListener('click', () => player.retry(), { signal })
  const unsubscribe = player.subscribe((state) => {
    const { mediaStatus, paused, settling, challengeHolding, mediaTimeMs, durationMs } = state
    toggle.textContent = paused ? labels.play : labels.pause
    toggle.disabled = Boolean(settling || challengeHolding)
      || (mediaStatus !== 'ready' && mediaStatus !== 'playing' && mediaStatus !== 'blocked')
    retry.hidden = mediaStatus !== 'failed'
    current.textContent = formatTime(mediaTimeMs)
    duration.textContent = formatTime(durationMs)
  })
  return () => {
    listeners.abort()
    unsubscribe()
  }
}
