import type { PluginMountContext, WranglerInteractionPlugin } from '@dreamloom/wrangler-plugin-sdk'
import { position, style } from './presentation.js'
import { cardFaces, createCardBoxScene } from './scene.js'

type Config = {
  title: string
  drawMode: 'fixed' | 'random' | 'position'
  fixedIndex: number
  cards: readonly { name?: string; image?: string }[]
}

function parseConfig(input: unknown): Config {
  const fields = typeof input === 'object' && input !== null ? input as Record<string, unknown> : {}
  const { title, drawMode, fixedCard } = fields
  if (typeof title !== 'string' || !title.trim() || [...title].length > 24) {
    throw new TypeError('The card box requires a title of one to 24 characters.')
  }
  if (drawMode !== undefined && drawMode !== '固定牌' && drawMode !== '随机牌') {
    throw new TypeError('Choose an available card draw mode.')
  }
  const fixedIndex = fixedCard === undefined ? 0 : cardFaces.findIndex(({ name }) => name === fixedCard)
  if (fixedIndex === -1) throw new TypeError('Choose an available fixed card.')
  const cards = cardFaces.map(({ id }) => {
    const name = fields[`${id}Name`] ?? ''
    const image = fields[`${id}Image`] ?? ''
    if (typeof name !== 'string' || [...name].length > 12) {
      throw new TypeError('A card name must be at most 12 characters.')
    }
    if (typeof image !== 'string' || [...image].length > 500) {
      throw new TypeError('Each card image must be an image address of at most 500 characters.')
    }
    return { ...(name.trim() && { name: name.trim() }), ...(image.trim() && { image: image.trim() }) }
  })
  return {
    title: title.trim(),
    drawMode: drawMode === '固定牌' ? 'fixed' : drawMode === '随机牌' ? 'random' : 'position',
    fixedIndex,
    cards,
  }
}

type Option = { id: string; label: string }

const maximumCards = cardFaces.length

const plugin = {
  apiVersion: 1,
  supportedTemplates: ['choice-with-follow-up'],
  parseConfig,
  renderer: {
    mount({ container, config, dispatch, runtimes, choiceSlots }: PluginMountContext<Config>) {
      if (!runtimes.three) throw new Error('The card box needs Three.js.')
      const document = container.ownerDocument
      const window = document.defaultView!
      const root = document.createElement('div')
      root.dataset.cardBox = ''
      root.setAttribute('role', 'group')
      root.setAttribute('aria-label', config.title)
      const stylesheet = document.createElement('style')
      stylesheet.textContent = style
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
      const buttons = Array.from({ length: maximumCards }, (_, index) => {
        const button = document.createElement('button')
        button.type = 'button'
        button.dataset.cardBoxCard = ''
        button.setAttribute('aria-label', `第 ${index + 1} 张卡，拖出或点击抽取`)
        button.hidden = true
        return button
      })
      const model = createCardBoxScene(runtimes.three, canvas, config.cards.map(({ image }) => image), draw)
      root.append(stylesheet, canvas, ...buttons, hint, face)
      container.append(root)

      const lifecycle = new AbortController()
      const edgeId = choiceSlots?.open ?? 'open'
      let reducedMotion = false
      let open = false
      let requested = false
      let busy = false
      let options: readonly Option[] = []
      let drawIndex: number | undefined
      let suppressClick = false
      let grab: {
        index: number
        pointerId: number
        startX: number
        startY: number
        offset: ReturnType<typeof model.beginDrag> | undefined
      } | undefined

      function draw() {
        if (lifecycle.signal.aborted) return
        for (const [index, button] of buttons.entries()) {
          if (!button.hidden) position(button, model.cardRect(index))
        }
        if (drawIndex !== undefined && !face.hidden) {
          const rect = model.cardRect(drawIndex)
          position(face, rect)
          face.style.paddingBottom = `${rect.height * .065}px`
        }
        model.render()
      }

      function requestOpen() {
        if (requested) return
        requested = true
        window.setTimeout(() => {
          if (lifecycle.signal.aborted) return
          const result = dispatch({ type: 'choose', edgeId })
          if (!result.accepted) requested = false
        }, 0)
      }

      function animate(duration: number, update: (progress: number) => void, signal = lifecycle.signal) {
        if (signal.aborted) return Promise.resolve()
        return new Promise<void>((resolve) => {
          const startedAt = window.performance.now()
          let request = 0
          const finish = () => {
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

      function delay(duration: number) {
        const signal = lifecycle.signal
        return new Promise<void>((resolve) => {
          if (signal.aborted) return resolve()
          const timer = window.setTimeout(finish, duration)
          function finish() {
            window.clearTimeout(timer)
            signal.removeEventListener('abort', finish)
            resolve()
          }
          signal.addEventListener('abort', finish, { once: true })
        })
      }

      function updateButtons() {
        for (const [index, button] of buttons.entries()) {
          button.hidden = !open || !options[index] || drawIndex === index
          button.disabled = busy
        }
      }

      async function extract(index: number) {
        if (busy || !options[index]) return
        let faceIndex = index
        if (config.drawMode === 'random') faceIndex = Math.floor(Math.random() * options.length)
        if (config.drawMode === 'fixed') faceIndex = options[config.fixedIndex] ? config.fixedIndex : 0
        const option = options[faceIndex]!
        busy = true
        drawIndex = index
        model.select(undefined)
        updateButtons()
        hint.hidden = true
        await animate(1100, model.reveal(index, faceIndex))
        if (lifecycle.signal.aborted) return
        face.textContent = config.cards[faceIndex]?.name ?? option.label
        face.hidden = false
        draw()
        await delay(1700)
        if (lifecycle.signal.aborted) return
        if (dispatch({ type: 'respond', optionId: option.id }).accepted) return
        face.hidden = true
        drawIndex = undefined
        await animate(230, model.returnCard())
        busy = false
        hint.hidden = false
        updateButtons()
        draw()
      }

      function point(event: PointerEvent) {
        const rect = canvas.getBoundingClientRect()
        return { x: event.clientX - rect.left, y: event.clientY - rect.top }
      }

      function release(event: PointerEvent, canceled: boolean) {
        if (grab?.pointerId !== event.pointerId) return
        const { index, offset } = grab
        grab = undefined
        const button = buttons[index]!
        delete button.dataset.grabbed
        if (button.hasPointerCapture(event.pointerId)) button.releasePointerCapture(event.pointerId)
        model.select(undefined)
        const { x, y } = point(event)
        if (canceled || offset) suppressClick = true
        if (offset && !canceled && model.outsideBox(x, y)) void extract(index)
        else if (offset) {
          busy = true
          updateButtons()
          const restore = model.returnCard()
          void animate(220, restore).then(() => {
            busy = false
            updateButtons()
          })
        }
        draw()
      }

      for (const [index, button] of buttons.entries()) {
        button.onpointerdown = (event) => {
          if (busy || grab || !event.isPrimary || event.button !== 0) return
          suppressClick = false
          const { x, y } = point(event)
          grab = { index, pointerId: event.pointerId, startX: x, startY: y, offset: undefined }
          button.setPointerCapture(event.pointerId)
          button.dataset.grabbed = 'true'
          model.select(index)
          draw()
        }
        button.onpointermove = (event) => {
          if (grab?.pointerId !== event.pointerId) return
          const { x, y } = point(event)
          if (!grab.offset && Math.hypot(x - grab.startX, y - grab.startY) >= 8) {
            grab.offset = model.beginDrag(index, grab.startX, grab.startY)
          }
          if (grab.offset) {
            model.drag(x, y, grab.offset)
            draw()
          }
        }
        button.onpointerup = (event) => release(event, false)
        button.onpointercancel = (event) => release(event, true)
        button.onlostpointercapture = (event) => release(event, true)
        button.onclick = (event) => {
          if (!suppressClick || event.detail === 0) void extract(index)
          suppressClick = false
        }
      }

      return {
        supportsFollowUp: true,
        update(frame) {
          const { visibleVideoRect, width, height, pixelRatio } = frame.viewport
          const bounds = visibleVideoRect ?? { x: 0, y: 0, width, height }
          if (bounds.width < 1 || bounds.height < 1) return
          reducedMotion = frame.reducedMotion
          position(root, { left: bounds.x, top: bounds.y, width: bounds.width, height: bounds.height })
          model.resize(bounds.width, bounds.height, Math.min(1.8, pixelRatio))
          if (!open && frame.options.some((option) => option.edgeId === edgeId)) requestOpen()
          const nextOptions = frame.followUp?.options.filter(({ id }) => id !== 'leave').slice(0, maximumCards)
          if (nextOptions && !open) {
            open = true
            void animate(920, (progress) => model.setOpen(1 - (1 - progress) ** 3))
            hint.textContent = '拖出一张牌，或点击抽取'
          }
          options = nextOptions ?? []
          model.setCardCount(open && options.length ? options.length : maximumCards)
          updateButtons()
          draw()
        },
        async afterChoice(frame) {
          open = true
          hint.textContent = '拖出一张牌，或点击抽取'
          await animate(920, (progress) => model.setOpen(1 - (1 - progress) ** 3), frame.signal)
        },
        dispose() {
          lifecycle.abort()
          model.dispose()
          root.remove()
        },
      }
    },
  },
} satisfies WranglerInteractionPlugin<Config>

export default plugin
