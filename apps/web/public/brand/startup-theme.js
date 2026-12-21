// Run before the splash is painted. Packaged Electron uses a new loopback port each launch.
(() => {
  const isTheme = (value) => ['light', 'dark', 'system'].includes(value)
  try {
    let theme
    if (location.protocol === 'file:') {
      theme = new URLSearchParams(location.search).get('theme')
    } else {
      theme = localStorage.getItem('theme')
      if (!isTheme(theme) && window.dreamloomCamera) {
        theme = document.cookie.match(/(?:^|;\s*)dreamhorse_theme=(light|dark|system)(?:;|$)/)?.[1]
        if (theme) localStorage.setItem('theme', theme)
      }
    }
    if (theme === 'light' || theme === 'dark') document.documentElement.classList.add(theme)
  } catch {
    // The stylesheet follows the OS when storage is unavailable.
  }
})()
