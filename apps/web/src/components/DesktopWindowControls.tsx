import { useEffect, useRef, useState } from 'react'
import {
  ArrowsInSimple,
  ArrowsOutSimple,
  CaretRight,
  Minus,
  Monitor,
  X,
} from '@phosphor-icons/react'
import type { WindowControls, WindowControlState, WindowTileMode } from '../../../desktop/src/window-controls-protocol.js'
import { useTranslation } from '../i18n/index.js'
import { cn } from '../lib/utils.js'

declare global {
  interface Window {
    dreamloomWindowControls?: WindowControls
  }
}

const initialState: WindowControlState = {
  focused: true,
  fullScreen: false,
  displays: [],
}

const controlButton = 'flex size-[15px] shrink-0 items-center justify-center rounded-full border border-black/10 shadow-[inset_0_0_0_0.5px_rgb(255_255_255/0.14)] outline-none transition-[filter,transform] duration-100 hover:brightness-[1.04] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring active:brightness-95'
const controlIcon = 'opacity-0 transition-opacity duration-100 group-hover/control:opacity-100 group-focus-visible/control:opacity-100'
const menuItem = 'flex h-9 w-full items-center justify-between gap-2 rounded-lg px-2 text-left text-[13px] text-popover-foreground outline-none transition-colors hover:bg-accent focus:bg-accent disabled:pointer-events-none disabled:opacity-40'
const layoutButton = 'flex h-10 items-center justify-center rounded-lg text-popover-foreground/85 outline-none transition-colors hover:bg-accent hover:text-popover-foreground focus-visible:bg-accent focus-visible:text-popover-foreground focus-visible:ring-2 focus-visible:ring-ring/60 disabled:pointer-events-none disabled:opacity-35'
const sectionLabel = 'mb-2 px-0.5 text-[11px] font-medium text-muted-foreground'

function WindowLayoutIcon({ layout }: { layout: WindowTileMode }) {
  const pane = (() => {
    switch (layout) {
      case 'left':
        return <rect x="3.5" y="3.5" width="9.5" height="13" rx="1.5" />
      case 'right':
        return <rect x="15" y="3.5" width="9.5" height="13" rx="1.5" />
      case 'top':
        return <rect x="3.5" y="3.5" width="21" height="6" rx="1.5" />
      case 'bottom':
        return <rect x="3.5" y="10.5" width="21" height="6" rx="1.5" />
      case 'topLeft':
        return <rect x="3.5" y="3.5" width="9.5" height="6" rx="1.5" />
      case 'topRight':
        return <rect x="15" y="3.5" width="9.5" height="6" rx="1.5" />
      case 'bottomLeft':
        return <rect x="3.5" y="10.5" width="9.5" height="6" rx="1.5" />
      case 'bottomRight':
        return <rect x="15" y="10.5" width="9.5" height="6" rx="1.5" />
      case 'fill':
        return <rect x="3.5" y="3.5" width="21" height="13" rx="1.5" />
    }
  })()

  return (
    <svg
      viewBox="0 0 28 20"
      className="h-[19px] w-[27px] shrink-0"
      fill="currentColor"
      aria-hidden="true"
    >
      <rect
        x="1.5"
        y="1.5"
        width="25"
        height="17"
        rx="3"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
      />
      {pane}
    </svg>
  )
}

function FullScreenModeIcon({ mode }: { mode: 'screen' | 'left' | 'right' }) {
  const pane = mode === 'screen'
    ? <rect x="4" y="4" width="12" height="8" rx="1" />
    : mode === 'left'
      ? <rect x="2.75" y="2.75" width="6.25" height="10.5" rx="0.75" />
      : <rect x="11" y="2.75" width="6.25" height="10.5" rx="0.75" />

  return (
    <svg viewBox="0 0 20 16" className="size-[17px] shrink-0" fill="currentColor" aria-hidden="true">
      <rect x="1.5" y="1.5" width="17" height="13" rx="2" fill="none" stroke="currentColor" strokeWidth="1.5" />
      {pane}
    </svg>
  )
}

const moveLayouts = [
  { mode: 'left', label: 'tileLeft' },
  { mode: 'right', label: 'tileRight' },
  { mode: 'top', label: 'tileTop' },
  { mode: 'bottom', label: 'tileBottom' },
] as const satisfies ReadonlyArray<{ mode: WindowTileMode; label: string }>

const fillLayouts = [
  { mode: 'fill', label: 'fillScreen' },
  { mode: 'topLeft', label: 'tileTopLeft' },
  { mode: 'topRight', label: 'tileTopRight' },
  { mode: 'bottomLeft', label: 'tileBottomLeft' },
  { mode: 'bottomRight', label: 'tileBottomRight' },
] as const satisfies ReadonlyArray<{ mode: WindowTileMode; label: string }>

export function DesktopWindowControls({ controls }: { controls: WindowControls }) {
  const { t } = useTranslation()
  const [state, setState] = useState(initialState)
  const [menuOpen, setMenuOpen] = useState(false)
  const [fullScreenMenuOpen, setFullScreenMenuOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)
  const greenButtonRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const fullScreenRowRef = useRef<HTMLButtonElement>(null)
  const fullScreenMenuRef = useRef<HTMLDivElement>(null)
  const openTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const fullScreenCloseTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const focusMenuOnOpen = useRef(false)
  const focusFullScreenMenuOnOpen = useRef(false)

  useEffect(() => {
    let mounted = true
    let receivedState = false
    void controls.getState().then((next) => {
      if (mounted && !receivedState) setState(next)
    }).catch(() => {})
    const unsubscribe = controls.onState((next) => {
      receivedState = true
      if (mounted) setState(next)
    })
    return () => {
      mounted = false
      unsubscribe()
    }
  }, [controls])

  useEffect(() => {
    if (!state.focused) setMenuOpen(false)
  }, [state.focused])

  useEffect(() => {
    if (!menuOpen || !focusMenuOnOpen.current) return
    focusMenuOnOpen.current = false
    menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')?.focus()
  }, [menuOpen])

  useEffect(() => {
    if (!fullScreenMenuOpen || !focusFullScreenMenuOnOpen.current) return
    focusFullScreenMenuOnOpen.current = false
    fullScreenMenuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')?.focus()
  }, [fullScreenMenuOpen])

  useEffect(() => {
    if (menuOpen) return
    setFullScreenMenuOpen(false)
    if (fullScreenCloseTimer.current) clearTimeout(fullScreenCloseTimer.current)
    fullScreenCloseTimer.current = null
  }, [menuOpen])

  useEffect(() => {
    if (!menuOpen) return
    const onPointerDown = (event: PointerEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) setMenuOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [menuOpen])

  useEffect(() => () => {
    if (openTimer.current) clearTimeout(openTimer.current)
    if (closeTimer.current) clearTimeout(closeTimer.current)
    if (fullScreenCloseTimer.current) clearTimeout(fullScreenCloseTimer.current)
  }, [])

  const clearOpenTimer = () => {
    if (openTimer.current) clearTimeout(openTimer.current)
    openTimer.current = null
  }

  const clearCloseTimer = () => {
    if (closeTimer.current) clearTimeout(closeTimer.current)
    closeTimer.current = null
  }

  const scheduleMenuOpen = () => {
    clearCloseTimer()
    if (menuOpen || openTimer.current) return
    openTimer.current = setTimeout(() => {
      openTimer.current = null
      setMenuOpen(true)
    }, 180)
  }

  const scheduleMenuClose = () => {
    clearOpenTimer()
    clearCloseTimer()
    closeTimer.current = setTimeout(() => {
      closeTimer.current = null
      setMenuOpen(false)
    }, 180)
  }

  const clearFullScreenCloseTimer = () => {
    if (fullScreenCloseTimer.current) clearTimeout(fullScreenCloseTimer.current)
    fullScreenCloseTimer.current = null
  }

  const scheduleFullScreenMenuClose = () => {
    clearFullScreenCloseTimer()
    fullScreenCloseTimer.current = setTimeout(() => {
      fullScreenCloseTimer.current = null
      setFullScreenMenuOpen(false)
    }, 160)
  }

  const run = (action: () => Promise<void>) => {
    setFullScreenMenuOpen(false)
    setMenuOpen(false)
    void action().catch(() => {})
  }

  const runTile = (mode: WindowTileMode) => run(() => controls.tile(mode))

  const focusMenuItem = (direction: 1 | -1, root = menuRef.current) => {
    const items = [...(root?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? [])]
    if (items.length === 0) return
    const current = items.indexOf(document.activeElement as HTMLButtonElement)
    const next = current < 0 ? 0 : (current + direction + items.length) % items.length
    items[next]?.focus()
  }

  const closeMenuAndRestoreFocus = () => {
    greenButtonRef.current?.focus()
    setFullScreenMenuOpen(false)
    setMenuOpen(false)
  }

  const fullScreenLabel = t(state.fullScreen ? 'shell.windowControls.exitFullScreen' : 'shell.windowControls.enterFullScreen')
  const fullScreenMenuLabel = t('shell.windowControls.fullScreenMenu')
  const displayTargets = state.fullScreen ? [] : state.displays.filter(({ current }) => !current)
  const fullScreenOptions = [
    { key: 'screen', mode: 'screen', label: 'fullScreen', run: () => controls.toggleFullScreen() },
    { key: 'left', mode: 'left', label: 'fullScreenLeft', run: () => controls.tile('left') },
    { key: 'right', mode: 'right', label: 'fullScreenRight', run: () => controls.tile('right') },
  ] as const

  return (
    <div
      ref={containerRef}
      className="desktop-window-controls fixed top-0 left-0 z-[120] flex h-9 items-start gap-[6px] px-2 pt-[9px]"
      data-desktop-window-controls
      onPointerLeave={scheduleMenuClose}
    >
      <button
        type="button"
        className={controlButton}
        aria-label={t('shell.windowControls.close')}
        title={t('shell.windowControls.close')}
        onClick={() => run(() => controls.close())}
      >
        <span className={cn(
          'flex size-[11px] items-center justify-center rounded-full text-[#7a0d07]',
          state.focused ? 'bg-[#ff5f57]' : 'bg-[#d0d0d0] dark:bg-[#5b5b58]',
        )}>
          <X className={cn(controlIcon, 'size-[7px]')} weight="bold" />
        </span>
      </button>

      <button
        type="button"
        className={controlButton}
        aria-label={t('shell.windowControls.minimize')}
        title={t('shell.windowControls.minimize')}
        onClick={() => run(() => controls.minimize())}
      >
        <span className={cn(
          'flex size-[11px] items-center justify-center rounded-full text-[#985700]',
          state.focused ? 'bg-[#febc2e]' : 'bg-[#d0d0d0] dark:bg-[#5b5b58]',
        )}>
          <Minus className={cn(controlIcon, 'size-[7px]')} weight="bold" />
        </span>
      </button>

      <div className="relative">
        <button
          ref={greenButtonRef}
          type="button"
          className={controlButton}
          aria-label={fullScreenLabel}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          data-menu-open={menuOpen}
          onPointerEnter={scheduleMenuOpen}
          onFocus={() => {
            clearCloseTimer()
            setMenuOpen(true)
          }}
          onClick={(event) => run(() => event.altKey && !state.fullScreen ? controls.zoom() : controls.toggleFullScreen())}
          onKeyDown={(event) => {
            if (event.key !== 'ArrowDown') return
            event.preventDefault()
            if (menuOpen) {
              focusMenuItem(1)
            } else {
              focusMenuOnOpen.current = true
              setMenuOpen(true)
            }
          }}
        >
          <span className={cn(
            'flex size-[11px] items-center justify-center rounded-full text-[#0b650d]',
            state.focused ? 'bg-[#28c840]' : 'bg-[#d0d0d0] dark:bg-[#5b5b58]',
          )}>
            {state.fullScreen
              ? <ArrowsInSimple className={cn(controlIcon, 'size-[7px]', menuOpen && 'opacity-100')} weight="bold" />
              : <ArrowsOutSimple className={cn(controlIcon, 'size-[7px]', menuOpen && 'opacity-100')} weight="bold" />}
          </span>
        </button>

        {menuOpen && (
          <div
            ref={menuRef}
            role="menu"
            aria-label={t('shell.windowControls.menu')}
            data-open
            className={cn(
              'desktop-window-menu absolute top-full z-[130] mt-0.5 text-popover-foreground',
              state.fullScreen ? 'min-w-40 w-max px-1.5 pt-3.5 pb-1.5' : 'w-[292px] px-3.5 pt-[22px] pb-3.5',
              displayTargets.length > 0 && 'flex max-h-[calc(100dvh-30px)] flex-col',
            )}
            onPointerEnter={clearCloseTimer}
            onPointerLeave={scheduleMenuClose}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault()
                closeMenuAndRestoreFocus()
              } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault()
                focusMenuItem(event.key === 'ArrowDown' ? 1 : -1)
              }
            }}
          >
            {!state.fullScreen && (
              <>
                {[
                  { title: 'moveAndResize', layouts: moveLayouts, columns: 'grid-cols-4' },
                  { title: 'fillAndCorners', layouts: fillLayouts, columns: 'grid-cols-5' },
                ].map(({ title, layouts, columns }) => (
                  <section key={title} className="shrink-0" aria-label={t(`shell.windowControls.${title}`)}>
                    <div className={sectionLabel}>{t(`shell.windowControls.${title}`)}</div>
                    <div className={cn('grid gap-1', columns)}>
                      {layouts.map(({ mode, label }) => (
                        <button
                          key={mode}
                          type="button"
                          role="menuitem"
                          className={layoutButton}
                          aria-label={t(`shell.windowControls.${label}`)}
                          title={t(`shell.windowControls.${label}`)}
                          onClick={() => runTile(mode)}
                        >
                          <WindowLayoutIcon layout={mode} />
                        </button>
                      ))}
                    </div>
                    <div className="my-3 h-px bg-border" />
                  </section>
                ))}
              </>
            )}

            {state.fullScreen ? (
              <button
                type="button"
                role="menuitem"
                className={cn(menuItem, 'shrink-0')}
                onClick={() => run(() => controls.toggleFullScreen())}
              >
                <span>{fullScreenLabel}</span>
                <ArrowsInSimple aria-hidden="true" className="size-3.5 text-muted-foreground" />
              </button>
            ) : (
              <div
                className="relative shrink-0"
                onPointerEnter={() => {
                  clearFullScreenCloseTimer()
                  setFullScreenMenuOpen(true)
                }}
                onPointerLeave={scheduleFullScreenMenuClose}
              >
                <button
                  ref={fullScreenRowRef}
                  type="button"
                  role="menuitem"
                  aria-label={fullScreenMenuLabel}
                  aria-haspopup="menu"
                  aria-expanded={fullScreenMenuOpen}
                  className={cn(menuItem, fullScreenMenuOpen && 'bg-accent')}
                  onClick={() => {
                    clearFullScreenCloseTimer()
                    setFullScreenMenuOpen((open) => !open)
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'ArrowRight') {
                      event.preventDefault()
                      event.stopPropagation()
                      if (fullScreenMenuOpen) {
                        focusMenuItem(1, fullScreenMenuRef.current)
                      } else {
                        focusFullScreenMenuOnOpen.current = true
                        setFullScreenMenuOpen(true)
                      }
                    } else if ((event.key === 'ArrowLeft' || event.key === 'Escape') && fullScreenMenuOpen) {
                      event.preventDefault()
                      event.stopPropagation()
                      setFullScreenMenuOpen(false)
                    }
                  }}
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <Monitor aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                    <span>{fullScreenMenuLabel}</span>
                  </span>
                  <CaretRight aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
                </button>

                {fullScreenMenuOpen && (
                  <div
                    ref={fullScreenMenuRef}
                    role="menu"
                    aria-label={fullScreenMenuLabel}
                    data-open
                    className="desktop-window-submenu absolute top-0 left-full z-[140] ml-1.5 min-w-[190px] p-1.5 text-popover-foreground"
                    onPointerEnter={clearFullScreenCloseTimer}
                    onPointerLeave={scheduleFullScreenMenuClose}
                    onKeyDown={(event) => {
                      if (event.key === 'Escape' || event.key === 'ArrowLeft') {
                        event.preventDefault()
                        event.stopPropagation()
                        setFullScreenMenuOpen(false)
                        fullScreenRowRef.current?.focus()
                      } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                        event.preventDefault()
                        event.stopPropagation()
                        focusMenuItem(event.key === 'ArrowDown' ? 1 : -1, fullScreenMenuRef.current)
                      }
                    }}
                  >
                    {fullScreenOptions.map(({ key, mode, label, run: action }) => (
                      <button
                        key={key}
                        type="button"
                        role="menuitem"
                        className={menuItem}
                        onClick={() => run(action)}
                      >
                        <span className="flex min-w-0 items-center gap-2.5">
                          <FullScreenModeIcon mode={mode} />
                          <span>{t(`shell.windowControls.${label}`)}</span>
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {displayTargets.length > 0 && (
              <section className="flex min-h-0 flex-col" aria-label={t('shell.windowControls.moveToDisplay')}>
                <div className="my-3 h-px shrink-0 bg-border" />
                <div className={sectionLabel}>{t('shell.windowControls.moveToDisplay')}</div>
                <div className="min-h-0 overflow-y-auto">
                  {displayTargets.map(({ id, label, index }) => {
                    const name = label.trim() || t('shell.windowControls.displayFallback', { index })
                    return (
                      <button
                        key={id}
                        type="button"
                        role="menuitem"
                        className={menuItem}
                        title={name}
                        onClick={() => run(() => controls.moveToDisplay(id))}
                      >
                        <span className="truncate">{name}</span>
                        <Monitor aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
                      </button>
                    )
                  })}
                </div>
              </section>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
