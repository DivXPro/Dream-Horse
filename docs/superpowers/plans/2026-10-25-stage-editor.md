# Stage 3D Editor Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a persistent workspace and global 3D scene editor using DreamLoom's UI and the user's local Theatre/camera-studio fork.

**Architecture:** Reuse `@dreamerbird/camera-studio` for the R3F scene, Theatre timeline, object APIs and asset engine. DreamLoom owns shadcn/Base UI panels, workspace/global catalogs, HTTP persistence and snapshot publishing. Theatre Project State is the only scene document; content-addressed blobs are shared by immutable references.

**Tech Stack:** React 19, TypeScript, Vite, Three.js, React Three Fiber, local `@dreamerbird/*` packages, Fastify, Drizzle, ObjectStorage, Zod, Vitest, Jest, Playwright.

## Global Constraints

- Use `/Users/huhui/Projects/theatre`; do not install official npm `@theatre/*` packages.
- Editor URL is exactly `#/stage/:sceneId`; catalogs are `#/stage` and `#/workspaces/:workspaceId/stage`; legacy `#/3d` redirects to `#/stage`.
- Model library, import confirmation, rename/delete, publish/import and material UI must use DreamLoom shadcn `base-nova` + Base UI, not camera-studio's styled-components business dialogs.
- Keep canvas gizmos, camera controls and Theatre's keyframe timeline from camera-studio.
- All new DB tables contain `workspaceId` and `userId`; use portable Drizzle only, no raw SQL or `.run()`; writes stay in routes.
- Binary storage uses existing `ObjectStorage` local/S3; all queries and writes are tenant checked.
- Global publishing is an immutable snapshot; importing creates independent workspace copies.
- Theatre Project State is the sole source for objects, transforms, materials, cameras and animation.
- Material overrides are per placed instance and support color, metalness, roughness, emissive, opacity and base-color/normal/roughness/metalness/emissive maps.
- Preserve unrelated dirty changes already present in both repositories; stage only files owned by each task.
- Test commands run from `/Users/huhui/Projects/DreamLoom` unless a task explicitly names `/Users/huhui/Projects/theatre` as its working directory.

---

## File Map

### Local Theatre fork

- `packages/core/src/types/public.ts`: public panel-visibility API.
- `packages/studio/src/{Studio.ts,TheatreStudio.ts,UI/UI.ts}`: ephemeral panel visibility implementation.
- `packages/studio/src/panels/{OutlinePanel/OutlinePanel.tsx,DetailPanel/DetailPanel.tsx}`: subscribe to visibility without CSS hacks.
- `packages/camera-studio/src/{config.ts,useCameraStudio.ts,bootstrap.ts,index.ts}`: host configuration, subscriptions and explicit state flush.
- `packages/camera-studio/src/agent/{api.ts,runtime.ts}`: public host subscription contract.
- `packages/camera-studio/src/primitives.ts`: primitive construction and stable metadata.
- `packages/camera-studio/src/materials/*`: per-instance material state, Three.js application and texture lifecycle.
- `packages/camera-studio/src/agent/commands/{primitives.ts,materials.ts}`: validated undoable host commands.
- `packages/camera-studio/src/assetLibrary/{importModelFiles.ts,gltfResourceSet.ts}`: multi-file GLTF normalization.
- `packages/camera-studio/src/PlacementManager.tsx` and `CameraScene.tsx`: primitive/material wiring only; no DreamLoom business UI.

### DreamLoom

- `packages/script-core/src/stage.ts`: shared DTOs, JSON reference collection and remapping.
- `apps/server/src/db/schema.ts` + generated migration: scenes, library entries, blobs and references.
- `apps/server/src/routes/stage.ts`: scene metadata/CRUD and revision checks.
- `apps/server/src/routes/stageLibrary.ts`: library, blobs and aliases.
- `apps/server/src/stage/publishing.ts`: dependency closure, publish and import transactions.
- `apps/web/src/stage/api.ts`: typed HTTP client.
- `apps/web/src/stage/httpLibrarySource.ts`: `WritableLibrarySource` adapter.
- `apps/web/src/stage/useStageAutosave.ts`: serialized revisioned saves and explicit flush.
- `apps/web/src/views/{StageGlobalView.tsx,WorkspaceStageView.tsx,StageEditorView.tsx}`: page-level ownership.
- `apps/web/src/stage/components/*`: shadcn scene tree, model library, primitive toolbar and inspector.
- `apps/web/src/{App.tsx,router.ts,boot.ts}` and `components/AppShell.tsx`: route/bootstrap integration.

---

### Task 1: Shared Stage Protocol and Reference Remapping

**Files:**
- Create: `packages/script-core/src/stage.ts`
- Create: `packages/script-core/test/stage.test.ts`
- Modify: `packages/script-core/src/index.ts`

**Interfaces:**
- Produces: `StageScope`, `StageSceneSummary`, `StageSceneDocument`, `StageLibraryEntry`, `StageBlobRef`, `STAGE_STATE_VERSION`, `collectStageLibraryReferences(value, candidateIds)`, `remapStageLibraryReferences(value, idMap)`.
- Consumers: server routes/publishing and web API use these exact types and helpers.

- [ ] **Step 1: Write failing protocol tests**

```ts
import { describe, expect, test } from 'vitest'
import {
  collectStageLibraryReferences,
  remapStageLibraryReferences,
} from '../src/stage.js'

describe('stage library references', () => {
  test('finds exact IDs in persisted objects and keyframe values', () => {
    const state = {
      sheets: { Scene: { staticOverrides: { animation: 'model_old' } } },
      tracks: [{ value: 'anim_old' }, { value: 'prefix_model_old' }],
      placements: '[{"libraryEntryId":"model_old"}]',
      pose: '{"kind":"lib","id":"anim_old"}',
    }
    expect([...collectStageLibraryReferences(state, ['model_old', 'anim_old'])].sort())
      .toEqual(['anim_old', 'model_old'])
  })

  test('remaps objects and JSON-encoded registry/pose strings without partial replacement', () => {
    const original = {
      nested: ['model_old', 'prefix_model_old', 4],
      placements: '[{"libraryEntryId":"model_old"}]',
    }
    const next = remapStageLibraryReferences(original, new Map([['model_old', 'model_new']]))
    expect(next).toEqual({
      nested: ['model_new', 'prefix_model_old', 4],
      placements: '[{"libraryEntryId":"model_new"}]',
    })
    expect(next).not.toBe(original)
    expect(original.nested[0]).toBe('model_old')
  })
})
```

- [ ] **Step 2: Run the test and confirm failure**

Run: `npx vitest run packages/script-core/test/stage.test.ts`
Expected: FAIL because `../src/stage.js` does not exist.

- [ ] **Step 3: Implement the shared contract and JSON helpers**

```ts
export const STAGE_STATE_VERSION = 1 as const
export type StageScope = 'workspace' | 'global'
export type StageSceneSummary = {
  id: string
  workspaceId: string
  name: string
  scope: StageScope
  sourceSceneId?: string
  revision: number
  createdAt: number
  updatedAt: number
}
export type StageSceneDocument = StageSceneSummary & {
  state: unknown | null
  stateVersion: typeof STAGE_STATE_VERSION
  libraryEntryIds: string[]
}
export type StageLibraryEntry = {
  id: string
  kind: 'model' | 'pose' | 'animation'
  name: string
  [key: string]: unknown
}
export type StageBlobRef = {
  blobId: string
  role: 'model' | 'animation' | 'thumbnail' | 'texture'
}

function parseJsonContainer(value: string): unknown | undefined {
  const trimmed = value.trim()
  const isArray = trimmed.startsWith('[') && trimmed.endsWith(']')
  const isObject = trimmed.startsWith('{') && trimmed.endsWith('}')
  if (!isArray && !isObject) return undefined
  try {
    return JSON.parse(value) as unknown
  } catch {
    return undefined
  }
}

export function collectStageLibraryReferences(
  value: unknown,
  candidateIds: readonly string[],
): Set<string> {
  const candidates = new Set(candidateIds)
  const found = new Set<string>()
  const visit = (node: unknown): void => {
    if (typeof node === 'string') {
      if (candidates.has(node)) found.add(node)
      const parsed = parseJsonContainer(node)
      if (parsed !== undefined) visit(parsed)
      return
    }
    if (Array.isArray(node)) {
      node.forEach(visit)
      return
    }
    if (node !== null && typeof node === 'object') {
      Object.values(node).forEach(visit)
    }
  }
  visit(value)
  return found
}

export function remapStageLibraryReferences<T>(
  value: T,
  idMap: ReadonlyMap<string, string>,
): T {
  if (typeof value === 'string') {
    const mapped = idMap.get(value)
    if (mapped !== undefined) return mapped as T
    const parsed = parseJsonContainer(value)
    return (parsed === undefined
      ? value
      : JSON.stringify(remapStageLibraryReferences(parsed, idMap))) as T
  }
  if (Array.isArray(value)) {
    return value.map((item) => remapStageLibraryReferences(item, idMap)) as T
  }
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, child]) => [
        key,
        remapStageLibraryReferences(child, idMap),
      ]),
    ) as T
  }
  return value
}
```

Add `export * from './stage.js'` to `packages/script-core/src/index.ts`.

- [ ] **Step 4: Run tests and typecheck**

Run: `npx vitest run packages/script-core/test/stage.test.ts && pnpm --filter @dreamloom/script-core lint`
Expected: two tests PASS; TypeScript exits 0.

- [ ] **Step 5: Commit**

```bash
git add packages/script-core/src/stage.ts packages/script-core/src/index.ts packages/script-core/test/stage.test.ts
git commit -m "feat(core): add stage persistence protocol"
```

### Task 2: Camera-Studio Host Subscription, Flush and Panel Visibility

**Files:**
- Modify: `/Users/huhui/Projects/theatre/packages/core/src/types/public.ts:1277`
- Modify: `/Users/huhui/Projects/theatre/packages/studio/src/Studio.ts:123`
- Modify: `/Users/huhui/Projects/theatre/packages/studio/src/TheatreStudio.ts:54`
- Modify: `/Users/huhui/Projects/theatre/packages/studio/src/UI/UI.ts`
- Modify: `/Users/huhui/Projects/theatre/packages/studio/src/panels/OutlinePanel/OutlinePanel.tsx`
- Modify: `/Users/huhui/Projects/theatre/packages/studio/src/panels/DetailPanel/DetailPanel.tsx`
- Modify: `/Users/huhui/Projects/theatre/packages/camera-studio/src/agent/runtime.ts`
- Modify: `/Users/huhui/Projects/theatre/packages/camera-studio/src/agent/api.ts`
- Modify: `/Users/huhui/Projects/theatre/packages/camera-studio/src/config.ts`
- Modify: `/Users/huhui/Projects/theatre/packages/camera-studio/src/useCameraStudio.ts`
- Modify: `/Users/huhui/Projects/theatre/packages/camera-studio/src/bootstrap.ts`
- Test: `/Users/huhui/Projects/theatre/packages/camera-studio/src/agent/api.test.tsx`
- Test: `/Users/huhui/Projects/theatre/packages/camera-studio/src/bootstrap.test.tsx`

**Interfaces:**
- Produces: `CameraStudioApi.subscribe(listener)`, `CameraStudioHandle.flushState()`, `IStudioUI.setPanelVisibility({outline, details})`, `CameraStudioConfig.ui.panels`.
- Consumers: DreamLoom's external store hook, autosave and editor layout.

- [ ] **Step 1: Add failing subscription, flush and visibility tests**

```tsx
test('subscribe receives historic and selection changes and stops after unsubscribe', async () => {
  const listener = jest.fn()
  const unsubscribe = api.subscribe(listener)
  await api.objects.update({ objectId: 'model:cube', props: { position: { x: 1, y: 0, z: 0 } } })
  await api.selection.selectObject({ objectId: 'model:cube' })
  expect(listener).toHaveBeenCalled()
  listener.mockClear()
  unsubscribe()
  await api.selection.clear()
  expect(listener).not.toHaveBeenCalled()
})

test('flushState emits the pending throttled state exactly once', async () => {
  const onStateChange = jest.fn()
  const handle = renderCameraStudio({ state: { onStateChange, throttleMs: 60_000 } })
  await handle.flushState()
  expect(onStateChange).toHaveBeenCalledTimes(1)
  await handle.flushState()
  expect(onStateChange).toHaveBeenCalledTimes(1)
})
```

Add a Studio UI test asserting `setPanelVisibility({outline: false, details: true})` hides only OutlinePanel and does not hide the timeline.

- [ ] **Step 2: Run focused tests and confirm failure**

Working directory: `/Users/huhui/Projects/theatre`
Run: `pnpm test -- --runInBand packages/camera-studio/src/agent/api.test.tsx packages/camera-studio/src/bootstrap.test.tsx`
Expected: FAIL because `subscribe`, `flushState` and `setPanelVisibility` are absent.

- [ ] **Step 3: Implement the host APIs**

Expose `subscribeHistoric` on `AgentRuntime`, then add this method to `CameraStudioApi` and its facade in `createCameraStudioApi`:

```ts
subscribe(listener: () => void): () => void {
  const captured = session
  if (!captured) return () => {}
  const studio = captured.runtime.getStudio()
  const offSelection = studio?.onSelectionChange(() => listener()) ?? (() => {})
  const offHistoric = captured.runtime.subscribeHistoric(listener)
  return () => {
    offSelection()
    offHistoric()
  }
}
```

Add to `CameraStudioHandle` and return the active boot context's flush:

```ts
flushState(): Promise<void> {
  return phase.ctx?.flushState() ?? Promise.resolve()
}
```

Change `BootCtx.flushState` to a public, idempotent `() => Promise<void>` that clears the timer, delivers the pending content once, and resolves after `onStateChange` returns. Add the panel contract:

```ts
type StudioPanelVisibility = { outline?: boolean; details?: boolean }
setPanelVisibility(visibility: StudioPanelVisibility): void
```

Store `hiddenPanels` in `Studio.ephemeralAtom`, forward it through `TheatreStudio` and `UI`, and let OutlinePanel/DetailPanel return `null` when their own flag is hidden. Extend `CameraStudioConfig.ui` with `panels?: StudioPanelVisibility`; bootstrap applies it without changing timeline visibility.

- [ ] **Step 4: Run focused tests and typecheck**

Working directory: `/Users/huhui/Projects/theatre`
Run: `pnpm test -- --runInBand packages/camera-studio/src/agent/api.test.tsx packages/camera-studio/src/bootstrap.test.tsx && pnpm build:ts`
Expected: tests PASS and TypeScript exits 0.

- [ ] **Step 5: Commit**

```bash
git add packages/core/src/types/public.ts packages/studio/src packages/camera-studio/src
git commit -m "feat(camera-studio): expose host editor controls"
```

### Task 3: Primitive Scene Objects

**Files:**
- Create: `/Users/huhui/Projects/theatre/packages/camera-studio/src/primitives.ts`
- Create: `/Users/huhui/Projects/theatre/packages/camera-studio/src/primitives.test.ts`
- Create: `/Users/huhui/Projects/theatre/packages/camera-studio/src/agent/commands/primitives.ts`
- Create: `/Users/huhui/Projects/theatre/packages/camera-studio/src/agent/commands/primitives.test.ts`
- Modify: `/Users/huhui/Projects/theatre/packages/camera-studio/src/PlacementManager.tsx:117`
- Modify: `/Users/huhui/Projects/theatre/packages/camera-studio/src/CameraScene.tsx`
- Modify: `/Users/huhui/Projects/theatre/packages/camera-studio/src/agent/api.ts`
- Modify: `/Users/huhui/Projects/theatre/packages/camera-studio/src/agent/registry.ts`
- Modify: `/Users/huhui/Projects/theatre/packages/camera-studio/src/index.ts`

**Interfaces:**
- Produces: `PrimitiveKind = 'plane' | 'box' | 'sphere' | 'cylinder'` and `api.primitives.create({kind, position, expectedRevision?})`.
- Consumers: DreamLoom PrimitiveToolbar uses the same return shape as `models.create`.

- [ ] **Step 1: Write failing geometry and command tests**

```ts
import { BoxGeometry, CylinderGeometry, PlaneGeometry, SphereGeometry } from 'three'
import { createPrimitive } from '../primitives'

test('creates the four metric primitive kinds', () => {
  expect(createPrimitive('plane').geometry).toBeInstanceOf(PlaneGeometry)
  expect(createPrimitive('box').geometry).toBeInstanceOf(BoxGeometry)
  expect(createPrimitive('sphere').geometry).toBeInstanceOf(SphereGeometry)
  expect(createPrimitive('cylinder').geometry).toBeInstanceOf(CylinderGeometry)
})
```

Command test: `api.primitives.create({kind: 'box', position: {x: 0, y: 0, z: 0}})` must resolve `{objectId: 'model:<key>', revision: 2}`, persist a registry entry `{primitive: 'box'}`, and reject an unknown kind before any handler call.

- [ ] **Step 2: Run tests and confirm failure**

Working directory: `/Users/huhui/Projects/theatre`
Run: `pnpm test -- --runInBand packages/camera-studio/src/primitives.test.ts packages/camera-studio/src/agent/commands/primitives.test.ts`
Expected: FAIL because the modules/API do not exist.

- [ ] **Step 3: Implement primitives through the existing placement registry**

```ts
import {
  BoxGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
  SphereGeometry,
} from 'three'

export type PrimitiveKind = 'plane' | 'box' | 'sphere' | 'cylinder'
export const PRIMITIVE_KINDS = ['plane', 'box', 'sphere', 'cylinder'] as const

export function createPrimitive(kind: PrimitiveKind): Mesh {
  const geometry = {
    plane: () => new PlaneGeometry(2, 2),
    box: () => new BoxGeometry(1, 1, 1),
    sphere: () => new SphereGeometry(0.5, 32, 16),
    cylinder: () => new CylinderGeometry(0.5, 0.5, 1, 32),
  }[kind]()
  const mesh = new Mesh(geometry, new MeshStandardMaterial({ color: '#b8b8b8' }))
  mesh.name = `Primitive/${kind}`
  mesh.castShadow = true
  mesh.receiveShadow = true
  return mesh
}
```

Extend `PlacementEntry` with `primitive?: PrimitiveKind`; use a `Group` containing `createPrimitive` when no library/local source exists. Add `createPrimitive` to `AgentSceneRuntimeHandlers`, bind it in CameraScene, and implement `PrimitivesApi.create` with the same revision/mounted completion sequence as `models.create`. Export `PrimitivesApi` and `PrimitiveKind`.

- [ ] **Step 4: Run tests and existing placement regression tests**

Working directory: `/Users/huhui/Projects/theatre`
Run: `pnpm test -- --runInBand packages/camera-studio/src/primitives.test.ts packages/camera-studio/src/agent/commands/primitives.test.ts packages/camera-studio/src/agent/commands/models.test.ts`
Expected: all PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/camera-studio/src
git commit -m "feat(camera-studio): add metric scene primitives"
```

### Task 4: Per-Instance Animatable Materials

**Files:**
- Create: `/Users/huhui/Projects/theatre/packages/camera-studio/src/materials/types.ts`
- Create: `/Users/huhui/Projects/theatre/packages/camera-studio/src/materials/modelMaterials.ts`
- Create: `/Users/huhui/Projects/theatre/packages/camera-studio/src/materials/useModelMaterials.tsx`
- Create: `/Users/huhui/Projects/theatre/packages/camera-studio/src/materials/modelMaterials.test.ts`
- Create: `/Users/huhui/Projects/theatre/packages/camera-studio/src/agent/commands/materials.ts`
- Create: `/Users/huhui/Projects/theatre/packages/camera-studio/src/agent/commands/materials.test.ts`
- Modify: `/Users/huhui/Projects/theatre/packages/camera-studio/src/PlacementManager.tsx`
- Modify: `/Users/huhui/Projects/theatre/packages/camera-studio/src/agent/{api.ts,registry.ts,propAccess.ts}`
- Modify: `/Users/huhui/Projects/theatre/packages/camera-studio/src/index.ts`

**Interfaces:**
- Produces: `MaterialSlot`, `MaterialValues`, `api.materials.list({objectId})`, `api.materials.update({objectId, slotId, values: Partial<MaterialValues>, expectedRevision?})`.
- State path: `materialOverrides.<slotKey>.<property>`; texture values are blob IDs or empty strings.

- [ ] **Step 1: Write failing slot, isolation and command tests**

```ts
test('stable slot keys survive traversal and duplicate mesh names', () => {
  const root = new Group()
  const a = new Mesh(new BoxGeometry(), new MeshStandardMaterial())
  const b = new Mesh(new BoxGeometry(), new MeshStandardMaterial())
  a.name = 'Body'
  b.name = 'Body'
  root.add(a, b)
  const slots = collectMaterialSlots(root)
  expect(slots).toHaveLength(2)
  expect(slots[0]!.slotId).not.toBe(slots[1]!.slotId)
  expect(collectMaterialSlots(root)).toEqual(slots)
})
```

Also test that two `SkeletonUtils.clone` instances receive different material objects; roughness updates affect only the selected instance; `materials.update` writes a full compound leaf patch through one undoable transaction and rejects sequenced properties through the existing static-write guard.

- [ ] **Step 2: Run tests and confirm failure**

Working directory: `/Users/huhui/Projects/theatre`
Run: `pnpm test -- --runInBand packages/camera-studio/src/materials/modelMaterials.test.ts packages/camera-studio/src/agent/commands/materials.test.ts`
Expected: FAIL because material modules are absent.

- [ ] **Step 3: Implement material state and Three.js application**

```ts
export type MaterialValues = {
  color: string
  metalness: number
  roughness: number
  emissive: string
  opacity: number
  mapBlobId: string
  normalMapBlobId: string
  roughnessMapBlobId: string
  metalnessMapBlobId: string
  emissiveMapBlobId: string
}
export type MaterialSlot = {
  slotId: string
  slotKey: string
  meshName: string
  materialName: string
  values: MaterialValues
}
```

Use each mesh's traversal path plus material index for `slotId`, and a stable sanitized/hash form for `slotKey`. Clone every material after `SkeletonUtils.clone`; retain immutable originals for reset. Generate cached Theatre compound configs for each slot. Numeric ranges are metalness/roughness/opacity `0..1`; colors are `#RRGGBB`; empty texture IDs restore the original map.

`useModelMaterials` reads evaluated props with `useVal`, applies scalar values, loads texture blob URLs through `getLibrary()`, tracks cancellation, disposes replaced textures and calls R3F `invalidate`. Add `materialOverrides` to `domainOwnedProps`; only `materials.update` may write it. `materials.list` returns evaluated values and `materials.update` supports partial leaf patches while preserving sibling values.

- [ ] **Step 4: Run material and existing keyframe tests**

Working directory: `/Users/huhui/Projects/theatre`
Run: `pnpm test -- --runInBand packages/camera-studio/src/materials/modelMaterials.test.ts packages/camera-studio/src/agent/commands/materials.test.ts packages/camera-studio/src/agent/commands/keyframes.test.ts`
Expected: all PASS, including a roughness keyframe at `['materialOverrides', slotKey, 'roughness']`.

- [ ] **Step 5: Commit**

```bash
git add packages/camera-studio/src
git commit -m "feat(camera-studio): add animatable instance materials"
```

### Task 5: Multi-File GLB/GLTF Import

**Files:**
- Create: `/Users/huhui/Projects/theatre/packages/camera-studio/src/assetLibrary/gltfResourceSet.ts`
- Create: `/Users/huhui/Projects/theatre/packages/camera-studio/src/assetLibrary/gltfResourceSet.test.ts`
- Create: `/Users/huhui/Projects/theatre/packages/camera-studio/src/assetLibrary/importModelFiles.ts`
- Create: `/Users/huhui/Projects/theatre/packages/camera-studio/src/assetLibrary/importModelFiles.test.ts`
- Modify: `/Users/huhui/Projects/theatre/packages/camera-studio/src/assetLibrary/importPipeline.ts`
- Modify: `/Users/huhui/Projects/theatre/packages/camera-studio/src/assetLibrary/gltfLoader.ts`
- Modify: `/Users/huhui/Projects/theatre/packages/camera-studio/src/agent/commands/assets.ts`
- Modify: `/Users/huhui/Projects/theatre/packages/camera-studio/src/agent/api.ts`
- Modify: `/Users/huhui/Projects/theatre/packages/camera-studio/src/index.ts`

**Interfaces:**
- Produces: `importModelFiles(files, library?)` and `api.assets.importModels({files})`; existing `importModel({file})` delegates to the plural API.

- [ ] **Step 1: Write failing external-resource import tests**

Use a one-triangle `.gltf`, a 36-byte `.bin`, and the existing tiny PNG fixture. Assert that `importModelFiles([gltf, bin, png])` stores one self-contained GLB, resolves the buffer/image by relative URI, revokes all temporary object URLs, and leaves no new entry when a referenced `.bin` is missing.

- [ ] **Step 2: Run tests and confirm failure**

Working directory: `/Users/huhui/Projects/theatre`
Run: `pnpm test -- --runInBand packages/camera-studio/src/assetLibrary/gltfResourceSet.test.ts packages/camera-studio/src/assetLibrary/importModelFiles.test.ts`
Expected: FAIL because multi-file loading does not exist.

- [ ] **Step 3: Implement resource mapping and plural import**

```ts
export function createResourceUrlModifier(files: File[]) {
  const urls = new Map<string, string>()
  const byName = new Map(files.map((file) => [file.name, file]))
  const manager = new LoadingManager()
  manager.setURLModifier((url) => {
    if (/^(blob:|data:|https?:)/.test(url)) return url
    const name = decodeURIComponent(url.split('/').pop() ?? url)
    const file = byName.get(name)
    if (!file) throw new Error(`GLTF 外部资源缺失: ${name}`)
    let objectUrl = urls.get(name)
    if (!objectUrl) {
      objectUrl = URL.createObjectURL(file)
      urls.set(name, objectUrl)
    }
    return objectUrl
  })
  return {
    manager,
    dispose() {
      urls.forEach((url) => URL.revokeObjectURL(url))
      urls.clear()
    },
  }
}
```

Use `createGLTFLoader(manager)` for `.gltf`; route the loaded scene through existing `exportModelGLB` so the stored asset is normalized GLB. `importModelFiles` returns all newly created `ModelEntry[]`; job results and errors retain per-file partial-failure details. Preserve single-file GLB behavior.

- [ ] **Step 4: Run import and asset command tests**

Working directory: `/Users/huhui/Projects/theatre`
Run: `pnpm test -- --runInBand packages/camera-studio/src/assetLibrary packages/camera-studio/src/agent/commands/assets.test.ts`
Expected: all PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/camera-studio/src
git commit -m "feat(camera-studio): import gltf resource bundles"
```

### Task 6: Stage Schema and Revisioned Scene Routes

**Files:**
- Create: `apps/server/src/routes/stage.ts`
- Create: `apps/server/test/stage-routes.test.ts`
- Modify: `apps/server/src/db/schema.ts`
- Modify: `apps/server/src/server.ts`
- Generate: `apps/server/drizzle/0012_*.sql` and snapshot metadata

**Interfaces:**
- Produces: scene CRUD under `/api/workspaces/:workspaceId/scenes3d` and metadata resolution `GET /api/scenes3d/:sceneId`.
- Update body: `{name: string, state: unknown, expectedRevision: number}`; success returns the complete incremented `StageSceneDocument`.

- [ ] **Step 1: Write failing route tests**

```ts
test('creates, resolves and revision-checks a scene', async () => {
  const created = await app.inject({
    method: 'POST',
    url: '/api/workspaces/w1/scenes3d',
    payload: { name: '码头夜景' },
  })
  expect(created.statusCode).toBe(201)
  const scene = created.json().scene
  expect(scene).toMatchObject({ workspaceId: 'w1', revision: 1, state: null })

  const metadata = await app.inject({ method: 'GET', url: `/api/scenes3d/${scene.id}` })
  expect(metadata.json().scene.workspaceId).toBe('w1')

  const updated = await app.inject({
    method: 'PUT',
    url: `/api/workspaces/w1/scenes3d/${scene.id}`,
    payload: { name: '码头夜景', state: { sheets: {} }, expectedRevision: 1 },
  })
  expect(updated.json().scene.revision).toBe(2)

  const stale = await app.inject({
    method: 'PUT',
    url: `/api/workspaces/w1/scenes3d/${scene.id}`,
    payload: { name: '错误覆盖', state: {}, expectedRevision: 1 },
  })
  expect(stale.statusCode).toBe(409)
  expect(stale.json().error.code).toBe('REVISION_CONFLICT')
})
```

Add tests for 1–120 character trimmed names, unknown scene 404 and cross-workspace read/write 404.

- [ ] **Step 2: Run tests and confirm failure**

Run: `npx vitest run apps/server/test/stage-routes.test.ts`
Expected: FAIL because routes return 404.

- [ ] **Step 3: Add tables and implement routes**

Define `scene3d_scenes`, `scene3d_library_entries`, `scene3d_blobs`, and `scene3d_blob_refs` now so later tasks do not rewrite migration history. Include required tenant columns, JSON fields, scope checks, timestamps, and indexes on `(workspaceId, scope)` and reference owner/blob columns.

Use `createId('stage')`, `LOCAL_USER_ID`, and `.returning()` for portable revision-checked writes:

```ts
const candidateIds = [...new Set([...currentEntryIds, ...scene.libraryEntryIdsJson])]
const libraryEntryIds = [...collectStageLibraryReferences(state, candidateIds)]
const rows = await db
  .update(scene3dScenes)
  .set({
    name,
    stateJson: state,
    libraryEntryIdsJson: libraryEntryIds,
    revision: revision + 1,
    updatedAt: Date.now(),
  })
  .where(and(
    eq(scene3dScenes.id, sceneId),
    eq(scene3dScenes.workspaceId, workspaceId),
    eq(scene3dScenes.revision, expectedRevision),
    eq(scene3dScenes.scope, 'workspace'),
  ))
  .returning({ id: scene3dScenes.id })
if (!rows[0]) return conflict(reply, 'REVISION_CONFLICT', 'scene was modified elsewhere')
```

New scenes start with `libraryEntryIdsJson: []`. Persisting the previous dependency IDs in the next save's candidate set lets publishing still detect an entry that has become missing; IDs are dropped only after the State no longer references them.

Register `stageRoutes` after tenancy. Generate migration with `pnpm --filter @dreamloom/server db:generate`.

- [ ] **Step 4: Run route and tenancy tests**

Run: `npx vitest run apps/server/test/stage-routes.test.ts apps/server/test/workspace-routes.test.ts`
Expected: all PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/server/src apps/server/test/stage-routes.test.ts apps/server/drizzle
git commit -m "feat(server): persist revisioned stage scenes"
```

### Task 7: Library Entries, Content Blobs and Aliases

**Files:**
- Create: `apps/server/src/routes/stageLibrary.ts`
- Create: `apps/server/src/stage/blobs.ts`
- Create: `apps/server/test/stage-library-routes.test.ts`
- Modify: `apps/server/src/server.ts`
- Modify: `apps/server/src/routes/stage.ts`

**Interfaces:**
- Produces: `/api/workspaces/:workspaceId/stage-library/{entries,blobs,rig-aliases}`.
- `putEntry` body: `{entry: StageLibraryEntry, blobRefs: StageBlobRef[]}`; blob upload returns `{blobId: sha256}`.
- Scene PUT automatically derives texture references by matching visible blob IDs against exact strings in State.

- [ ] **Step 1: Write failing dedupe, isolation and alias tests**

Test that identical bytes uploaded twice return the same ID and one object; entry round-trip preserves `LibraryEntry`; global entries are readable but not writable; cross-workspace private blob GET returns 404; global-reference blob GET succeeds from another workspace; rig aliases round-trip; deleting the final reference reaps the blob while a second reference preserves it.

- [ ] **Step 2: Run tests and confirm failure**

Run: `npx vitest run apps/server/test/stage-library-routes.test.ts`
Expected: FAIL because stage-library routes are absent.

- [ ] **Step 3: Implement content-addressed storage and references**

```ts
const buffer = await file.toBuffer()
const blobId = createHash('sha256').update(buffer).digest('hex')
const storageKey = `stage/${blobId}`
await db.insert(scene3dBlobs).values({
  id: blobId,
  workspaceId,
  userId: LOCAL_USER_ID,
  mimeType: file.mimetype,
  byteSize: buffer.byteLength,
  storageKey,
  createdAt: Date.now(),
}).onConflictDoNothing()
await storage.put(storageKey, buffer, file.mimetype)
return { blobId }
```

Validate all reference owners and blob visibility before writes. Use transactions for entry+refs and scene+derived texture refs. `GET blob` checks for a workspace-owned or globally visible reference, then redirects to `presignedGetUrl` or proxies bytes. `DELETE blob` returns 409 while any reference remains. `DELETE entry` returns `ASSET_IN_USE` when any workspace scene's `libraryEntryIdsJson` contains that entry; this prevents normal API deletion from creating missing scene dependencies. Store aliases as the existing workspace preference `stage.rigAliases` through route code. Reap only blobs with zero remaining references; DB rows are removed before unreachable storage objects.

- [ ] **Step 4: Run library and existing asset tests**

Run: `npx vitest run apps/server/test/stage-library-routes.test.ts apps/server/test/stage-routes.test.ts apps/server/test/asset-routes.test.ts`
Expected: all PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/server/src apps/server/test/stage-library-routes.test.ts
git commit -m "feat(server): add stage asset library storage"
```

### Task 8: Immutable Global Publishing and Import

**Files:**
- Create: `apps/server/src/stage/publishing.ts`
- Create: `apps/server/test/stage-publishing.test.ts`
- Modify: `apps/server/src/routes/stage.ts`
- Modify: `apps/server/src/routes/stageLibrary.ts`

**Interfaces:**
- Produces: `POST /api/workspaces/:workspaceId/scenes3d/:sceneId/publish`, `POST /api/workspaces/:workspaceId/scenes3d/import`, `POST /api/workspaces/:workspaceId/stage-library/entries/:entryId/publish`, and `POST /api/workspaces/:workspaceId/stage-library/import`.
- Errors: `STAGE_DEPENDENCY_MISSING` (422), wrong scope/source (409), unknown source (404).

- [ ] **Step 1: Write failing snapshot and dependency tests**

Create a workspace scene whose nested State and JSON-encoded placement registry reference one model and one animation. Publish it and assert new global IDs, remapped State and `libraryEntryIds`, copied refs and unchanged source revision. Import into `w2` and assert another set of IDs and independent metadata. Mutating the original afterward must not change either snapshot. Seed a corrupt scene directly in the DB with `libraryEntryIdsJson: ['missing_entry']` and assert publish returns 422 without creating global rows; normal API deletion is already covered by Task 7's `ASSET_IN_USE` guard. Add equivalent single-model publish/import coverage.

- [ ] **Step 2: Run tests and confirm failure**

Run: `npx vitest run apps/server/test/stage-publishing.test.ts`
Expected: FAIL because publish/import endpoints are absent.

- [ ] **Step 3: Implement transactional clone operations**

```ts
const referenced = new Set(source.libraryEntryIdsJson)
const missing = [...referenced].filter((id) => !workspaceEntries.some((entry) => entry.id === id))
if (missing.length > 0) {
  return { ok: false as const, code: 'STAGE_DEPENDENCY_MISSING' as const, missing }
}
const idMap = new Map([...referenced].map((id) => [id, createId('stageasset')]))
const publishedState = remapStageLibraryReferences(source.stateJson, idMap)
const publishedDependencyIds = [...referenced].map((id) => idMap.get(id)!)
```

In one DB transaction, clone every required entry, clone blob reference rows with new owner IDs, insert the global scene with `sourceSceneId`, `scope: 'global'`, `revision: 1`, `libraryEntryIdsJson: publishedDependencyIds`, and remapped State. Import requires a global source and performs the inverse scope copy into the current workspace. Blob IDs and storage keys remain unchanged. Do not copy bytes.

- [ ] **Step 4: Run publishing and prior stage tests**

Run: `npx vitest run apps/server/test/stage-publishing.test.ts apps/server/test/stage-routes.test.ts apps/server/test/stage-library-routes.test.ts`
Expected: all PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/server/src apps/server/test/stage-publishing.test.ts
git commit -m "feat(server): publish immutable stage snapshots"
```

### Task 9: HTTP WritableLibrarySource and Typed Stage Client

**Files:**
- Create: `apps/web/src/stage/api.ts`
- Create: `apps/web/src/stage/httpLibrarySource.ts`
- Create: `apps/web/src/stage/httpLibrarySource.test.ts`
- Create: `apps/web/src/stage/api.test.ts`

**Interfaces:**
- Produces: `createHttpLibrarySource({baseUrl, workspaceId, fetchFn?})` and typed scene/publish/import client functions.
- Consumers: editor boot, catalogs, model library and material texture upload.

- [ ] **Step 1: Add the existing source contract as a failing test**

```ts
import { runLibrarySourceContractTests } from '@dreamerbird/camera-studio/contract-tests'
import { createHttpLibrarySource } from './httpLibrarySource.js'

runLibrarySourceContractTests(async () => ({
  source: createHttpLibrarySource({
    baseUrl: '',
    workspaceId: 'w1',
    fetchFn: createStageTestFetch(),
  }),
}))
```

`createStageTestFetch` must use the real Fastify `app.inject` from Tasks 6–8 rather than mocking route behavior. Add API tests for JSON error envelopes, metadata resolution and publish/import paths.

- [ ] **Step 2: Run tests and confirm failure**

Run: `npx vitest run --config apps/web/vitest.config.ts apps/web/src/stage/httpLibrarySource.test.ts apps/web/src/stage/api.test.ts`
Expected: FAIL because the adapter/client do not exist.

- [ ] **Step 3: Implement the adapter**

```ts
export function createHttpLibrarySource({
  baseUrl,
  workspaceId,
  fetchFn = fetch,
}: HttpLibrarySourceOptions): WritableLibrarySource {
  const root = `${baseUrl}/api/workspaces/${encodeURIComponent(workspaceId)}/stage-library`
  return {
    id: `dreamloom:${workspaceId}`,
    capabilities: { writable: true, permanentUrls: false },
    async listEntries(kind) {
      const query = kind ? `?kind=${kind}` : ''
      return stageFetch<{ entries: LibraryEntry[] }>(fetchFn, `${root}/entries${query}`)
        .then((body) => body.entries)
    },
    async getEntry(id) {
      const response = await fetchFn(`${root}/entries/${encodeURIComponent(id)}`)
      if (response.status === 404) return undefined
      return stageFetch<{ entry: LibraryEntry }>(fetchFn, response).then((body) => body.entry)
    },
    async putEntry(entry) {
      await stageFetch(fetchFn, `${root}/entries/${encodeURIComponent(entry.id)}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ entry, blobRefs: entryBlobRefs(entry) }),
      })
    },
    async deleteEntry(id) {
      await stageFetch(fetchFn, `${root}/entries/${encodeURIComponent(id)}`, { method: 'DELETE' })
    },
    async putBlob(data, opts) {
      const form = new FormData()
      form.set('file', data, 'stage-asset.bin')
      const response = await stageFetch<{ blobId: string }>(fetchFn, `${root}/blobs`, {
        method: 'POST',
        body: form,
        signal: opts?.signal,
      })
      opts?.onProgress?.(1)
      return response.blobId
    },
    async deleteBlob(blobId) {
      await stageFetch(fetchFn, `${root}/blobs/${encodeURIComponent(blobId)}`, { method: 'DELETE' })
    },
    async getBlobUrl(blobId) {
      return `${root}/blobs/${encodeURIComponent(blobId)}`
    },
    async getRigAliases() {
      return stageFetch<{ aliases: RigAlias[] }>(fetchFn, `${root}/rig-aliases`)
        .then((body) => body.aliases)
    },
    async putRigAlias(alias) {
      await stageFetch(fetchFn, `${root}/rig-aliases/${encodeURIComponent(alias.rig)}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(alias),
      })
    },
  }
}
```

Implement `entryBlobRefs` for `blobId` and `thumbnailId`; do not include unrelated fields. `stageFetch` parses `{error:{code,message}}`, throws `LibraryError` with network/auth/not-found/conflict mapping, and accepts an already-fetched Response as shown.

- [ ] **Step 4: Run contract and client tests**

Run: `npx vitest run --config apps/web/vitest.config.ts apps/web/src/stage/httpLibrarySource.test.ts apps/web/src/stage/api.test.ts`
Expected: all contract and API tests PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/stage
git commit -m "feat(web): connect stage library to server"
```

### Task 10: Stage Routes and Workspace/Global Catalogs

**Files:**
- Create: `apps/web/src/views/StageGlobalView.tsx`
- Create: `apps/web/src/views/WorkspaceStageView.tsx`
- Create: `apps/web/src/views/StageCatalogs.test.tsx`
- Modify: `apps/web/src/router.ts`
- Modify: `apps/web/src/router.test.ts`
- Modify: `apps/web/src/components/AppShell.tsx`
- Modify: `apps/web/src/views/PortalView.tsx`
- Modify: `apps/web/src/App.test.tsx`

**Interfaces:**
- Routes: `{name:'stageGlobal'}`, `{name:'stageWorkspace',workspaceId}`, `{name:'stageEditor',sceneId}`.
- Catalog functions come from Task 9; no catalog uses the editor or WebGL.

- [ ] **Step 1: Write failing route and catalog tests**

```ts
test('stage routes preserve exact public URLs', () => {
  location.hash = '#/stage/scene_123'
  const { result } = renderHook(() => useHashRoute())
  expect(result.current.route).toEqual({ name: 'stageEditor', sceneId: 'scene_123' })
  act(() => result.current.navigate({ name: 'stageWorkspace', workspaceId: 'w1' }))
  expect(location.hash).toBe('#/workspaces/w1/stage')
  act(() => result.current.navigate({ name: 'stageEditor', sceneId: 'scene_123' }))
  expect(location.hash).toBe('#/stage/scene_123')
})
```

Catalog tests cover create/open/rename/delete with AlertDialog, global scene import target selection, global model tabs, and `#/3d` redirect. Update the old “即将上线” assertion instead of preserving the placeholder.

- [ ] **Step 2: Run tests and confirm failure**

Run: `npx vitest run --config apps/web/vitest.config.ts apps/web/src/router.test.ts apps/web/src/views/StageCatalogs.test.tsx apps/web/src/App.test.tsx`
Expected: FAIL on missing routes/views.

- [ ] **Step 3: Implement catalogs and navigation**

`WorkspaceStageView` lists scene cards and provides New, Open, Rename, Delete and Publish actions. `StageGlobalView` uses Tabs for scenes/models, imports scenes into a chosen workspace, and publishes/imports models through the Task 9 client. All dialogs use existing `Dialog`, `AlertDialog`, `DropdownMenu`, `Button`, `Input`, `Select`, `Tabs` and `sonner`.

Add exact route parsing before the generic `#/stage/:sceneId` branch, preserve workspace IDs for `stageWorkspace`, and recognize `#/workspaces/:id/stage` in `workspaceIdFromHash`. AppShell renders these views instead of PortalView's `scenes3d` placeholder and adds the workspace “3D 场景” module.

- [ ] **Step 4: Run route/catalog tests and typecheck**

Run: `npx vitest run --config apps/web/vitest.config.ts apps/web/src/router.test.ts apps/web/src/views/StageCatalogs.test.tsx apps/web/src/App.test.tsx && pnpm --filter @dreamloom/web lint`
Expected: tests PASS and TypeScript exits 0.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src
git commit -m "feat(web): add stage scene catalogs"
```

### Task 11: Local Package Linking, Editor Bootstrap and Autosave

**Files:**
- Create: `apps/web/src/views/StageEditorView.tsx`
- Create: `apps/web/src/stage/useStageAutosave.ts`
- Create: `apps/web/src/stage/useStageAutosave.test.ts`
- Create: `apps/web/src/stage/StageEditorErrorBoundary.tsx`
- Modify: `apps/web/package.json`
- Modify: `apps/web/vite.config.ts`
- Modify: `apps/web/vitest.config.ts`
- Modify: `apps/web/src/App.tsx`
- Modify: `apps/web/src/components/AppShell.tsx`
- Modify: `pnpm-lock.yaml`

**Interfaces:**
- Consumes: `useCameraStudio`, `CameraScene`, `CameraStudioHandle.flushState`, Task 2 subscriptions and Task 9 API.
- Produces: a reloadable `#/stage/:sceneId` editor with save states `saved | dirty | saving | error | conflict`.

- [ ] **Step 1: Write failing autosave and bootstrap tests**

Fake timers and two deferred PUT responses. Assert calls are serialized, `expectedRevision` increments from each response, a rejected save retains dirty State and Retry succeeds, and a 409 becomes `conflict` without silently overwriting. Resolve the first request after a second edit and assert the newer State remains dirty and is sent by the next queued save. Test that `#/stage/scene_1` first resolves metadata to `w1`, then calls `bootApp('w1')`; unknown IDs render the not-found error instead of the global catalog.

- [ ] **Step 2: Run tests and confirm failure**

Run: `npx vitest run --config apps/web/vitest.config.ts apps/web/src/stage/useStageAutosave.test.ts apps/web/src/App.test.tsx`
Expected: FAIL because autosave/editor bootstrap are absent.

- [ ] **Step 3: Link the fork and implement boot/save lifecycle**

Add direct `three@^0.185.1`, `@react-three/fiber@^9.7.0`, `@react-three/drei@^10.7.8` and `link:../../../theatre/packages/{camera-studio,core,studio,r3f}` dependencies. Build fork outputs before starting Vite:

```bash
pnpm --dir /Users/huhui/Projects/theatre build:ts
pnpm --dir /Users/huhui/Projects/theatre --filter @dreamerbird/core --filter @dreamerbird/studio --filter @dreamerbird/r3f build
pnpm install
```

Configure Vite/Vitest `resolve.dedupe` for `react`, `react-dom`, `three`, `@react-three/fiber`, `@dreamerbird/core`, and allow `/Users/huhui/Projects/theatre` in `server.fs.allow`.

Implement autosave around one mutable latest-State ref, a monotonically increasing edit version, and one promise chain. Never clear newer edits when an older request resolves:

```ts
const saveNow = useCallback(async () => {
  const content = latestState.current
  if (content === undefined || conflict) return
  const savingVersion = editVersion.current
  setStatus('saving')
  try {
    const next = await updateStageScene(scene.id, {
      name: scene.name,
      state: content,
      expectedRevision: revisionRef.current,
    })
    revisionRef.current = next.revision
    setStatus(editVersion.current === savingVersion ? 'saved' : 'dirty')
  } catch (error) {
    setStatus(isRevisionConflict(error) ? 'conflict' : 'error')
    throw error
  }
}, [scene.id, conflict])
```

Queue calls rather than allowing overlap. `StageEditorView` waits for scene data before calling `useCameraStudio` with project `stage:<sceneId>`, `initialState`, HTTP storage and `ui.panels` from Task 2. On route unmount, run `void studio.flushState().then(autosave.flush)` before releasing resources; on `visibilitychange` to hidden, flush as well. Lazy-load the editor and wrap it in the error boundary.

- [ ] **Step 4: Run autosave/App tests and production build**

Run: `npx vitest run --config apps/web/vitest.config.ts apps/web/src/stage/useStageAutosave.test.ts apps/web/src/App.test.tsx && pnpm --filter @dreamloom/web build`
Expected: tests PASS and Vite builds the linked editor successfully.

- [ ] **Step 5: Commit**

```bash
git add apps/web/package.json apps/web/vite.config.ts apps/web/vitest.config.ts apps/web/src pnpm-lock.yaml
git commit -m "feat(web): boot persistent stage editor"
```

### Task 12: DreamLoom Scene Tree, Model Library and Inspector

**Files:**
- Create: `apps/web/src/stage/useCameraStudioSnapshot.ts`
- Create: `apps/web/src/stage/components/SceneTreePanel.tsx`
- Create: `apps/web/src/stage/components/PrimitiveToolbar.tsx`
- Create: `apps/web/src/stage/components/ModelLibraryDialog.tsx`
- Create: `apps/web/src/stage/components/MaterialPanel.tsx`
- Create: `apps/web/src/stage/components/StageInspector.tsx`
- Create: `apps/web/src/stage/components/StagePanels.test.tsx`
- Modify: `apps/web/src/views/StageEditorView.tsx`
- Modify: `apps/web/src/app.css`

**Interfaces:**
- Consumes: `api.objects`, `api.selection`, `api.assets`, `api.models`, `api.primitives`, `api.materials`, `api.keyframes`, and `api.subscribe`.
- Required selectors: `stage-editor`, `add-primitive-box`, `open-model-library`, `model-file-input`, `material-roughness`, `add-material-keyframe`, `stage-save-status`.

- [ ] **Step 1: Write failing panel interaction tests**

Mock the camera-studio API. Verify selecting a scene-tree row calls `selection.selectObject`; Box adds a primitive at origin; model multi-select import calls `assets.importModels`; choosing a model calls `models.create`; roughness edits call `materials.update` with only the changed leaf; texture upload calls `putBlob` before updating the correct map; Add Keyframe calls:

```ts
await api.keyframes.set({
  objectId: 'model:cube',
  propPath: ['materialOverrides', slot.slotKey, 'roughness'],
  at: 1,
  value: 0.35,
  snap: true,
})
```

Assert the model library renders a `dialog`, not camera-studio's styled panel.

- [ ] **Step 2: Run tests and confirm failure**

Run: `npx vitest run --config apps/web/vitest.config.ts apps/web/src/stage/components/StagePanels.test.tsx`
Expected: FAIL because panel components are absent.

- [ ] **Step 3: Implement the project-styled editor panels**

`useCameraStudioSnapshot` waits for `api.ready` before subscribing, uses `useSyncExternalStore(api.subscribe, ...)`, and refreshes object/selection snapshots after each notification. Cache each snapshot between notifications so `getSnapshot` never returns a fresh object during an unchanged render. Render left SceneTreePanel, central CameraScene, right StageInspector and the native bottom timeline. Set `ui.panels: {outline: false, details: false}` and `hideLeftStrip: true`.

Use only DreamLoom components for business UI. ModelLibraryDialog includes workspace/global Tabs, multi-file `.glb,.gltf,.bin,image/*` selection, import progress/errors, place, rename, delete, publish and import actions. PrimitiveToolbar calls `api.primitives.create`. MaterialPanel lists slots and edits all Task 4 properties; each row has a keyframe action using `api.keyframes.set`. Keep async operations disabled while pending and surface errors with `toast.error`.

- [ ] **Step 4: Run panel/editor tests and typecheck**

Run: `npx vitest run --config apps/web/vitest.config.ts apps/web/src/stage/components/StagePanels.test.tsx apps/web/src/stage/useStageAutosave.test.ts && pnpm --filter @dreamloom/web lint`
Expected: all PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src
git commit -m "feat(web): add stage library and material panels"
```

### Task 13: Real Browser Workflow and Full Verification

**Files:**
- Create: `apps/web/e2e/stage-editor.spec.ts`
- Create: `apps/web/e2e/fixtures/stage-fixtures.ts`
- Modify: `README.md`
- Modify: `/Users/huhui/Projects/DreamLoom/AGENTS.md` only if the documented Theatre build/link workflow changes project commands

**Interfaces:**
- Exercises all previous public routes, selectors and APIs with real server storage and real local fork packages.

- [ ] **Step 1: Add deterministic GLB and GLTF fixtures plus the workflow test**

Generate a one-triangle GLB in the test process (JSON chunk + BIN chunk + 12-byte `glTF` header) and write equivalent `.gltf`/`.bin`/PNG files into Playwright's temporary output directory. The workflow must:

1. Create a scene from `#/workspaces/workspace_dreamloom/stage`.
2. Open its exact `#/stage/:sceneId` URL and add a Box.
3. Import both generated GLB and multi-file GLTF through `model-file-input`.
4. Set roughness to `0.35` and add a material keyframe at time 1.
5. Play/pause the native Theatre sequence.
6. Wait for `stage-save-status=Saved`, reload, and verify object/material/keyframe restoration.
7. Publish to `#/stage`, create/register a second workspace through existing API, import the global scene, and verify its new editor URL and restored contents.

- [ ] **Step 2: Run the workflow against the real app**

Run: `pnpm test:e2e:app --grep "Stage"`
Expected: the complete workflow PASSes in Chromium; inspect trace on any failure rather than replacing the real packages with mocks.

- [ ] **Step 3: Run all relevant regression suites**

From DreamLoom:

```bash
pnpm test
pnpm --filter @dreamloom/server test
pnpm --filter @dreamloom/web test
pnpm lint
pnpm build
pnpm test:e2e:app
```

From `/Users/huhui/Projects/theatre`:

```bash
pnpm test -- --runInBand packages/camera-studio/src
pnpm build:ts
```

Expected: every command exits 0. If an unrelated pre-existing failure appears, reproduce it on the base revision and report it separately; do not weaken tests or delete the failing case.

- [ ] **Step 4: Document the local-fork workflow**

Add to README: local Theatre path, fork build commands, `pnpm install`, `pnpm dev`, exact Stage URLs, and the requirement to rebuild fork `dist` after changing it. Do not document npm `@theatre/*` installation.

- [ ] **Step 5: Commit**

```bash
git add apps/web/e2e README.md AGENTS.md
git commit -m "test(web): verify stage editor workflow"
```

---

## Plan Self-Review Notes

- Coverage: primitives, GLB/GLTF, model library, materials/textures, keyframes, persistence, global publishing/import, exact routes, project UI and real browser verification each map to a task.
- Dependency order: 1 → 2–5 → 6–8 → 9 → 10 → 11 → 12 → 13. Tasks 2–5 are in the fork; Tasks 6–8 may proceed independently once Task 1 lands.
- Type consistency: `StageSceneDocument.state` is `unknown | null`; `StageLibraryEntry` mirrors camera-studio's entry envelope; material keyframes use `materialOverrides.<slotKey>`; `api.assets.importModels({files})` is plural while the old singular API remains compatible.
- No global mutable shared scene: every publish/import operation creates new scene/entry IDs and independent metadata while sharing only immutable content blobs.
