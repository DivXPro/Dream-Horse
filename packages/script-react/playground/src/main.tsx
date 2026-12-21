import { createRoot } from 'react-dom/client'
import { registerScriptComponents } from '@dreamloom/script-react'
import { ScenarioApp } from './scenarios.js'
import './playground.css'

// Consumer-side UI registration demo (paper style). The character hover card
// intentionally stays UNREGISTERED here so the package default shows.
registerScriptComponents({
  paper: { className: 'pg-paper' },
})

const params = new URLSearchParams(window.location.search)
const scenario = params.get('scenario') ?? 'blank'

createRoot(document.getElementById('root')!).render(<ScenarioApp scenario={scenario} />)
