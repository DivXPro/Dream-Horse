import { setTimeout as delay } from 'node:timers/promises'
import { parseTodoListSnapshot, productionShotImageState, restoreDrama, TODO_LIST_TOOL } from '@dreamloom/script-core'
import type { ProductionShotId, ShotId } from '@dreamloom/script-core'
import { isStaticToolUIPart } from 'ai'
import type { UIMessage } from 'ai'
import { pick } from '../i18n/localized.js'
import type { AgentLocale } from '../i18n/locale.js'
import { apiValue } from './tools/api.js'
import type { AgentApi } from './tools/api.js'

const imageTargets = {
  'tool-generate_storyboard_image': 'shotId',
  'tool-generate_character_image': 'characterId',
  'tool-generate_set_image': 'setId',
  'tool-generate_prop_image': 'propId',
} as const

type ImageTool = keyof typeof imageTargets
type ImageJob = { jobId: string; tool: ImageTool; targetId: string; slot: string }
type ReviewResult = ImageJob & {
  status: 'backfilled' | 'failed' | 'status_unavailable' | 'backfill_unavailable' | 'wait_timed_out'
  assetId?: string
  error?: string
}

export const IMAGE_REVIEW_POLL_MS = 2_000
const IMAGE_REVIEW_TIMEOUT_MS = 10 * 60_000

export function createImageReviewTurn(api: AgentApi, dramaId: string, locale: AgentLocale) {
  const reviewed = new Set<string>()
  let deadline: number | undefined

  function pendingJobs(response: UIMessage | undefined): ImageJob[] {
    if (!response || (deadline !== undefined && Date.now() >= deadline)) return []
    const outputs = response.parts.filter((part) => isStaticToolUIPart(part) && part.state === 'output-available')
    const lastTodos = outputs.filter((part) => part.type === `tool-${TODO_LIST_TOOL}`).at(-1)
    if (!parseTodoListSnapshot(lastTodos?.output)?.some(({ status }) => status !== 'completed')) return []

    const latest = new Map<string, ImageJob>()
    for (const part of outputs) {
      if (!Object.hasOwn(imageTargets, part.type)) continue
      const tool = part.type as ImageTool
      const input = part.input as Record<string, unknown> | undefined
      const output = part.output as Record<string, unknown> | undefined
      const targetId = input?.[imageTargets[tool]]
      const jobId = output?.['jobId']
      if (typeof jobId !== 'string' || typeof targetId !== 'string') continue
      const slot = typeof input?.['slot'] === 'string' ? input['slot'] : 'scout'
      latest.set(JSON.stringify([tool, targetId, slot]), { jobId, tool, targetId, slot })
    }
    return [...latest.values()].filter(({ jobId }) => !reviewed.has(jobId))
  }

  async function currentAsset({ tool, targetId, slot }: ImageJob): Promise<string | null | undefined> {
    switch (tool) {
      case 'tool-generate_storyboard_image': {
        const session = await restoreDrama(api.scriptStore, dramaId)
        if (targetId.startsWith('pshot_')) {
          const productionShot = session.getProductionShot(targetId as ProductionShotId)
          return productionShot ? productionShotImageState(session, productionShot).assetId : null
        }
        const shot = session.getShot(targetId as ShotId)
        return shot ? shot.assetId : null
      }
      case 'tool-generate_character_image': {
        const character = apiValue(await api.listCharacters(), locale).find(({ id }) => id === targetId)
        if (!character) return null
        return slot === 'avatar' ? character.avatarAssetId
          : character.look?.assets.find(({ role }) => role === 'three_view')?.assetId
      }
      case 'tool-generate_set_image': {
        const set = apiValue(await api.listSets(), locale).find(({ id }) => id === targetId)
        if (!set) return null
        if (slot === 'top_view') return set.topViewAssetId
        return slot === 'multi_view' ? set.multiViewAssetId : set.imageAssetId
      }
      case 'tool-generate_prop_image': {
        const prop = apiValue(await api.listProps(), locale).find(({ id }) => id === targetId)
        return prop ? prop.imageAssetId : null
      }
    }
  }

  async function wait(jobs: ImageJob[], signal: AbortSignal): Promise<string | undefined> {
    deadline ??= Date.now() + IMAGE_REVIEW_TIMEOUT_MS
    const timeout = AbortSignal.timeout(Math.max(0, deadline - Date.now()))
    const waitSignal = AbortSignal.any([signal, timeout])
    const pending = new Map(jobs.map((job) => [job.jobId, job]))
    const results: ReviewResult[] = []

    while (pending.size && !waitSignal.aborted) {
      await Promise.all([...pending.values()].map(async (job) => {
        try {
          const response = await api.getImageJob(job.jobId, waitSignal)
          if (!response.ok) {
            if (response.status >= 500 || response.status === 429) return
            results.push({ ...job, status: 'status_unavailable', error: response.code ?? String(response.status) })
          } else if (response.value.status === 'failed') {
            const error = response.value.error?.message ?? response.value.error?.code
            results.push({ ...job, status: 'failed', ...(error ? { error } : {}) })
          } else if (response.value.status === 'succeeded') {
            const assetId = response.value.assetIds?.[0]
            const applied = assetId ? await currentAsset(job) : undefined
            if (assetId && applied === assetId) results.push({ ...job, status: 'backfilled', assetId })
            else if (applied === null || !assetId) results.push({ ...job, status: 'backfill_unavailable' })
            else return
          } else {
            return
          }
          pending.delete(job.jobId)
        } catch {}
      }))
      if (pending.size) await delay(IMAGE_REVIEW_POLL_MS, undefined, { signal: waitSignal }).catch(() => undefined)
    }
    if (signal.aborted) return
    for (const job of pending.values()) results.push({ ...job, status: 'wait_timed_out' })
    for (const { jobId } of jobs) reviewed.add(jobId)

    const instruction = pick({
      'zh-CN': 'DreamHorse 自动续跑：后台生图等待已结束。继续当前任务和原 Todo 清单。对已回填的图片逐项验收，能看图时请读取新图，确认后再完成对应待办。只有确认生图失败时才考虑重新提交。暂时无法验收的项保留未完成状态并说明卡点，同时继续处理其余可执行待办。',
      en: 'Automatic continuation from DreamHorse: the image wait has ended. Continue the current task and its existing Todos. Verify each backfilled result and read the new image if possible before marking its Todo complete. Consider resubmitting only when generation has failed. Keep any blocked review open, explain the blocker, and continue the other actionable Todos.',
    }, locale)
    return `${instruction}\n${JSON.stringify(results)}`
  }

  return { pendingJobs, wait }
}
