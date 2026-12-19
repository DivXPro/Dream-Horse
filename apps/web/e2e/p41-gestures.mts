import { runGestures } from './fixtures/stage-gestures.js'
import { checkFK, checkTimedFK, checkLocalIK, checkFullbodyIK } from './fixtures/p41-rig.js'
import { checkPath } from './fixtures/p41-path.js'
import { checkTimeline, checkTimelineSelection, checkTimelineTracks } from './fixtures/p41-timeline.js'

await runGestures(
  checkFK, checkTimedFK, checkLocalIK, checkFullbodyIK,
  checkPath, checkTimeline, checkTimelineSelection, checkTimelineTracks,
)
