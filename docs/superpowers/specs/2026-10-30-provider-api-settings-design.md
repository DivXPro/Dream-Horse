# Provider API Settings Design

Date: 2026-10-30
Status: implemented

## Goal

Move Agent LLM, image-generation and video-generation API credentials out of
`.env`-only configuration and into a first-class Settings page, without
breaking existing deployments.

## Scope

- One **installation-wide** configuration shared by all workspaces. API keys
  are service credentials, not workspace content.
- Three modules: `agentLlm`, `imageGen`, `videoGen`.
- Per-provider fields: API key, base URL, model, enabled flag.
- Per-module fields: default provider, public asset base URL (image/video).
- Environment variables remain the fallback layer for any field not
  overridden in Settings.

## Storage

New table `provider_settings`:

| column | purpose |
| --- | --- |
| `id` | singleton `'global'` |
| `workspaceId` | fixed `'local'` sentinel (SaaS compatibility column) |
| `userId` | fixed local user id (SaaS compatibility column) |
| `payload` | AES-256-GCM encrypted JSON |
| `updatedAt` | unix ms |

The payload contains only overrides, never a full copy of env config. Whole
payload encryption keeps keys out of sqlite dumps and backups.

Key resolution: `PROVIDER_SETTINGS_KEY` (base64 32 bytes) → a `0600`
`provider-settings.key` beside the sqlite DB → newly generated key. Losing the
key makes the payload unreadable; the app then falls back to env config and
shows a warning instead of failing to start.

## Precedence and merge rules

- Effective config = env defaults, then non-empty DB overrides.
- Provider API key: DB value replaces env; clearing the DB override falls back
  to env.
- Provider `enabled: false` removes the provider from the effective registry
  even when env has a key.
- `defaultProvider` / `publicBaseUrl`: DB value replaces env; `null` clears the
  env value.
- Empty provider entries are pruned. Unknown provider ids and invalid URLs are
  rejected with `400 INVALID_SETTINGS`.
- A requested default provider must survive the merge (enabled + has a key),
  otherwise the save is rejected.

## API

`GET /api/settings/providers`

Returns labels, effective base URL/model, `hasKey`, `keySource`
(`settings|env|none`), `enabled` and `effectiveEnabled`. Never returns a key.

`PUT /api/settings/providers`

Accepts partial module/provider updates. `apiKey: null`, `baseUrl: null` etc.
clear the override; omitting a field keeps the current value. On success the
service rebuilds all three provider registries and publishes them to the
running server.

## Hot reload

Provider services previously captured `app.imageGen` / `app.videoGen` at route
registration. They are now constructed per request, so a Settings save takes
effect on the next job without restarting the server. `app.agentLlm` was
already read per request.

## UI

- Sidebar gear → `#/settings`.
- Three tabs: Agent / 图片生成 / 视频生成.
- Each provider card exposes key (write-only), base URL, model and enabled.
- Empty key input keeps the existing value; a clear button removes a DB
  override and falls back to env.
- Default-provider select and module public base URL sit above the cards.
- There is no Save button: edits are debounced (~500 ms) and PUT automatically.
  A status line shows 保存中 / 等待保存 / 已自动保存 / 保存失败; failures expose
  a retry button. API keys use a password input with an explicit show/hide
  toggle. A newly typed key stays in the field so it can be revealed; an
  already-saved key is rendered as a static dot mask and its toggle is locked,
  because the API never echoes secrets back. Deleting the mask (or pressing
  Backspace on an empty field) clears the override; there is no separate clear
  button.

## Verification

- Server: masking, encryption-at-rest, env fallback, disable/switch default,
  rejection paths, persistence across restart, hot reload of all three
  registries.
- Web: env-backed rendering without exposing keys, key override save,
  enabled toggle, public base URL save.
