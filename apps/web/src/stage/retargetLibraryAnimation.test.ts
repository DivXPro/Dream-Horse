import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { decodeGlb, readGltfAnimation } from '../../../../tools/skeleton-retarget/gltf/index'
import { convertLibraryAnimation } from './retargetLibraryAnimation'

describe('convertLibraryAnimation', () => {
  it('converts a real Mixamo clip for a Manny model', async () => {
    const [motion, target] = await Promise.all([
      readFile(resolve(process.cwd(), 'node_modules/@dreamerbird/camera-studio/assets/animations/Mixamo Start Walking.glb')),
      readFile(resolve(process.cwd(), 'public/mannequins/manny.glb')),
    ])
    const result = convertLibraryAnimation(motion, target, {
      sourceProfile: 'mixamo', targetProfile: 'ue5', sourceUnitScale: 0.01,
    })
    const document = decodeGlb(result.bytes)
    const animation = readGltfAnimation(document.json, [document.binary], result.animationIndex)
    expect(animation.tracks.length).toBeGreaterThan(40)
    expect(animation.duration).toBeGreaterThan(0)
    expect(result.duration).toBeCloseTo(animation.duration)
  })

  it('rejects invalid source units before conversion', () => {
    expect(() => convertLibraryAnimation(new Uint8Array(), new Uint8Array(), {
      sourceProfile: 'mixamo', targetProfile: 'ue5', sourceUnitScale: 0,
    })).toThrow('unit scale')
  })
})
