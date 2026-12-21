const story = (() => {
  const draft = typeof module !== 'undefined' ? require('./ferry.js') : ferry
  const textTypes = ['action', 'characterCue', 'parenthetical', 'dialogue', 'transition', 'subtitle']
  const formatHeading = ({ intExt, place, timeOfDay }) => [intExt, place, timeOfDay].filter(Boolean).join(' · ')

  function blockedReason(option, current, flags) {
    if (option.once && current.used[option.id]) return '这次试玩已经选过。'
    if (option.requires && !current.flags[option.requires]) return `需要「${flags[option.requires]}」。`
    if (option.forbids && current.flags[option.forbids]) return `当前「${flags[option.forbids]}」，无法选择。`
  }

  function createStory(source) {
    const { scenes, flags, entrySceneId } = structuredClone(source)
    const program = new Map()
    function compile(blocks, sceneId, continuation = null) {
      let next = continuation
      for (const block of [...blocks].reverse()) {
        const instruction = { block, sceneId, next }
        if (block.type === 'choiceGroup') {
          const join = { id: block.joinId, type: 'join' }
          program.set(join.id, { block: join, sceneId, next })
          instruction.options = block.options.map((option) => ({
            ...option,
            label: option.label.trim() || '未命名选项',
            start: compile(option.blocks, sceneId, join.id),
          }))
        } else if (block.type === 'when') {
          instruction.branch = compile(block.blocks, sceneId, next)
        } else if (block.type === 'sequence') {
          instruction.variants = block.variants.map((variant) => compile([variant], sceneId, next))
        }
        program.set(block.id, instruction)
        next = block.id
      }
      return next
    }
    for (const scene of Object.values(scenes)) compile([scene.heading, ...scene.blocks], scene.id)

    function targetOf({ kind, id }) {
      return program.get(kind === 'scene' ? scenes[id]?.heading.id : id)
    }

    function exits(start) {
      const seen = new Set()
      const pending = [start]
      const jumps = []
      while (pending.length) {
        const id = pending.pop()
        if (!id || seen.has(id)) continue
        seen.add(id)
        const { block, next, branch, variants } = program.get(id)
        if (block.type === 'jump') jumps.push(block)
        else if (block.type !== 'choiceGroup' && block.type !== 'end') {
          pending.push(next, branch, ...(variants ?? []))
        }
      }
      return jumps
    }

    const edges = []
    const edgesByJump = new Map()
    function addEdge(from, jump, option, id) {
      const to = targetOf(jump.target)?.sceneId
      if (!to) return
      const edge = {
        id, from, to, jumpId: jump.id, choiceId: option?.id,
        label: option?.label ?? '跳转', automatic: option?.automatic ?? true,
      }
      const options = edgesByJump.get(jump.id) ?? new Map()
      options.set(option?.id, edge)
      edgesByJump.set(jump.id, options)
      edges.push(edge)
    }

    for (const { sceneId, options } of program.values()) {
      for (const option of options ?? []) {
        const jumps = exits(option.start)
        for (const jump of jumps) {
          addEdge(sceneId, jump, option, jumps.length === 1 ? option.id : `${option.id}/${jump.id}`)
        }
      }
    }
    for (const { sceneId, block } of program.values()) {
      if (block.type === 'jump' && !edgesByJump.has(block.id)) addEdge(sceneId, block, null, block.id)
    }

    function select(current, groupId, option) {
      for (const flag of option.set ?? []) current.flags[flag] = true
      current.used[option.id] = (current.used[option.id] ?? 0) + 1
      current.transcript.push({
        kind: 'choice', groupId, choiceId: option.id, sceneId: current.sceneId, label: option.label,
        automatic: !!option.automatic,
      })
      current.blockId = option.start
    }

    function advance(previous, option) {
      const current = {
        ...previous,
        flags: { ...previous.flags },
        used: { ...previous.used },
        visits: { ...previous.visits },
        sequences: { ...previous.sequences },
        trail: [...previous.trail],
        transcript: [...previous.transcript],
      }
      let choiceId = option?.id
      if (option) select(current, current.blockId, option)
      for (let steps = 0; current.blockId; steps += 1) {
        if (steps >= 1000) {
          current.error = '执行步数过多，请检查自动回环。'
          return current
        }
        const { block, sceneId, next, options, branch, variants } = program.get(current.blockId)
        if (block.type === 'choiceGroup') {
          const available = options.some((item) => !item.automatic && !blockedReason(item, current, flags))
          if (available) return current
          const fallback = options.find((item) => item.automatic && !blockedReason(item, current, flags))
          if (!fallback && options.length > 0) return current
          if (fallback) {
            select(current, block.id, fallback)
            choiceId = fallback.id
          } else {
            current.blockId = block.joinId
          }
          continue
        }
        current.blockId = next
        if (block.type === 'sceneHeading') {
          current.transcript.push({ kind: 'scene', blockId: block.id, sceneId, title: scenes[sceneId].title, heading: formatHeading(block) })
        } else if (textTypes.includes(block.type)) {
          current.transcript.push({ kind: 'text', blockId: block.id, sceneId, type: block.type, text: block.text })
        } else if (block.type === 'when' && block.requires.every((flag) => current.flags[flag])) {
          current.blockId = branch
        } else if (block.type === 'sequence' && variants.length) {
          const count = current.sequences[block.id] ?? 0
          current.blockId = variants[Math.min(count, variants.length - 1)]
          current.sequences[block.id] = count + 1
        } else if (block.type === 'jump') {
          const destination = targetOf(block.target)
          if (!destination) {
            current.error = '这个跳转的目标不存在。'
            return current
          }
          const byChoice = edgesByJump.get(block.id)
          const edge = byChoice?.get(choiceId) ?? byChoice?.get(undefined)
          current.trail.push({ sceneId: destination.sceneId, from: sceneId, edgeId: edge?.id, label: edge?.label })
          current.sceneId = destination.sceneId
          current.visits[destination.sceneId] = (current.visits[destination.sceneId] ?? 0) + 1
          current.blockId = destination.block.id
          choiceId = undefined
        } else if (block.type === 'end') {
          current.ending = block.label
          current.transcript.push({ kind: 'ending', blockId: block.id, sceneId, label: block.label })
          current.blockId = null
        }
      }
      return current
    }

    function start() {
      const current = advance({
        blockId: scenes[entrySceneId].heading.id,
        sceneId: entrySceneId,
        flags: Object.fromEntries(Object.keys(flags).map((key) => [key, false])),
        used: {},
        visits: { [entrySceneId]: 1 },
        sequences: {},
        trail: [{ sceneId: entrySceneId }],
        transcript: [],
      })
      return { current, history: [] }
    }

    function choose(run, choiceId) {
      const { current, history } = run
      const option = program.get(current.blockId)?.options?.find(({ id, automatic }) => id === choiceId && !automatic)
      if (current.error || !option || blockedReason(option, current, flags)) return run
      return { current: advance(current, option), history: [...history, current] }
    }

    function rewind(run) {
      const previous = run.history.at(-1)
      return previous ? { current: previous, history: run.history.slice(0, -1) } : run
    }

    function view({ current }) {
      const instruction = current.error ? undefined : program.get(current.blockId)
      return {
        groupId: instruction?.options ? instruction.block.id : undefined,
        choices: (instruction?.options ?? []).filter(({ automatic }) => !automatic)
          .map((option) => ({ id: option.id, label: option.label, blocked: blockedReason(option, current, flags) })),
        ending: current.ending,
        error: current.error,
        transcript: current.transcript,
      }
    }

    return { scenes, flags, start, choose, rewind, view, connections: () => edges }
  }

  return { ...createStory(draft), createStory, draft, formatHeading, textTypes }
})()

if (typeof module !== 'undefined') module.exports = story
