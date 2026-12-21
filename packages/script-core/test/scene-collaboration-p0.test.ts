// P0 experiment only. These maps are intentionally minimal, not a scene file format.
import { LoroDoc } from 'loro-crdt'
import { expect, test } from 'vitest'

function concurrentEdits(left: (doc: LoroDoc) => void, right: (doc: LoroDoc) => void) {
  const a = new LoroDoc()
  const b = new LoroDoc()
  a.getMap('objects').set('sofa', 0)
  a.getMap('objects').set('lamp', 0)
  a.commit()
  b.import(a.export({ mode: 'snapshot' }))
  const base = a.version()
  left(a)
  right(b)
  a.commit()
  b.commit()
  const fromA = a.export({ mode: 'update', from: base })
  const fromB = b.export({ mode: 'update', from: base })
  a.import(fromB)
  b.import(fromA)
  b.import(fromA)
  expect(a.toJSON()).toEqual(b.toJSON())
  return a.toJSON()
}

test('P0 | disjoint offline moves survive merge and duplicate delivery', () => {
  const scene = concurrentEdits(
    a => a.getMap('objects').set('sofa', 1),
    b => b.getMap('objects').set('lamp', 2),
  )
  expect(scene.objects).toEqual({ sofa: 1, lamp: 2 })
})

test('P0 | concurrent scalar moves converge to a single value without a busy error', () => {
  const scene = concurrentEdits(
    a => a.getMap('objects').set('sofa', 1),
    b => b.getMap('objects').set('sofa', 2),
  )
  expect([1, 2]).toContain(scene.objects.sofa)
})

test('P0 | convergence alone allows a reference to a deleted object', () => {
  const scene = concurrentEdits(
    a => a.getMap('objects').delete('sofa'),
    b => b.getMap('targets').set('camera', 'sofa'),
  )
  expect(scene.targets.camera).toBe('sofa')
  expect(scene.objects).not.toHaveProperty('sofa')
})
