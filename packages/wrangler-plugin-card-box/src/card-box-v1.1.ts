import type { FilmChallengeOutcome, InteractionChallengeView, PluginMountContext, WranglerInteractionPlugin } from '@dreamloom/wrangler-plugin-sdk'
import { position, style } from './presentation.js'
import { createCardBoxScene } from './scene.js'

type Config = { title: string }
type DrawOutcome = Extract<FilmChallengeOutcome, { kind: 'draw' }>
type Phase = 'waiting' | 'opening' | 'ready' | 'returning' | 'revealing' | 'closed'
type CardBoxScene = ReturnType<typeof createCardBoxScene>

function parseConfig(input: unknown): Config {
  const title = typeof input === 'object' && input !== null && 'title' in input ? input.title : undefined
  if (typeof title !== 'string' || !title.trim() || [...title].length > 24) {
    throw new TypeError('The card box requires a title of one to 24 characters.')
  }
  return { title: title.trim() }
}

const drawStyle = `
[data-card-box-draw] [hidden] { display: none; }
[data-card-box-draw] [data-card-box-skip] {
  bottom: 6%;
  left: 50%;
  transform: translateX(-50%);
  padding: .5em 1em;
  color: inherit;
  border: 1px solid rgb(248 225 170 / .65);
  background: rgb(31 13 11 / .85);
  font: inherit;
}
[data-card-box-draw] [data-card-box-face] { overflow-wrap: anywhere; }
`

const plugin = {
  apiVersion: 1,
  supportedTemplates: ['draw'],
  parseConfig,
  renderer: {
    mount({ container, config, dispatch, resolveMedia, runtimes }: PluginMountContext<Config>) {
      const three = runtimes.three
      if (!three) throw new Error('The card box needs Three.js.')
      const document = container.ownerDocument
      const window = document.defaultView!
      const lifecycle = new AbortController()
      const { signal } = lifecycle
      const root = document.createElement('div')
      root.dataset.cardBox = ''
      root.dataset.cardBoxDraw = ''
      root.setAttribute('role', 'group')
      root.setAttribute('aria-label', config.title)
      const stylesheet = document.createElement('style')
      stylesheet.textContent = style + drawStyle
      const canvas = document.createElement('canvas')
      canvas.setAttribute('aria-hidden', 'true')
      const hint = document.createElement('div')
      hint.dataset.cardBoxHint = ''
      hint.setAttribute('role', 'status')
      hint.textContent = '正在拨开滑盖…'
      const face = document.createElement('div')
      face.dataset.cardBoxFace = ''
      face.dataset.testid = 'card-box-face'
      face.setAttribute('role', 'status')
      face.hidden = true
      const skip = document.createElement('button')
      skip.type = 'button'
      skip.dataset.cardBoxSkip = ''
      skip.textContent = '跳过抽牌'
      skip.hidden = true
      root.append(stylesheet, canvas, hint, face, skip)
      container.append(root)

      let phase: Phase = 'waiting'
      let challenge: InteractionChallengeView | undefined
      let outcomes: NonNullable<InteractionChallengeView['outcomes']> = []
      let model: CardBoxScene | undefined
      let reducedMotion = false
      let openTimer: number | undefined
      let revealIndex: number | undefined
      let suppressClick = false
      let grab: {
        pointerId: number
        startX: number
        startY: number
        offset?: ReturnType<CardBoxScene['beginDrag']>
      } | undefined
      const buttons: HTMLButtonElement[] = []

      function ready() {
        return phase === 'ready' && challenge?.open && !challenge.complete
      }

      function updateButtons() {
        const enabled = Boolean(ready())
        for (const [index, button] of buttons.entries()) {
          button.hidden = phase === 'waiting' || phase === 'opening' || phase === 'closed' || index === revealIndex
          button.disabled = !enabled
        }
        skip.hidden = !enabled || challenge?.allowIncomplete !== true
      }

      function draw() {
        const scene = model
        if (!scene || signal.aborted) return
        if (buttons.some((button) => !button.hidden) && revealIndex === undefined) {
          const bounds = buttons.map((_, index) => scene.cardRect(index))
          const centers = bounds.map(({ left, width }) => left + width / 2)
          for (const [index, button] of buttons.entries()) {
            const rect = bounds[index]!
            const center = centers[index]!
            const previous = centers[index - 1]
            const next = centers[index + 1]
            const left = previous === undefined ? rect.left : Math.max(rect.left, (previous + center) / 2)
            const right = next === undefined ? rect.left + rect.width : Math.min(rect.left + rect.width, (next + center) / 2)
            position(button, { ...rect, left, width: right - left })
          }
        }
        if (revealIndex !== undefined && !face.hidden) {
          const rect = scene.cardRect(revealIndex)
          position(face, rect)
          face.style.paddingBottom = `${rect.height * .065}px`
        }
        scene.render()
      }

      function animate(duration: number, update: (progress: number) => void) {
        if (signal.aborted) return Promise.resolve()
        return new Promise<void>((resolve) => {
          const startedAt = window.performance.now()
          let request = 0
          function finish() {
            window.cancelAnimationFrame(request)
            signal.removeEventListener('abort', finish)
            resolve()
          }
          function step(now: number) {
            const progress = Math.min(1, (now - startedAt) / duration)
            update(progress)
            draw()
            if (progress < 1) request = window.requestAnimationFrame(step)
            else finish()
          }
          signal.addEventListener('abort', finish, { once: true })
          if (reducedMotion) step(startedAt + duration)
          else request = window.requestAnimationFrame(step)
        })
      }

      async function openLid(scene: CardBoxScene) {
        phase = 'opening'
        await animate(920, (progress) => scene.setOpen(1 - (1 - progress) ** 3))
        if (signal.aborted || phase !== 'opening') return
        phase = 'ready'
        hint.textContent = '拖出一张牌，或点击抽取'
        updateButtons()
        draw()
      }

      function close(challengeId: string) {
        if (signal.aborted || challenge?.id !== challengeId || !challenge.open) return
        if (dispatch({ type: 'close', challengeId }).accepted) {
          phase = 'closed'
          root.hidden = true
        }
      }

      async function reveal(index: number, outcome: DrawOutcome, scene: CardBoxScene) {
        const match = outcomes.findIndex(({ id }) => id === outcome.outcomeId)
        revealIndex = index
        phase = 'revealing'
        hint.hidden = true
        updateButtons()
        await animate(1100, scene.reveal(index, match === -1 ? index : match))
        if (signal.aborted || phase !== 'revealing') return
        face.textContent = outcome.label
        face.hidden = false
        draw()
        const timer = window.setTimeout(() => close(outcome.challengeId), 1700)
        signal.addEventListener('abort', () => window.clearTimeout(timer), { once: true })
      }

      async function returnCard(scene: CardBoxScene) {
        phase = 'returning'
        updateButtons()
        await animate(220, scene.returnCard())
        if (signal.aborted || phase !== 'returning') return
        phase = 'ready'
        updateButtons()
        draw()
      }

      function extract(index: number, scene: CardBoxScene) {
        if (!challenge || grab || !ready()) return
        phase = 'revealing'
        const result = dispatch({ type: 'draw', challengeId: challenge.id })
        if (!result.accepted || result.outcome?.kind !== 'draw') {
          void returnCard(scene)
          return
        }
        void reveal(index, result.outcome, scene)
      }

      function point(event: PointerEvent) {
        const rect = canvas.getBoundingClientRect()
        return { x: event.clientX - rect.left, y: event.clientY - rect.top }
      }

      function createCardButton(index: number, scene: CardBoxScene) {
        const button = document.createElement('button')
        button.type = 'button'
        button.dataset.cardBoxCard = ''
        button.setAttribute('aria-label', `第 ${index + 1} 张卡，拖出或点击抽取`)
        button.hidden = true

        function release(event: PointerEvent, canceled: boolean) {
          if (grab?.pointerId !== event.pointerId) return
          const dragged = grab.offset !== undefined
          grab = undefined
          delete button.dataset.grabbed
          if (button.hasPointerCapture(event.pointerId)) button.releasePointerCapture(event.pointerId)
          scene.select(undefined)
          const { x, y } = point(event)
          suppressClick = canceled || dragged
          if (dragged && !canceled && ready() && scene.outsideBox(x, y)) extract(index, scene)
          else if (dragged && ready()) void returnCard(scene)
          draw()
        }

        button.onpointerdown = (event) => {
          if (!ready() || grab || !event.isPrimary || event.button !== 0) return
          suppressClick = false
          const { x, y } = point(event)
          grab = { pointerId: event.pointerId, startX: x, startY: y }
          button.setPointerCapture(event.pointerId)
          button.dataset.grabbed = 'true'
          scene.select(index)
          draw()
        }
        button.onpointermove = (event) => {
          if (grab?.pointerId !== event.pointerId) return
          const { x, y } = point(event)
          if (!grab.offset && Math.hypot(x - grab.startX, y - grab.startY) >= 8) {
            grab.offset = scene.beginDrag(index, grab.startX, grab.startY)
          }
          if (grab.offset) {
            scene.drag(x, y, grab.offset)
            draw()
          }
        }
        button.onpointerup = (event) => release(event, false)
        button.onpointercancel = (event) => release(event, true)
        button.onlostpointercapture = (event) => release(event, true)
        button.onclick = (event) => {
          if (!suppressClick || event.detail === 0) extract(index, scene)
          suppressClick = false
        }
        return button
      }

      async function loadImage(scene: CardBoxScene, index: number, ref: string) {
        try {
          const url = await resolveMedia?.(ref, { signal })
          if (url && !signal.aborted) scene.setCardImage(index, url)
        } catch {}
      }

      skip.onclick = () => {
        if (!grab && ready() && challenge?.allowIncomplete) close(challenge.id)
      }

      return {
        update(frame) {
          challenge = frame.challenge?.kind === 'draw' ? frame.challenge : undefined
          if (!challenge?.outcomes?.length || phase === 'closed') return
          const { visibleVideoRect, width, height, pixelRatio } = frame.viewport
          const bounds = visibleVideoRect ?? { x: 0, y: 0, width, height }
          if (bounds.width < 1 || bounds.height < 1) return
          reducedMotion = frame.reducedMotion
          position(root, { left: bounds.x, top: bounds.y, width: bounds.width, height: bounds.height })
          if (!model) {
            outcomes = challenge.outcomes
            if (outcomes.length > 8) throw new Error('The card box supports up to eight draw outcomes.')
            const scene = createCardBoxScene(three, canvas, [], draw, outcomes.map(({ id }) => id))
            model = scene
            for (const [index, { imageRef }] of outcomes.entries()) {
              buttons.push(createCardButton(index, scene))
              if (imageRef) void loadImage(scene, index, imageRef)
            }
            canvas.after(...buttons)
          }
          model.resize(bounds.width, bounds.height, Math.min(1.8, pixelRatio))
          if (phase === 'waiting') {
            if (challenge.open) {
              if (challenge.outcome?.kind === 'draw') {
                model.setOpen(1)
                void reveal(0, challenge.outcome, model)
              } else void openLid(model)
            } else if (openTimer === undefined && !challenge.complete) {
              openTimer = window.setTimeout(() => {
                openTimer = undefined
                if (challenge && !challenge.open && phase === 'waiting' && !signal.aborted) {
                  dispatch({ type: 'open', challengeId: challenge.id })
                }
              }, 0)
            }
          }
          updateButtons()
          draw()
        },
        dispose() {
          lifecycle.abort()
          window.clearTimeout(openTimer)
          model?.dispose()
          root.remove()
        },
      }
    },
  },
} satisfies WranglerInteractionPlugin<Config>

export default plugin
