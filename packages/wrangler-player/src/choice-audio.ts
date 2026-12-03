import type { MediaResolver } from '@dreamloom/wrangler/web'

const audioIdleTimeoutMs = 5_000

export function createChoiceAudio(
  container: HTMLElement, window: Window, resolveMedia: MediaResolver, visitSignal: AbortSignal, muted: boolean,
) {
  const sources = new Map<string, string | Promise<string>>()

  function validateUrl(url: string) {
    if (typeof url !== 'string' || !url.trim()) throw new Error('The interaction audio has no URL.')
    return url
  }

  function source(ref: string) {
    visitSignal.throwIfAborted()
    const cached = sources.get(ref)
    if (cached) return cached
    const result = resolveMedia(ref, { signal: visitSignal })
    if (typeof result === 'string') {
      const url = validateUrl(result)
      sources.set(ref, url)
      return url
    }
    const pending = result.then((value) => {
      visitSignal.throwIfAborted()
      const url = validateUrl(value)
      sources.set(ref, url)
      return url
    }).catch((error: unknown) => {
      sources.delete(ref)
      throw error
    })
    sources.set(ref, pending)
    return pending
  }

  async function prepare(ref: string) {
    try { await source(ref) } catch { return }
  }

  function play(ref: string, signal: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      signal.throwIfAborted()
      const audio = container.ownerDocument.createElement('audio')
      const listeners = new AbortController()
      let timeout: number | undefined
      let lastTime = 0
      audio.hidden = true
      audio.muted = muted

      function cleanup() {
        window.clearTimeout(timeout)
        listeners.abort()
        audio.pause()
        audio.removeAttribute('src')
        audio.load()
        audio.remove()
      }
      function fail(error: unknown) {
        if (listeners.signal.aborted) return
        cleanup()
        reject(error)
      }
      function watchProgress() {
        window.clearTimeout(timeout)
        timeout = window.setTimeout(() => fail(new Error('The interaction audio stopped progressing.')), audioIdleTimeoutMs)
      }
      audio.addEventListener('timeupdate', () => {
        if (audio.currentTime <= lastTime) return
        lastTime = audio.currentTime
        watchProgress()
      }, { signal: listeners.signal })
      audio.addEventListener('ended', () => {
        cleanup()
        resolve()
      }, { signal: listeners.signal })
      audio.addEventListener('error', () => fail(new Error('The interaction audio failed.')), { signal: listeners.signal })
      signal.addEventListener('abort', () => fail(signal.reason), { signal: listeners.signal })

      function start(url: string) {
        if (listeners.signal.aborted) return
        audio.src = url
        container.append(audio)
        void audio.play().catch(fail)
      }
      watchProgress()
      try {
        const resolved = source(ref)
        if (typeof resolved === 'string') start(resolved)
        else void resolved.then(start).catch(fail)
      } catch (error) {
        fail(error)
      }
    })
  }

  return { prepare, play }
}
