import { createRoot } from 'react-dom/client'
import { ThemeProvider } from 'next-themes'
import { App } from './App.js'
import '@dreamloom/script-react/styles.css'
import './app.css'

createRoot(document.getElementById('root')!).render(
  // attribute="class" 驱动 app.css 的 `.dark` token 覆盖;默认跟随系统。
  <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
    <App />
  </ThemeProvider>,
)
