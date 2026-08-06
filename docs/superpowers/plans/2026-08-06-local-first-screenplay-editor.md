# Local-First Screenplay Editor Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship a browser-based, local-first screenplay editor whose React UI uses Tiptap/Loro, persists offline in IndexedDB, immediately maintains structured scene/entity data, and includes a package-local playground for demonstrations and test scenarios.

**Architecture:** `@dreamloom/screenplay-core` owns the Loro workspace document, domain commands, projections, persistence, parser suggestions, sync boundary, and lease policy simulator. `@dreamloom/screenplay-react` owns Tiptap extensions, the Loro-ProseMirror bridge, React components/hooks, and its package-local Playground. `apps/web` only composes these packages into the first product page.

**Tech Stack:** pnpm workspaces, Turborepo, TypeScript, React, Vite, Tiptap 3, ProseMirror, `loro-crdt`, `loro-prosemirror`, Zod, Dexie, Vitest, fake-indexeddb, Playwright.

## Global Constraints

- The first release is Web only and must work after a browser reload without a network connection.
- Use one Loro `ProjectWorkspaceDoc` per project; do not shard by episode in this release.
- The document has stable IDs for episodes, scenes, blocks and cross-scene entities; display order and screenplay format never determine identity.
- Use `loro-crdt` 1.13.6 or newer and `loro-prosemirror` 0.4.3 or newer.
- Use Tiptap React, but do not expose Loro containers from React UI components.
- Support `hollywood` and `asian` presentation over one shared semantic document tree; switching formats must not mutate IDs or semantic content.
- Explicit editor commands create and associate scenes, characters, locations and props immediately in one Loro transaction.
- Free-text parser output is only a local suggestion until the user accepts it through an explicit command.
- First-release sync transport is local only. Implement the WebSocket transport contract and in-memory lease simulator, not a collaboration backend.
- When collaboration is added, writing a scene requires an exclusive `scene:{sceneId}` lease; the design must permit changing the policy to block-level leases later.
- Keep only two publishable packages: `@dreamloom/screenplay-core` and `@dreamloom/screenplay-react`.

---

## Planned file structure

```text
package.json                                  # workspace scripts and tooling pins
pnpm-workspace.yaml                           # apps/* and packages/* workspace globs
turbo.json                                    # build/test/lint task graph
tsconfig.base.json                            # strict TypeScript settings and workspace aliases
vitest.workspace.ts                           # core and React test projects
playwright.config.ts                          # runs package-local Playground tests

packages/screenplay-core/
  package.json                                # ESM exports: ., ./storage, ./sync
  src/index.ts                                # public, framework-free API
  src/schema.ts                               # IDs, Zod schemas and shared types
  src/workspace.ts                            # Loro document initialization and WorkspaceSession
  src/commands.ts                             # atomic domain commands
  src/projection.ts                           # derived scenes/entities/statistics selectors
  src/storage/indexeddb-store.ts              # Dexie snapshot/update persistence
  src/storage/compactor.ts                    # snapshot compaction policy
  src/parser/types.ts                         # parser inputs and suggestion types
  src/parser/parse-screenplay.ts              # pure text parser
  src/parser/parser.worker.ts                 # Worker message endpoint
  src/sync/transport.ts                       # sync transport interfaces and LocalOnlyTransport
  src/sync/lease.ts                           # lease scopes, simulator and recovery-draft policy
  test/*.test.ts                              # unit and property-like convergence tests

packages/screenplay-react/
  package.json                                # React package entry and peer dependencies
  src/index.ts                                # public React API
  src/extensions/screenplay-nodes.ts          # Tiptap semantic node definitions
  src/extensions/screenplay-commands.ts       # keyboard/input rules mapped to core commands
  src/editor/create-script-editor.ts          # Loro/Tiptap setup and disposal
  src/editor/format.ts                        # Hollywood and Asian presentation configuration
  src/components/ScriptEditor.tsx             # public editor component
  src/components/ScriptToolbar.tsx            # semantic node insertion and undo/redo UI
  src/components/ScriptOutline.tsx            # scene list and current-scene selection
  src/hooks/useScriptEditor.ts                # owns editor lifecycle
  src/hooks/useScriptProjection.ts            # selective projection subscription
  src/hooks/useWriteLease.ts                  # collaboration-safe editability state
  src/styles.css                              # format-specific editor styles
  src/test/*.test.tsx                         # React integration tests
  playground/index.html                       # Vite entry, excluded from package exports
  playground/src/main.tsx                     # scenario switcher and debug panel
  playground/src/scenarios.tsx                # all runnable fixtures
  playground/src/fixtures.ts                  # repeatable seeded workspace fixtures
  playground/src/debug-panel.tsx              # frontier, IDs, updates, projection and lease display
  playground/e2e/*.spec.ts                    # Playwright scenarios

apps/web/
  package.json                                # product app scripts
  index.html                                  # Vite page shell
  src/main.tsx                                # React bootstrap
  src/App.tsx                                 # project and episode shell
  src/app.css                                 # product-level layout only
```

## Task 1: Bootstrap the repository and toolchain

**Files:**
- Create: `package.json`
- Create: `pnpm-workspace.yaml`
- Create: `turbo.json`
- Create: `tsconfig.base.json`
- Create: `vitest.workspace.ts`
- Create: `playwright.config.ts`
- Create: `.gitignore`
- Create: `README.md`
- Create: `packages/screenplay-core/package.json`
- Create: `packages/screenplay-react/package.json`
- Create: `apps/web/package.json`

**Interfaces:**
- Produces the workspace names `@dreamloom/screenplay-core`, `@dreamloom/screenplay-react`, and `@dreamloom/web`.
- Produces workspace commands: `pnpm build`, `pnpm test`, `pnpm lint`, `pnpm test:e2e`, `pnpm dev`, and `pnpm playground`.

- [ ] **Step 1: Write the bootstrap smoke test before installing product dependencies**

Create `packages/screenplay-core/test/toolchain.test.ts`:

```ts
import { describe, expect, it } from 'vitest'

describe('workspace toolchain', () => {
  it('runs a TypeScript test from the core package', () => {
    expect(true).toBe(true)
  })
})
```

- [ ] **Step 2: Run the test and verify it fails because the workspace is absent**

Run: `pnpm --filter @dreamloom/screenplay-core test`

Expected: command fails because `pnpm-workspace.yaml` and the package manifest do not exist.

- [ ] **Step 3: Create a strict pnpm/Turbo/Vitest workspace**

Use this root `package.json` contract:

```json
{
  "name": "dreamloom",
  "private": true,
  "packageManager": "pnpm@10.0.0",
  "scripts": {
    "build": "turbo run build",
    "dev": "pnpm --filter @dreamloom/web dev",
    "lint": "turbo run lint",
    "playground": "pnpm --filter @dreamloom/screenplay-react playground",
    "test": "turbo run test",
    "test:e2e": "playwright test"
  },
  "devDependencies": {
    "@playwright/test": "^1.55.0",
    "@types/node": "^22.0.0",
    "@types/react": "^19.0.0",
    "@types/react-dom": "^19.0.0",
    "@testing-library/jest-dom": "^6.0.0",
    "@testing-library/react": "^16.0.0",
    "@testing-library/user-event": "^14.0.0",
    "@vitejs/plugin-react": "^5.0.0",
    "fake-indexeddb": "^6.0.0",
    "jsdom": "^26.0.0",
    "tsup": "^8.0.0",
    "turbo": "^2.0.0",
    "typescript": "^5.8.0",
    "vite": "^7.0.0",
    "vitest": "^3.0.0"
  }
}
```

Configure `pnpm-workspace.yaml` with `apps/*` and `packages/*`; configure `turbo.json` to make `build` depend on upstream `build`, keep `test` uncached only when tests write browser artifacts, and keep `lint` independent. Set TypeScript `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, and `verbatimModuleSyntax` in `tsconfig.base.json`.

- [ ] **Step 4: Add package manifests and test scripts**

Set core exports to `dist/index.js`, React exports to `dist/index.js`, and add internal `playground` script to the React package:

```json
{
  "scripts": {
    "build": "tsup src/index.ts --format esm --dts",
    "test": "vitest run",
    "lint": "tsc --noEmit",
    "playground": "vite --config playground/vite.config.ts"
  }
}
```

Set `@dreamloom/screenplay-core` runtime dependencies to `dexie`, `loro-crdt`, and `zod`; set `@dreamloom/screenplay-react` runtime dependencies to `@dreamloom/screenplay-core` and `loro-prosemirror`, plus peer dependencies `react`, `react-dom`, `@tiptap/core`, `@tiptap/react`, and `@tiptap/pm`. Configure the Vitest React project with `environment: 'jsdom'` and `setupFiles: ['@testing-library/jest-dom/vitest']`. Do not include `playground/` in the package export map or published files.

- [ ] **Step 5: Install dependencies and verify the test passes**

Run: `pnpm install && pnpm --filter @dreamloom/screenplay-core test`

Expected: Vitest reports one passing smoke test.

- [ ] **Step 6: Initialize version control and commit the toolchain**

Run: `git init && git add package.json pnpm-workspace.yaml turbo.json tsconfig.base.json vitest.workspace.ts playwright.config.ts .gitignore README.md packages apps pnpm-lock.yaml && git commit -m "chore: bootstrap DreamLoom monorepo"`

Expected: one root commit containing the workspace scaffold and smoke test.

## Task 2: Define the stable screenplay schema and test fixtures

**Files:**
- Create: `packages/screenplay-core/src/schema.ts`
- Create: `packages/screenplay-core/src/fixtures.ts`
- Create: `packages/screenplay-core/src/index.ts`
- Create: `packages/screenplay-core/test/schema.test.ts`

**Interfaces:**
- Produces branded IDs: `WorkspaceId`, `EpisodeId`, `SceneId`, `BlockId`, `EntityId`, `CharacterId`, `LocationId`, and `PropId`.
- Produces `ScreenplayNode`, `SceneHeadingAttrs`, `WorkspaceSnapshot`, `ScreenplayFormat`, and `createId(prefix)`.
- Consumed by every later core and React task.

- [ ] **Step 1: Write failing schema tests**

```ts
import { describe, expect, it } from 'vitest'
import { WorkspaceSnapshotSchema, createId, seedFeatureFilm } from '../src/index.js'

describe('screenplay schema', () => {
  it('creates prefix-scoped stable IDs', () => {
    expect(createId('scene')).toMatch(/^scene_[a-z0-9]{12}$/)
  })

  it('accepts a seeded screenplay with referenced entities', () => {
    expect(WorkspaceSnapshotSchema.parse(seedFeatureFilm())).toMatchObject({
      episodes: expect.any(Object),
      entities: { characters: expect.any(Object), locations: expect.any(Object), props: expect.any(Object) },
    })
  })

  it('rejects a scene heading without a block ID and scene ID', () => {
    expect(() => WorkspaceSnapshotSchema.parse({ episodes: {} })).toThrow()
  })
})
```

- [ ] **Step 2: Run the tests and verify they fail**

Run: `pnpm --filter @dreamloom/screenplay-core test -- schema.test.ts`

Expected: module import failure because `src/index.ts` does not export the schema API.

- [ ] **Step 3: Implement schema types, Zod validation, and immutable fixtures**

Define block node `type` as the exact union `sceneHeading | action | characterCue | parenthetical | dialogue | transition | note`. Require `blockId` on every block and `sceneId` on every `sceneHeading`. Define scene heading attributes as:

```ts
export type SceneHeadingAttrs = {
  blockId: BlockId
  sceneId: SceneId
  intExt: 'INT' | 'EXT' | 'INT_EXT'
  locationId: LocationId | null
  timeOfDay: string
}
```

Export an immutable `seedFeatureFilm()` fixture with three scenes, two locations, one character, one prop, and stable fixed IDs. The fixture must be valid with both screenplay formats.

- [ ] **Step 4: Run schema tests and static typecheck**

Run: `pnpm --filter @dreamloom/screenplay-core test -- schema.test.ts && pnpm --filter @dreamloom/screenplay-core lint`

Expected: all schema tests pass; no TypeScript diagnostics.

- [ ] **Step 5: Commit the schema boundary**

Run: `git add packages/screenplay-core/src packages/screenplay-core/test/schema.test.ts && git commit -m "feat: define screenplay domain schema"`

## Task 3: Implement the Loro workspace session and atomic domain commands

**Files:**
- Create: `packages/screenplay-core/src/workspace.ts`
- Create: `packages/screenplay-core/src/commands.ts`
- Create: `packages/screenplay-core/test/commands.test.ts`
- Modify: `packages/screenplay-core/src/index.ts`

**Interfaces:**
- Consumes: schema types and fixture from Task 2.
- Produces `WorkspaceSession`, `createWorkspaceSession(input?)`, `exportWorkspaceSnapshot(session)`, `createScene`, `createLocationAndAssignToScene`, `createCharacterAndAssignCue`, `moveBlock`, `undo`, and `redo`.
- `WorkspaceSession` exposes commands, selectors, subscriptions, `exportUpdate()`, `importUpdate(update)`, and the specialized `getEditorBinding(episodeId)` bridge. Application React components never receive raw Loro containers or call that bridge directly.

- [ ] **Step 1: Write failing atomic-command tests**

```ts
import { describe, expect, it } from 'vitest'
import { createWorkspaceSession, createLocationAndAssignToScene, seedFeatureFilm } from '../src/index.js'

describe('workspace commands', () => {
  it('creates a location and scene reference in one observable change', () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    const events: number[] = []
    session.subscribe(() => events.push(1))

    const locationId = createLocationAndAssignToScene(session, {
      sceneId: 'scene_001',
      name: '旧货码头巷道',
    })

    expect(session.getLocation(locationId)?.name).toBe('旧货码头巷道')
    expect(session.getScene('scene_001')?.locationId).toBe(locationId)
    expect(events).toHaveLength(1)
  })

  it('keeps IDs unchanged when importing duplicate and out-of-order updates', () => {
    const source = createWorkspaceSession(seedFeatureFilm())
    createLocationAndAssignToScene(source, { sceneId: 'scene_001', name: '新地点' })
    const update = source.exportUpdate()
    const replica = createWorkspaceSession(seedFeatureFilm())
    replica.importUpdate(update)
    replica.importUpdate(update)
    expect(replica.exportSnapshot()).toEqual(source.exportSnapshot())
  })
})
```

- [ ] **Step 2: Run command tests and verify failure**

Run: `pnpm --filter @dreamloom/screenplay-core test -- commands.test.ts`

Expected: failure because `WorkspaceSession` and command functions are not implemented.

- [ ] **Step 3: Map the logical workspace to one Loro document**

Create a `LoroDoc` per workspace. Store scalar/entity data under a root map named `workspace`; store each episode script under its own map key `script:${episodeId}` so a ProseMirror editor can later bind with that map's `containerId`. Put command operations in `doc.transaction(() => { ... })` and call exactly one `doc.commit({ message })` per public command. Wrap `UndoManager` in `WorkspaceSession` with remote-sync origins excluded.

The command result shapes are:

```ts
export type CommandResult<T> = { ok: true; value: T } | { ok: false; code: 'NOT_FOUND' | 'INVALID_INPUT' }

export function createLocationAndAssignToScene(
  session: WorkspaceSession,
  input: { sceneId: SceneId; name: string },
): LocationId
```

All commands validate their input before starting the Loro transaction. A failed validation returns `CommandResult` without committing an update.

Define the editor-specific bridge as:

```ts
export type EditorBinding = {
  doc: LoroDoc
  containerId: ContainerID
}

getEditorBinding(episodeId: EpisodeId): EditorBinding
```

- [ ] **Step 4: Add undo/redo and update import/export tests**

Extend `commands.test.ts` with: create location then undo removes the location and clears `scene.locationId`; redo restores the same stable `locationId`; two replicas converge after importing updates in reverse order. Use the same fixed fixture IDs for assertions.

- [ ] **Step 5: Run core tests and build**

Run: `pnpm --filter @dreamloom/screenplay-core test && pnpm --filter @dreamloom/screenplay-core build`

Expected: all core tests pass and `dist/index.js` is generated.

- [ ] **Step 6: Commit Loro workspace commands**

Run: `git add packages/screenplay-core && git commit -m "feat: add Loro screenplay workspace commands"`

## Task 4: Add projections, selectors, and document-format invariants

**Files:**
- Create: `packages/screenplay-core/src/projection.ts`
- Create: `packages/screenplay-core/test/projection.test.ts`
- Modify: `packages/screenplay-core/src/workspace.ts`
- Modify: `packages/screenplay-core/src/index.ts`

**Interfaces:**
- Consumes: `WorkspaceSession` and semantic blocks from Task 3.
- Produces `getSceneProjection`, `getEpisodeProjection`, `getWorkspaceStats`, and `setPreferredFormat`.
- React uses these read-only selectors in Task 7.

- [ ] **Step 1: Write failing projection tests**

```ts
it('derives scene membership and counts from confirmed refs', () => {
  const session = createWorkspaceSession(seedFeatureFilm())
  const projection = session.getEpisodeProjection('episode_001')

  expect(projection.scenes).toHaveLength(3)
  expect(projection.stats).toEqual({ scenes: 3, characters: 1, locations: 2, props: 1, blocks: 10 })
})

it('changes display format without mutating semantic nodes or IDs', () => {
  const session = createWorkspaceSession(seedFeatureFilm())
  const before = session.exportSnapshot()
  session.setPreferredFormat('asian')
  expect(session.exportSnapshot().episodes).toEqual(before.episodes)
})
```

- [ ] **Step 2: Run projection tests and verify failure**

Run: `pnpm --filter @dreamloom/screenplay-core test -- projection.test.ts`

Expected: failure because projections and format preference are absent.

- [ ] **Step 3: Implement rebuildable projections**

Build projections by scanning confirmed node attributes (`sceneId`, `locationId`, `characterId`, `propId`) and maintain no independently authoritative mutable table. Store only `preferredFormat` in workspace settings. The exported semantic snapshot must omit this UI preference from its `episodes` data.

- [ ] **Step 4: Add move and stale-reference cases**

Test moving a dialogue block between two scenes updates `scene.blockIds` in both projections. Test deleting an entity reference returns a projection warning `{ code: 'MISSING_LOCATION', sceneId, locationId }` and leaves source text editable.

- [ ] **Step 5: Run core test suite and commit**

Run: `pnpm --filter @dreamloom/screenplay-core test && git add packages/screenplay-core && git commit -m "feat: derive screenplay projections and statistics"`

## Task 5: Persist and recover Loro state in IndexedDB

**Files:**
- Create: `packages/screenplay-core/src/storage/indexeddb-store.ts`
- Create: `packages/screenplay-core/src/storage/compactor.ts`
- Create: `packages/screenplay-core/test/indexeddb-store.test.ts`
- Modify: `packages/screenplay-core/src/index.ts`

**Interfaces:**
- Consumes: `WorkspaceSession.exportUpdate()`, `exportSnapshot()`, and `importUpdate()` from Task 3.
- Produces `WorkspaceStore`, `openWorkspaceStore()`, `restoreWorkspace()`, and `attachPersistence(session, store)`.
- `WorkspaceStore` writes `workspace_snapshot`, `workspace_updates`, `parser_suggestions`, and `local_preferences` stores.

- [ ] **Step 1: Write failing persistence tests with fake IndexedDB**

```ts
import 'fake-indexeddb/auto'

it('restores state after snapshot plus append-only updates', async () => {
  const store = await openWorkspaceStore('test-db')
  const original = createWorkspaceSession(seedFeatureFilm())
  await attachPersistence(original, store).flush()
  createLocationAndAssignToScene(original, { sceneId: 'scene_001', name: '恢复地点' })
  await attachPersistence(original, store).flush()

  const restored = await restoreWorkspace(store, 'workspace_fixture')
  expect(restored.getScene('scene_001')?.locationId).toBeDefined()
  expect(restored.getLocations().map((item) => item.name)).toContain('恢复地点')
})
```

- [ ] **Step 2: Run persistence tests and verify failure**

Run: `pnpm --filter @dreamloom/screenplay-core test -- indexeddb-store.test.ts`

Expected: failure because storage exports are missing.

- [ ] **Step 3: Implement append-first persistence and compaction**

Use Dexie with the exact schema `workspace_snapshot: '&workspaceId, createdAt'`, `workspace_updates: '[workspaceId+sequence], workspaceId, sequence, createdAt'`, `parser_suggestions: '[workspaceId+blockId], workspaceId, blockId'`, and `local_preferences: '[workspaceId+key], workspaceId, key'`. Subscribe to local Loro updates; write every update row before resolving `flush()`. Compact after either 100 queued updates or 2 MiB of accumulated update bytes. Write the new snapshot in one IndexedDB transaction, then remove only updates included in that snapshot.

- [ ] **Step 4: Add failure and recovery coverage**

Add tests for failed update writes using a store wrapper that rejects once; assert `persistence.getStatus()` becomes `{ state: 'error', code: 'WRITE_FAILED' }` and the in-memory session retains edited state. Add test that malformed newest update is skipped with `restoreWarnings` while the last valid snapshot opens.

- [ ] **Step 5: Run tests, typecheck, and commit**

Run: `pnpm --filter @dreamloom/screenplay-core test && pnpm --filter @dreamloom/screenplay-core lint && git add packages/screenplay-core && git commit -m "feat: persist screenplay workspaces offline"`

## Task 6: Implement parser suggestions as a non-authoritative Worker feature

**Files:**
- Create: `packages/screenplay-core/src/parser/types.ts`
- Create: `packages/screenplay-core/src/parser/parse-screenplay.ts`
- Create: `packages/screenplay-core/src/parser/parser.worker.ts`
- Create: `packages/screenplay-core/test/parse-screenplay.test.ts`
- Modify: `packages/screenplay-core/src/index.ts`

**Interfaces:**
- Produces `parseScreenplay(input): ParserSuggestion[]`, `ParserSuggestion`, `ParserClient`, `acceptSuggestion(session, suggestion)`, and `rejectSuggestion(workspaceId, suggestionId)`.
- A suggestion has `suggestionId`, `workspaceId`, `blockId`, `sourceVersion`, `kind`, `confidence`, and `payload`.

- [ ] **Step 1: Write failing parser tests**

```ts
it('suggests a character cue without mutating the workspace', () => {
  const suggestions = parseScreenplay({
    workspaceId: 'workspace_fixture',
    blockId: 'block_002',
    sourceVersion: 4,
    text: '林萧：（低声）\n我被跟踪了。',
  })

  expect(suggestions).toContainEqual(expect.objectContaining({
    kind: 'createCharacter',
    payload: { name: '林萧' },
  }))
})
```

- [ ] **Step 2: Run parser tests and verify failure**

Run: `pnpm --filter @dreamloom/screenplay-core test -- parse-screenplay.test.ts`

Expected: failure because the parser module does not exist.

- [ ] **Step 3: Implement deterministic, conservative parsing**

Recognize only three patterns: all-CJK/Latin uppercase cue line followed by dialogue creates `createCharacter`; `内景|外景|内外景 + location + time` creates `createSceneHeading`; a bracketed all-caps prop marker creates `createProp`. Set `confidence` to `0.9`, `0.85`, and `0.7` respectively. Do not emit suggestions for prose sentences or duplicate existing confirmed entities. Store unaccepted suggestions in `parser_suggestions` through the Task 5 store.

- [ ] **Step 4: Implement acceptance and expiration tests**

Test `acceptSuggestion` delegates to the correct atomic domain command and deletes the suggestion only after the command succeeds. Test a suggestion is hidden when its `sourceVersion` no longer equals the source block's current version.

- [ ] **Step 5: Run tests and commit parser suggestions**

Run: `pnpm --filter @dreamloom/screenplay-core test && git add packages/screenplay-core && git commit -m "feat: add screenplay parser suggestions"`

## Task 7: Define Tiptap screenplay nodes and bridge them to Loro

**Files:**
- Create: `packages/screenplay-react/src/extensions/screenplay-nodes.ts`
- Create: `packages/screenplay-react/src/extensions/screenplay-commands.ts`
- Create: `packages/screenplay-react/src/editor/create-script-editor.ts`
- Create: `packages/screenplay-react/src/editor/format.ts`
- Create: `packages/screenplay-react/src/test/editor.test.ts`
- Modify: `packages/screenplay-react/src/index.ts`

**Interfaces:**
- Consumes: `WorkspaceSession`, `EpisodeId`, `ScreenplayFormat`, and commands from `@dreamloom/screenplay-core`.
- Produces `createScriptEditor(options)`, `ScreenplayNodes`, `createScreenplayExtensions(options)`, `renderSceneHeading(attrs, format)`, and `destroyScriptEditor(editor)`.
- `createScriptEditor` returns a Tiptap `Editor`, but React components receive it only through `useScriptEditor` in Task 8.

- [ ] **Step 1: Write the Loro/Tiptap bridge test before UI components**

```ts
it('uses the episode-specific Loro container and preserves block IDs after format change', () => {
  const session = createWorkspaceSession(seedFeatureFilm())
  const editor = createScriptEditor({ session, episodeId: 'episode_001', format: 'hollywood' })
  const before = editor.getJSON()

  editor.commands.setScreenplayFormat('asian')

  expect(editor.getJSON()).toEqual(before)
  editor.destroy()
})
```

- [ ] **Step 2: Run the test and verify it fails**

Run: `pnpm --filter @dreamloom/screenplay-react test -- editor.test.ts`

Expected: failure because the React package exports no editor factory.

- [ ] **Step 3: Implement semantic extensions and the documented Loro binding**

Define Tiptap nodes for `sceneHeading`, `action`, `characterCue`, `parenthetical`, `dialogue`, `transition`, and `note`; each node includes a required `blockId` attribute. `sceneHeading` also includes `sceneId`, `intExt`, `locationId`, and `timeOfDay`.

For each episode, obtain the session's `EditorBinding` and bind it using the documented API:

```ts
const binding = session.getEditorBinding(episodeId)
const plugins = [
  LoroSyncPlugin({ doc: binding.doc, containerId: binding.containerId }),
  LoroUndoPlugin({ doc: binding.doc }),
]
```

Create the Tiptap editor with these ProseMirror plugins and explicit commands for insert action, create scene, create character cue, insert dialogue, and insert transition. Generated node IDs must use `createId('block')`; scene headings use both a `block_*` and `scene_*` ID.

- [ ] **Step 4: Add editor synchronization and undo tests**

Test a local text insertion appears in a second editor bound to the same episode container. Test editor undo removes only the local insertion. Test each custom node parses and serializes its stable ID attributes.

- [ ] **Step 5: Run React package tests and build**

Run: `pnpm --filter @dreamloom/screenplay-react test && pnpm --filter @dreamloom/screenplay-react build`

Expected: all editor tests pass; public ESM output is generated.

- [ ] **Step 6: Commit Tiptap/Loro integration**

Run: `git add packages/screenplay-react && git commit -m "feat: add Loro-backed screenplay editor core"`

## Task 8: Build the public React editor API and semantic UI

**Files:**
- Create: `packages/screenplay-react/src/components/ScriptEditor.tsx`
- Create: `packages/screenplay-react/src/components/ScriptToolbar.tsx`
- Create: `packages/screenplay-react/src/components/ScriptOutline.tsx`
- Create: `packages/screenplay-react/src/hooks/useScriptEditor.ts`
- Create: `packages/screenplay-react/src/hooks/useScriptProjection.ts`
- Create: `packages/screenplay-react/src/hooks/useWriteLease.ts`
- Create: `packages/screenplay-react/src/styles.css`
- Create: `packages/screenplay-react/src/test/ScriptEditor.test.tsx`
- Modify: `packages/screenplay-react/src/index.ts`

**Interfaces:**
- Produces `ScriptEditor`, `ScriptToolbar`, `ScriptOutline`, `useScriptEditor`, `useScriptProjection`, and `useWriteLease` exports.
- `ScriptEditorProps` is:

```ts
export type ScriptEditorProps = {
  session: WorkspaceSession
  episodeId: EpisodeId
  format: ScreenplayFormat
  lease?: WriteLease | null
  onSuggestionsChange?: (items: readonly ParserSuggestion[]) => void
}
```

- [ ] **Step 1: Write failing component tests**

```tsx
it('creates a location immediately from a scene heading command', async () => {
  const user = userEvent.setup()
  const session = createWorkspaceSession(seedFeatureFilm())
  render(<ScriptEditor session={session} episodeId="episode_001" format="hollywood" />)

  await user.click(screen.getByRole('button', { name: '新建地点' }))
  await user.type(screen.getByLabelText('地点名称'), '旧货码头巷道')
  await user.click(screen.getByRole('button', { name: '创建并关联' }))

  expect(session.getLocations().map((item) => item.name)).toContain('旧货码头巷道')
})

it('makes an unleased scene read-only', () => {
  render(<ScriptEditor session={createWorkspaceSession(seedFeatureFilm())} episodeId="episode_001" format="asian" lease={null} />)
  expect(screen.getByRole('textbox')).toHaveAttribute('contenteditable', 'false')
})
```

- [ ] **Step 2: Run component tests and verify failure**

Run: `pnpm --filter @dreamloom/screenplay-react test -- ScriptEditor.test.tsx`

Expected: failure because public components and hooks are absent.

- [ ] **Step 3: Implement lifecycle, selective subscriptions, and UI commands**

`useScriptEditor` creates one editor per `{ session, episodeId }`, updates only its presentation format, and destroys it on unmount. `useScriptProjection` uses `useSyncExternalStore` to subscribe to core projection events and returns memoized selectors. `ScriptToolbar` invokes semantic commands, never raw HTML commands. `ScriptOutline` renders scene headings from `getEpisodeProjection` and scrolls to the corresponding `sceneId` node. `useWriteLease` computes editability from the passed lease scope and expiry; no component contacts a server.

Implement two CSS presentation classes, `.dl-format-hollywood` and `.dl-format-asian`, applied to a shared semantic DOM. The styles may change layout but must not use CSS content to invent screenplay values.

- [ ] **Step 4: Add format, suggestions, and minimal-render tests**

Test changing the `format` prop changes the root format class but `session.exportSnapshot().episodes` does not change. Test parser suggestions invoke `onSuggestionsChange` and accepting one updates the location projection. Test a toolbar selection-state subscriber renders once when an unrelated scene text block changes.

- [ ] **Step 5: Run test suite and commit React API**

Run: `pnpm --filter @dreamloom/screenplay-react test && pnpm --filter @dreamloom/screenplay-react lint && git add packages/screenplay-react && git commit -m "feat: expose React screenplay editor components"`

## Task 9: Add local sync boundary and configurable write-lease simulator

**Files:**
- Create: `packages/screenplay-core/src/sync/transport.ts`
- Create: `packages/screenplay-core/src/sync/lease.ts`
- Create: `packages/screenplay-core/test/sync.test.ts`
- Modify: `packages/screenplay-core/src/index.ts`

**Interfaces:**
- Produces `ScriptSyncTransport`, `LocalOnlyTransport`, `InMemoryUpdateBus`, `LeaseManager`, `WriteLease`, `LockScope`, and `createRecoveryDraft`.
- Consumed by Playground in Task 10 and `useWriteLease` in Task 8.

- [ ] **Step 1: Write failing sync and lease tests**

```ts
it('converges two sessions after updates arrive in reverse order', () => {
  const bus = new InMemoryUpdateBus()
  const a = createWorkspaceSession(seedFeatureFilm())
  const b = createWorkspaceSession(seedFeatureFilm())
  bus.attach(a)
  bus.attach(b)

  createLocationAndAssignToScene(a, { sceneId: 'scene_001', name: '港口' })
  createLocationAndAssignToScene(b, { sceneId: 'scene_002', name: '茶馆后门' })
  bus.flush({ order: 'reverse', duplicate: true })

  expect(a.exportSnapshot()).toEqual(b.exportSnapshot())
})

it('denies a second writer a scene lease and permits a narrower future policy', () => {
  const leases = new LeaseManager(() => 1_000)
  expect(leases.acquire({ kind: 'scene', id: 'scene_001' }, 'user_a', 30_000).ok).toBe(true)
  expect(leases.acquire({ kind: 'scene', id: 'scene_001' }, 'user_b', 30_000).ok).toBe(false)
  expect(leases.acquire({ kind: 'block', id: 'block_001' }, 'user_b', 30_000).ok).toBe(true)
})
```

- [ ] **Step 2: Run sync tests and verify failure**

Run: `pnpm --filter @dreamloom/screenplay-core test -- sync.test.ts`

Expected: failure because sync and lease classes do not exist.

- [ ] **Step 3: Implement transport and lease contracts**

Implement the exact transport contract:

```ts
export interface ScriptSyncTransport {
  connect(workspaceId: WorkspaceId): Promise<void>
  sendUpdate(update: Uint8Array): void
  onUpdate(listener: (update: Uint8Array) => void): () => void
  disconnect(): void
}
```

`LocalOnlyTransport` never opens a network connection. `InMemoryUpdateBus` queues updates and can deliver them reverse-order and duplicated. `LeaseManager` supports scopes `episode`, `scene`, `block`, and `entity`; it rejects an equal or enclosing currently leased scope owned by a different user. `createRecoveryDraft` copies rejected local updates to a named local-only workspace and returns its `workspaceId`.

- [ ] **Step 4: Add lease-expiry and cross-scene operation tests**

Test an expired lease can be acquired by another user. Test `assertCanMoveBlock` requires leases for both source and destination scenes. Test failure to renew a local scene lease produces a recovery draft and does not import its unaccepted updates into the shared replica.

- [ ] **Step 5: Run core tests and commit collaboration boundary**

Run: `pnpm --filter @dreamloom/screenplay-core test && git add packages/screenplay-core && git commit -m "feat: add screenplay sync and lease contracts"`

## Task 10: Build the package-local Playground and Playwright scenarios

**Files:**
- Create: `packages/screenplay-react/playground/vite.config.ts`
- Create: `packages/screenplay-react/playground/index.html`
- Create: `packages/screenplay-react/playground/src/main.tsx`
- Create: `packages/screenplay-react/playground/src/scenarios.tsx`
- Create: `packages/screenplay-react/playground/src/fixtures.ts`
- Create: `packages/screenplay-react/playground/src/debug-panel.tsx`
- Create: `packages/screenplay-react/playground/e2e/offline-reload.spec.ts`
- Create: `packages/screenplay-react/playground/e2e/projection.spec.ts`
- Create: `packages/screenplay-react/playground/e2e/sync-and-lease.spec.ts`
- Modify: `playwright.config.ts`

**Interfaces:**
- Consumes all public exports of core and React packages; imports no `src/` private module.
- Produces URL-addressable scenarios: `?scenario=blank`, `feature-film`, `offline-reload`, `projection`, `parser-suggestions`, `sync-simulator`, and `lock-simulator`.
- Produces test IDs `workspace-frontier`, `pending-update-count`, `projection-json`, `lease-json`, and `reset-workspace`.

- [ ] **Step 1: Write a failing end-to-end test for offline reload**

```ts
import { expect, test } from '@playwright/test'

test('restores a local edit after a page reload', async ({ page }) => {
  await page.goto('/?scenario=offline-reload')
  await page.getByRole('textbox').fill('EXT. 码头 - 夜')
  await expect(page.getByTestId('pending-update-count')).not.toHaveText('0')
  await page.reload()
  await expect(page.getByRole('textbox')).toContainText('EXT. 码头 - 夜')
})
```

- [ ] **Step 2: Run the E2E test and verify failure**

Run: `pnpm playground --host 127.0.0.1 --port 4173` in one terminal, then `pnpm exec playwright test packages/screenplay-react/playground/e2e/offline-reload.spec.ts` in another.

Expected: failure because the Playground server and scenario pages do not exist.

- [ ] **Step 3: Implement scenario runner, fixtures, reset and diagnostics**

Use the fixed feature-film fixture from core for `feature-film`. `reset-workspace` deletes only the current scenario's IndexedDB database and recreates its session. The debug panel displays workspace ID, current Loro frontier as JSON, pending update count, selected scene/block IDs, serialized projection and current lease. Keep it behind `import.meta.env.DEV`; production `apps/web` never imports this panel.

The `sync-simulator` scenario renders two editor panes backed by `InMemoryUpdateBus`, with buttons labelled `Deliver reverse` and `Deliver duplicates`. The `lock-simulator` renders two users and provides `Acquire scene lease`, `Expire lease`, and `Show recovery draft` commands.

- [ ] **Step 4: Add projection and lease end-to-end tests**

In `projection.spec.ts`, create a named location through the toolbar and assert it appears in `projection-json` without reloading. In `sync-and-lease.spec.ts`, acquire the scene from user A, assert user B's editor becomes read-only, expire the lease, then assert user B can acquire and edit it. Add a test delivering duplicate/reverse updates that expects both projection panels to be byte-for-byte equal.

- [ ] **Step 5: Run all Playground tests and commit**

Run: `pnpm exec playwright test packages/screenplay-react/playground/e2e && git add packages/screenplay-react/playground playwright.config.ts && git commit -m "feat: add screenplay editor playground"`

## Task 11: Compose the product Web application and add release checks

**Files:**
- Create: `apps/web/index.html`
- Create: `apps/web/src/main.tsx`
- Create: `apps/web/src/App.tsx`
- Create: `apps/web/src/app.css`
- Create: `apps/web/vite.config.ts`
- Modify: `apps/web/package.json`
- Modify: `README.md`

**Interfaces:**
- Consumes only public exports from `@dreamloom/screenplay-core` and `@dreamloom/screenplay-react`.
- Produces a development app that opens the feature-film workspace and allows format switching and local reset.

- [ ] **Step 1: Write a failing web-app smoke test**

Create `apps/web/src/App.test.tsx`:

```tsx
it('renders a local-first screenplay workspace', () => {
  render(<App />)
  expect(screen.getByRole('heading', { name: 'DreamLoom' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: '好莱坞格式' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: '亚洲格式' })).toBeInTheDocument()
})
```

- [ ] **Step 2: Run the smoke test and verify failure**

Run: `pnpm --filter @dreamloom/web test -- App.test.tsx`

Expected: failure because the Web app is absent.

- [ ] **Step 3: Implement only the product shell needed for the editor MVP**

Create one `WorkspaceSession` from the feature-film fixture, attach IndexedDB persistence on first client mount, and pass it to `ScriptEditor`. Render a scene outline, format toggle, persistence status, and `Reset local workspace` button. Format toggles must call React state only; the test must prove no semantic snapshot is changed.

- [ ] **Step 4: Run the complete verification suite**

Run: `pnpm lint && pnpm test && pnpm build && pnpm exec playwright test`

Expected: all package typechecks, unit tests, builds and Playground E2E tests pass.

- [ ] **Step 5: Document developer workflows**

Update `README.md` with exactly these commands and outcomes:

```bash
pnpm install                 # install all workspaces
pnpm dev                     # open the product editor app
pnpm playground              # open the screenplay-react Playground
pnpm test                    # run core and React unit tests
pnpm test:e2e                # run Playground end-to-end tests
pnpm build                   # build both publishable packages and the Web app
```

Document that `screenplay-core` is framework-free, `screenplay-react` is the consumer-facing React package, and the Playground is intentionally not published.

- [ ] **Step 6: Commit the MVP composition**

Run: `git add apps/web README.md pnpm-lock.yaml && git commit -m "feat: compose local-first screenplay web app"`

## Coverage review

| Design requirement | Implementing tasks |
| --- | --- |
| Two publishable packages only | 1, 2, 7, 8, 11 |
| One Loro project workspace | 3 |
| Stable episode/scene/block/entity IDs | 2, 3, 7 |
| Explicit edits update structured data immediately | 3, 4, 8, 10 |
| Free-text suggestions require acceptance | 6, 8, 10 |
| Offline IndexedDB restore and compaction | 5, 10, 11 |
| One semantic tree, two formats | 4, 7, 8 |
| React/Tiptap and Loro-ProseMirror | 7, 8 |
| Future sync and scene leases | 9, 10 |
| Playground within screenplay-react | 10 |
