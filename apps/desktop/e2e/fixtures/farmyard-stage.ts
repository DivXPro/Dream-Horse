import { femaleModel, maleModel } from './catalog-characters.js'

type Vector = { x: number; y: number; z: number }
type Placement = { key: string; position: Vector } & (
  { libraryEntryId: string } | { primitive: 'box' | 'sphere' }
)

const vec = (x: number, y: number, z: number): Vector => ({ x, y, z })
const uniform = (scale: number) => vec(scale, scale, scale)
const placements: Placement[] = []
const overrides: Record<string, unknown> = {}

function model(key: string, libraryEntryId: string, position: Vector, scale = 1, yaw = 0, properties = {}) {
  placements.push({ key, libraryEntryId, position })
  overrides[key] = { scale: uniform(scale), rotation: vec(0, yaw, 0), ...properties }
}

function shape(key: string, primitive: 'box' | 'sphere', position: Vector, scale: Vector, color: string) {
  placements.push({ key, primitive, position })
  overrides[key] = { scale, materialOverrides: { [`Primitive_${primitive}_tbs0x9`]: { color } } }
}

shape('Yard ground', 'box', vec(0, -0.27, 0.25), vec(11.2, 0.26, 8.5), '#91a879')
shape('Yard foundation', 'box', vec(0, -0.48, 0.25), vec(11.25, 0.22, 8.55), '#8c7058')

// These material slots belong to the bundled versions of the house and plants.
model('Farmhouse', 'seed-model-aa4220d536dfa097', vec(-2.5, 0, -1.45), 0.34, -Math.PI / 2, {
  materialOverrides: {
    PF_MedieHouses_Wall_01_17nssdu: { color: '#e6caa0' },
    PF_MedieHouses_Wall_01_blueScreen_15cnuvh: { color: '#e6caa0' },
    PF_MedieHouses_Wall_02_1ojpdoj: { color: '#dcc1a0' },
    PF_MedieHouses_Wall_02_blueScreen_bvghwk: { color: '#dcc1a0' },
    PF_MedieHouses_Wall_03_ozjac: { color: '#e6caa0' },
    PF_MedieHouses_Wall_03_blueScreen_bl99sb: { color: '#e6caa0' },
    PF_MedieHouses_Roof_01_3si4s9: { color: '#a6644e' },
    PF_MedieHouses_Roof_01_blueScreen_112f4ri: { color: '#a6644e' },
    PF_MedieHouses_Roof_02_auou2a: { color: '#ac6c55' },
    PF_MedieHouses_Roof_02_blueScreen_bwyjd9: { color: '#ac6c55' },
    PF_MedieHouses_RoofFrame_01_rqlfcz: { color: '#896347' },
    PF_MedieHouses_RoofFrame_01_blueScreen_1hgv8dg: { color: '#896347' },
    PF_MedieHouses_Door_01_15izf5r: { color: '#54786f' },
    PF_MedieHouses_Door_01_blueScreen_ybpds8: { color: '#54786f' },
  },
})
model('Tall palm', 'seed-model-a2d5ae617bae63b6', vec(3.5, 0, -2.3), 0.27, 0.35, {
  materialOverrides: {
    N_C_Veg_PalmTree_01_mf8v3e: { color: '#947057' },
    N_C_Veg_PalmTree_01_blueScreen_on2tv2: { color: '#947057' },
    N_C_Veg_PalmTree_01_Leaves_hkw4l1: { color: '#67875e' },
    N_C_Veg_PalmTree_01_Leaves_blueScreen_1h55ysi: { color: '#67875e' },
  },
})
model('Small palm', 'seed-model-341e6e2c60aae70d', vec(4.6, 0, -0.55), 0.22, 2.7, {
  materialOverrides: {
    N_C_Veg_PalmTree_03_mf8v3e: { color: '#8a6d52' },
    N_C_Veg_PalmTree_03_blueScreen_on2tv2: { color: '#8a6d52' },
    N_C_Veg_PalmTree_03_Leaves_hkw4l1: { color: '#8ca96c' },
    N_C_Veg_PalmTree_03_Leaves_blueScreen_1h55ysi: { color: '#8ca96c' },
  },
})
model('Yard rocks', 'seed-model-5180c597f45ff6ac', vec(4.0, 0, -1.9), 0.35, 0.25)
model('Water barrel', 'seed-model-b918dfdeb22cef59', vec(-0.15, 0, 0.65))
model('Harvest crate', 'seed-model-4e8702cf949db211', vec(2.45, 0, 0.85), 1.05, 0.25)
model('Spare crate', 'seed-model-4e8702cf949db211', vec(3.2, 0, 0.85), 0.85, -0.22)

model('Standing farmhand', maleModel.id, vec(-1.05, 0, 1.77), 1, 0.25, {
  pose: JSON.stringify({ kind: 'lib', id: 'seed-pose-stand-relaxed' }),
})
model('Watering farmhand', femaleModel.id, vec(1.45, 0, 2.35), 1, 1.05, {
  animation: 'seed-animation-79d83a56a2fc90be',
})

shape('Raised garden soil', 'box', vec(3.42, 0, 2.9), vec(2.7, 0.22, 1.5), '#96735a')
for (const z of [2.12, 3.68]) {
  shape(`Garden long border ${z}`, 'box', vec(3.42, 0, z), vec(2.92, 0.28, 0.15), '#a8855b')
}
for (const x of [2.03, 4.81]) {
  shape(`Garden end border ${x}`, 'box', vec(x, 0, 2.9), vec(0.15, 0.28, 1.57), '#a8855b')
}
for (const [row, z] of [2.54, 3.21].entries()) {
  for (let column = 0; column < 5; column++) {
    shape(`Seedling ${row * 5 + column + 1}`, 'sphere', vec(2.4 + column * 0.5, 0.2, z),
      vec(0.3, 0.25, 0.28), row ? '#7d9c51' : '#5d844f')
  }
}
for (let index = 0; index < 5; index++) {
  shape(`Stepping stone ${index + 1}`, 'box', vec(-2.35 + index * 0.15, 0, 1.25 + index * 0.63),
    vec(0.66, 0.07, 0.33), '#bfb7a5')
}
for (let index = 0; index < 4; index++) {
  shape(`Fence post ${index + 1}`, 'box', vec(-5 + index * 0.72, 0, 3.9), vec(0.12, 0.78, 0.12), '#a98460')
}
for (const height of [0.2, 0.5]) {
  shape(`Fence rail ${height}`, 'box', vec(-3.92, height, 3.9), vec(2.25, 0.11, 0.1), '#ac8b66')
}

export const farmyardStage = {
  definitionVersion: '0.4.0',
  revisionHistory: [],
  sheetsById: {
    Scene: { staticOverrides: { byObject: { Placements: { list: JSON.stringify(placements) }, ...overrides } } },
  },
}

export const farmyardCatalogFiles = [
  'MangaKa Props - PF_MedieHouses_House_01.glb',
  'MangaKa Props - N_C_Veg_PalmTree_01.glb',
  'MangaKa Props - N_C_Veg_PalmTree_03.glb',
  maleModel.file,
  femaleModel.file,
  'Mixamo Farming - Watering.glb',
]
