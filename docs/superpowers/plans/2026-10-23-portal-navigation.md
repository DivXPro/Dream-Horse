# Portal Navigation Implementation Plan

> **For agentic workers:** This plan is executed inline in the current Codex task. The user explicitly asked to create a branch and try this change.

**Goal:** Add a script catalog, convert script modules into a horizontal menu, and support creating and switching independent scripts.

**Architecture:** A server workspace directory lists and creates workspace records using the existing `workspaces` registry. The web app loads a workspace only when its explicit ID appears in the URL. Root and `#/scripts` are catalog routes; every editor route is scoped beneath `#/scripts/:workspaceId`. The left rail owns catalog navigation, and script module routes render a horizontal module nav above existing views.

**Tech Stack:** React 19, TypeScript, hash router, Fastify, Drizzle ORM, SQLite migrations, shadcn Base UI, Tailwind CSS v4.

## Global Constraints

- Keep all database access in Drizzle's portable subset; await every call and avoid `.run()`.
- Preserve `workspaceId` scoping for workspace-owned business data.
- Use `LOCAL_USER_ID` for local ownership and keep the workspace model compatible with later SaaS identity.
- Reuse existing Base UI and Tailwind patterns; do not introduce Radix primitives.
- Preserve the existing default workspace and its persisted content.
- Do not run tests unless the user asks for verification.

---

## File map

- `apps/server/src/db/schema.ts`: add workspace ownership column and index.
- `apps/server/drizzle/0011_*.sql`, `meta/_journal.json`, `meta/0011_snapshot.json`: migrate existing registry rows and describe the new schema.
- `apps/server/src/tenancy.ts`: register new workspaces with local ownership.
- `apps/server/src/routes/workspace.ts`: list and create workspace catalog entries.
- `apps/web/src/workspaces/api.ts`: typed workspace catalog client.
- `apps/web/src/boot.ts`, `App.tsx`, `runtime.ts`, `realtime/useEntityEvents.ts`: boot/refresh runtime against the selected workspace.
- `apps/web/src/router.ts`: catalog routes and explicitly workspace-scoped editor routes.
- `apps/web/src/components/AppShell.tsx`: catalog sidebar and horizontal workspace module nav.
- `apps/web/src/views/PortalView.tsx`: overview and all-script library with create flow.
- `apps/web/src/app.css`: small responsive navigation styles only if utility classes are insufficient.

### Task 1: Workspace catalog API

- Add `userId` to the existing workspace registry with default `LOCAL_USER_ID`.
- Add migration 0011 to populate existing rows and add an owner index.
- Add `GET /api/workspaces` scoped to the current local user and ordered by creation time.
- Add `POST /api/workspaces` with trimmed 1–120 character name validation and generated workspace ID.
- Return `{id, name, createdAt}` and keep workspace creation in the route/tenancy layer.

### Task 2: Workspace-aware web runtime

- Add list/create client functions for `/api/workspaces`.
- Change `bootApp(fetchFn, workspaceId)` to use the supplied ID for stores and feature clients.
- Keep fixture seeding only for the existing configured default workspace; new workspaces start blank with a default first episode.
- Let `App` restore the selected workspace from local storage and re-boot runtime when selection changes.
- Build event URLs from the active runtime workspace ID.

### Task 3: Catalog routes and shell

- Add overview and all-scripts hash routes; an empty hash resolves to the overview.
- Add a persistent catalog sidebar with overview, all scripts, new script, and theme control. Do not add a separate tools section.
- Keep current editor routes backward compatible.
- Render a horizontal `写作 / 人物 / 场地 / 制片` menu on workspace routes and keep episode/scene outline inside the writing view.
- Place the current script selector in the workspace top bar.

### Task 4: Script catalog and switch flow

- Add a catalog view that lists workspace titles and dates; opening an item navigates to its explicit workspace ID.
- Add a create dialog from both the sidebar and list toolbar; create, select, and navigate directly to writing.
- Add a recent-work switch menu in the editor header, with links to new script and all scripts.
- Preserve current workspace selection after reload.
- Add loading/error/empty states for catalog operations.

### Task 5: Integration review

- Review route transitions, blank-workspace initialization, and data ownership boundaries.
- Inspect the git diff and `git status`; do not run tests or builds unless the user requests verification.
- Do not create a default workspace or workspace-free editor route. Keep script creation and switching inside the catalog.
