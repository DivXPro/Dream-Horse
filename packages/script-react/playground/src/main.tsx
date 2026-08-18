import { createRoot } from 'react-dom/client'
import { registerScriptComponents } from '@dreamloom/script-react'
import { ScenarioApp } from './scenarios.js'
import { PlaygroundCharacterCard } from './character-card.js'
import './playground.css'

// Consumer-side UI registration: the core package stays interface-only.
registerScriptComponents({
  characterCard: PlaygroundCharacterCard,
  paper: { className: 'pg-paper' },
})

const params = new URLSearchParams(window.location.search)
const scenario = params.get('scenario') ?? 'blank'

createRoot(document.getElementById('root')!).render(<ScenarioApp scenario={scenario} />)
