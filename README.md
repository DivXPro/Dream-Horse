# DreamHorse

**A creative workspace for turning stories into screenplays, storyboards, and visual productions.**

[简体中文](README.zh-CN.md)

DreamHorse brings writing and production together in one project. Develop an idea,
organize its characters and locations, plan shots, and carry those materials into
production. Work by hand or collaborate with an AI agent that understands the
project's context.

![Production canvas in the Sultan's Game project, with storyboard, references, and timeline](docs/screenshots/showcase-production-en.png)

*The feature images below use screenshots from the Sultan's Game project. The
application interface shown is in Chinese.*

## From idea to production

### Write and develop your story

Start with an outline or go straight to the screenplay. Navigate by episode and
scene, and maintain characters, sets, props, and worldbuilding alongside the
script. The screenplay editor supports Hollywood and Asian presentation formats
over the same structured document.

![Character profiles and visual references in the Sultan's Game project](docs/screenshots/showcase-characters-en.png)

### Plan the shots

Turn scenes into storyboards, organize shots on a board or canvas, and work with
shot descriptions and images. Automatic storyboarding can help create a starting
point when an AI provider is configured.

![Storyboard canvas with shot images and descriptions in the Sultan's Game project](docs/screenshots/showcase-storyboard-en.png)

### Bring references into production

Use the production canvas to bring storyboard shots and project references
together, arrange them into production rolls, and prepare video generation.
Image and video generation depend on the providers and models you configure.

### Direct in a virtual studio

Arrange objects and characters in a 3D scene, adjust their transforms, and use
cameras and the timeline to explore a shot. The agent can also work with the
current stage and, with a vision-capable model, inspect camera previews.

### Create with an AI collaborator

Ask the agent to help develop a story, work with project materials, or carry out
supported editing tasks. Its task list shows progress; you can send a new
instruction during a running task to guide its next model step.

### Explore interactive stories

Use the interaction workshop to build and preview branching experiences with
story nodes, choices, variables, and interactive components. See the
[interaction workshop design](docs/interaction-workshop-design.md) for details.

## Get started

### Desktop

DreamHorse has an Electron desktop app for macOS and Windows. It runs a local
server and stores its database and assets in the application's user-data
directory. Find available builds on the
[DreamHorse releases page](https://github.com/DivXPro/Dream-Horse/releases).
The [desktop packaging guide](docs/desktop-packaging.md) covers
building and distributing installers; the
[release checklist](docs/desktop-release-checklist.md) includes backup and
platform details.

### Run from source

You will need Node.js 22, pnpm 10, and the native build prerequisites for your
platform. Node 22 is used by the desktop release workflow.

```bash
corepack enable
pnpm install --frozen-lockfile
pnpm dev
```

Open [http://localhost:5173](http://localhost:5173). The development web server
proxies API requests to the local application server on port `8787`.

Create a project and start writing. To use the agent or generate images and
video, configure the appropriate providers and credentials in the app; provider
availability, supported features, and charges depend on the service and model.
The server also accepts environment variables such as `OPENAI_API_KEY` or
`ANTHROPIC_API_KEY` for supported agent providers.

## Development

This is a pnpm workspace. The main application packages are:

| Path | Purpose |
| --- | --- |
| `apps/web` | React application |
| `apps/server` | Application API, storage, and embedded agent host |
| `apps/desktop` | Electron desktop shell |
| `apps/agent-service` | Optional independent agent service |
| `packages/agent-runtime` | Agent runtime and tools |
| `packages/script-core` | Structured story document and domain commands |
| `packages/script-react` | Screenplay editor components |
| `packages/wrangler` | Interactive story runtime and related packages |

```bash
pnpm test          # workspace tests
pnpm build         # build workspace packages and applications
pnpm lint          # workspace checks
pnpm playground    # script editor playground
pnpm test:e2e      # playground end-to-end tests
```

The desktop app uses SQLite and local asset storage. The browser editor uses
Loro and IndexedDB; the server provides the project and media APIs. Some
features, including external AI services, require network access.

Agent turns have no fixed step limit by default. Optional caps can be set with
`AGENT_STEP_BUDGET_CHAT`, `AGENT_STEP_BUDGET_STORYBOARD`, and
`AGENT_STEP_BUDGET_CAMERA_STUDIO`; `0` or an unset value means unlimited.
When a configured limit is reached, the transcript offers a Continue action.

Some video providers require a publicly reachable reference URL. Reference
publishing through Higgsfield can be enabled in video settings or with
`VIDEO_GEN_HIGGSFIELD_UPLOADS=1`; references can be republished if a provider
reports an expired URL.

## More documentation

- [Desktop packaging](docs/desktop-packaging.md) and [release checklist](docs/desktop-release-checklist.md)
- [Stage asset packs](docs/stage-asset-packs.md) and [Theatre integration](vendor/dreamerbird/README.md)
- [Standalone and SaaS architecture](docs/standalone-saas-compatibility.md)
- [Interactive plugin publication](docs/wrangler-plugin-publication.md)
- [Terminology](docs/glossary.md)

The shared HookSidebar is adapted from [Rare UI's Hook Sidebar](https://www.rareui.com/components/hooksidebar), with attribution as required by its license.
