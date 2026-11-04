import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { ThemeProvider } from 'next-themes'
import { registerScriptComponents } from '@dreamloom/script-react'
import { App } from './App.js'
import { ScriptFormatPanel } from './components/ScriptFormatPanel.js'
import { EntityMentionCard } from './components/EntityMentionCard.js'
import { renderFormatIcon } from './components/script-format-icons.js'
import '@dreamloom/script-react/styles.css'
import './app.css'

registerScriptComponents({
  formatPanel: ScriptFormatPanel,
  blockDrag: { typeIcon: renderFormatIcon },
  // @mention tag hover/click cards: the full interactive entity card shared
  // with the 人物/道具 overview pages.
  characterCard: (props) => createElement(EntityMentionCard, props),
  propCard: (props) => createElement(EntityMentionCard, { kind: 'prop', ...props }),
})

createRoot(document.getElementById('root')!).render(
  // attribute="class" 驱动 app.css 的 `.dark` token 覆盖;默认跟随系统。
  <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
    <App />
  </ThemeProvider>,
)
