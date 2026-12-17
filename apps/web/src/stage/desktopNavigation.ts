// Hash changes also come from browser history and links outside useHashRoute.
// Let the mounted editor finish saving before the app observes a different route.
let activeGuard: (() => void) | undefined

export function hasDesktopStageGuard(): boolean {
  return activeGuard !== undefined
}

export function guardDesktopStageNavigation(close: () => Promise<void>, holdUnload?: () => boolean): () => void {
  const originalHash = location.hash
  let pending = false
  const holdDocument = (event: BeforeUnloadEvent) => {
    if (holdUnload && !holdUnload()) return
    event.preventDefault()
    event.returnValue = ''
  }

  const beforeRouteChange = (event: Event) => {
    if (location.hash === originalHash) return
    event.stopImmediatePropagation()
    if (pending) return
    pending = true
    void close().then(() => {
      stop()
      window.dispatchEvent(new HashChangeEvent('hashchange'))
    }, () => {
      history.replaceState(history.state, '', originalHash)
      pending = false
    })
  }

  function stop() {
    if (activeGuard === stop) activeGuard = undefined
    window.removeEventListener('hashchange', beforeRouteChange, true)
    window.removeEventListener('beforeunload', holdDocument)
  }

  activeGuard = stop
  window.addEventListener('beforeunload', holdDocument)
  window.addEventListener('hashchange', beforeRouteChange, true)
  return stop
}
