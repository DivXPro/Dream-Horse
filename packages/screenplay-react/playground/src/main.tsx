import { createRoot } from 'react-dom/client'
import { ScenarioApp } from './scenarios.js'
import './playground.css'

const params = new URLSearchParams(window.location.search)
const scenario = params.get('scenario') ?? 'blank'

createRoot(document.getElementById('root')!).render(<ScenarioApp scenario={scenario} />)
