export type StageSceneExitResult =
  | { ok: true }
  | { ok: false; error: unknown }

let currentExit: Promise<StageSceneExitResult> = Promise.resolve({ ok: true })

export function beginStageSceneExit(
  flush: () => Promise<void>,
  reset: () => Promise<void>,
): Promise<StageSceneExitResult> {
  currentExit = (async () => {
    let result: StageSceneExitResult = { ok: true }
    try {
      await flush()
    } catch (error) {
      console.error('3D 场景切换前保存失败', error)
      result = { ok: false, error }
    } finally {
      await reset()
    }
    return result
  })()
  return currentExit
}

export function waitForStageSceneExit(): Promise<StageSceneExitResult> {
  return currentExit
}
