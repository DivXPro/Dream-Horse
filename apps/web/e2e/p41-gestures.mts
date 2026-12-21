import { checkAgentAssets } from './fixtures/p41-assets.js'
import { checkAgentSnapshots } from './fixtures/p41-snapshots.js'
import { checkRecipes } from './fixtures/p41-recipes.js'
import { runGestures } from './fixtures/stage-gestures.js'
import {
  checkFK, checkTimedFK, checkLocalIK, checkFullbodyIK, checkNonzeroTimedFK, checkFractionalTimedFK,
  checkMannyRig, checkQuinnRig, checkQuinnMixRig, checkTouchIK, checkImportedYBot, checkQuinnWrists, checkImportedRig, checkImportedQuaterniusRig, checkMultiTargetIK,
} from './fixtures/p41-rig.js'
import { checkTimedLocalIK, checkTimedFullbodyIK } from './fixtures/p41-timed-ik.js'
import { checkPath, checkPathTangent } from './fixtures/p41-path.js'
import {
  checkTimeline, checkTimelineSelection, checkTimelineTracks, checkLargeSelection, checkTimelineMultiObject, checkTransformClip, checkOutline,
} from './fixtures/p41-timeline.js'
import { checkCurveHandle } from './fixtures/p41-curve.js'
import { checkMotion, checkMotionCombinations, checkMotionRefinement, checkLayeredMotionBake, checkClipTiming, checkMannequinMaterial } from './fixtures/p41-motion.js'

const groups = new Map([
  ['pose', [checkFK, checkTimedFK, checkNonzeroTimedFK, checkFractionalTimedFK, checkLocalIK, checkFullbodyIK]],
  ['rigs', [checkMannyRig, checkQuinnRig, checkQuinnMixRig]],
  ['recipes', [checkRecipes]],
  ['layers', [checkLayeredMotionBake]],
  ['assets', [checkAgentAssets]],
  ['snapshots', [checkAgentSnapshots]],
  ['timing', [checkClipTiming, checkTransformClip]],
  ['material', [checkMannequinMaterial]],
  ['outline', [checkOutline]],
  ['touch', [checkTouchIK]],
  ['complex', [checkQuinnWrists, checkImportedYBot]],
  ['ik', [checkImportedRig, checkImportedQuaterniusRig, checkMultiTargetIK, checkTimedLocalIK, checkTimedFullbodyIK]],
  ['path', [checkPath, checkPathTangent]],
  ['timeline', [checkTimeline, checkTimelineSelection, checkTimelineTracks, checkTimelineMultiObject, checkLargeSelection, checkCurveHandle]],
  ['motion', [checkMotion, checkMotionCombinations, checkMotionRefinement]],
])

const requested = process.argv.slice(2)
const checks = (requested.length ? requested : [...groups.keys()]).flatMap(name => {
  const group = groups.get(name)
  if (!group) throw new Error('未知手势测试组 ' + name)
  return group
})
await runGestures(...checks)
