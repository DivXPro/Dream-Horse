import { runGestures } from './fixtures/stage-gestures.js'
import { checkFK, checkLocalIK, checkFullbodyIK } from './fixtures/p41-rig.js'
import { checkPath } from './fixtures/p41-path.js'
import { checkTimeline } from './fixtures/p41-timeline.js'

await runGestures(checkFK, checkLocalIK, checkFullbodyIK, checkPath, checkTimeline)
