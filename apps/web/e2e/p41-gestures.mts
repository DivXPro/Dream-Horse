import { runGestures } from './fixtures/stage-gestures.js'
import {
  checkFK, checkTimedFK, checkLocalIK, checkFullbodyIK, checkNonzeroTimedFK, checkFractionalTimedFK,
  checkMannyRig, checkQuinnRig, checkQuinnMixRig,
} from './fixtures/p41-rig.js'
import { checkPath, checkPathTangent } from './fixtures/p41-path.js'
import { checkTimeline, checkTimelineSelection, checkTimelineTracks, checkLargeSelection } from './fixtures/p41-timeline.js'
import { checkCurveHandle } from './fixtures/p41-curve.js'
import { checkMotion } from './fixtures/p41-motion.js'

const groups = new Map([
  ['pose', [checkFK, checkTimedFK, checkNonzeroTimedFK, checkFractionalTimedFK, checkLocalIK, checkFullbodyIK]],
  ['rigs', [checkMannyRig, checkQuinnRig, checkQuinnMixRig]],
  ['path', [checkPath, checkPathTangent]],
  ['timeline', [checkTimeline, checkTimelineSelection, checkTimelineTracks, checkLargeSelection, checkCurveHandle]],
  ['motion', [checkMotion]],
])

const requested = process.argv.slice(2)
const checks = (requested.length ? requested : [...groups.keys()]).flatMap(name => {
  const group = groups.get(name)
  if (!group) throw new Error('未知手势测试组 ' + name)
  return group
})
await runGestures(...checks)
