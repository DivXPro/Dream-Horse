import { createElement, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { ThemeProvider, useTheme } from 'next-themes'
import { IconContext } from '@phosphor-icons/react'
import { registerScriptComponents } from '@dreamloom/script-react'
import { backgroundStageParameter } from '../../desktop/src/camera-protocol.js'
import { App } from './App.js'
import { ScriptFormatPanel } from './components/ScriptFormatPanel.js'
import { DesktopMenuBar } from './components/DesktopMenuBar.js'
import { DesktopWindowControls } from './components/DesktopWindowControls.js'
import { EntityMentionCard } from './components/EntityMentionCard.js'
import { renderFormatIcon } from './components/script-format-icons.js'
import { initI18n } from './i18n/index.js'
import { installLocaleFetchHook } from './i18n/fetch-locale.js'
import { registerHostScriptLabels } from './script-labels.js'
import { initializeAccentColor } from './settings/accent-color.js'
import '@dreamloom/script-react/styles.css'
import './app.css'

registerScriptComponents({
  formatPanel: ScriptFormatPanel,
  blockDrag: { typeIcon: renderFormatIcon },
  // @mention tag hover/click cards: the full interactive entity card shared
  // with the 角色/道具 overview pages.
  characterCard: (props) => createElement(EntityMentionCard, props),
  propCard: (props) => createElement(EntityMentionCard, { kind: 'prop', ...props }),
})

if (window.dreamloomWindowControls) {
  document.documentElement.dataset.windowControls = 'custom'
}

function DesktopLaunchTheme() {
  const { theme } = useTheme()
  useEffect(() => {
    if (theme !== 'light' && theme !== 'dark' && theme !== 'system') return
    if (window.dreamloomCamera) {
      document.cookie = `dreamhorse_theme=${theme}; Path=/; Max-Age=31536000; SameSite=Strict`
    }
    void window.dreamloomWindowChrome?.setTheme(theme).catch(() => {})
  }, [theme])
  return null
}

// i18n 必须先于首帧 render 完成初始化(语言探测 + <html lang> 同步);
// fetch 钩子同理要在任何 api 调用 / CRDT store / SSE transport 捕获裸 fetch 之前安装。
async function bootstrap() {
  initializeAccentColor()
  await initI18n()
  registerHostScriptLabels()
  installLocaleFetchHook()

  createRoot(document.getElementById('root')!).render(
    // attribute="class" 驱动 app.css 的 `.dark` token 覆盖;默认跟随系统。
    <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
      <DesktopLaunchTheme />
      {window.dreamloomWindowChrome && <DesktopMenuBar chrome={window.dreamloomWindowChrome} />}
      {/* 全站图标默认使用 Phosphor Light;需要强调时用 weight 单独覆盖。 */}
      <IconContext.Provider value={{ weight: 'light', size: '1em' }}>
        <App />
      </IconContext.Provider>
      {window.dreamloomWindowControls && <DesktopWindowControls controls={window.dreamloomWindowControls} />}
    </ThemeProvider>,
  )
}

const search = new URLSearchParams(location.search)
if (window.parent !== window && search.has('stage-renderer')) {
  void import('./stage/stageRendererFrame.js').then(({ installStageRenderer }) => installStageRenderer())
} else if (window.dreamloomCamera && window.parent === window && search.has(backgroundStageParameter)) {
  const ipc = window.dreamloomCamera
  void import('./stage/backgroundStageEditor.js').then(({ installBackgroundStageEditor }) =>
    installBackgroundStageEditor(ipc)).catch((error: unknown) => {
    console.error('[camera-studio] background editor failed:', error)
  })
} else {
  void bootstrap()
}
