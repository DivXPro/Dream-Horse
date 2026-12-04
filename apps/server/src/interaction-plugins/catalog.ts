import { z } from 'zod'
import { packageContentType, pluginEntryFile, runtimeEntryFile } from './package.js'

export const registryApiPath = '/api/interaction-plugins'
const hostApi = 1
const runtimeIds = ['three', 'gsap'] as const

const id = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/)
const version = z.string().max(32).regex(/^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/)
const sha256 = z.string().length(64).regex(/^[a-f0-9]+$/)
export const versionRefSchema = z.object({ id, version })
export type VersionRef = z.infer<typeof versionRefSchema>

const text = z.string().refine((value) => value.trim().length > 0)
const fields = z.object({}).passthrough()
const packagePath = z.string().transform((value) => value.startsWith('./') ? value.slice(2) : value)
function authoringPath(accept: (type: string) => boolean) {
  return packagePath.refine((value) => {
    const type = packageContentType(value)
    return type !== undefined && accept(type)
  })
}

const templates = z.array(z.enum(['choice', 'choice-with-follow-up', 'path-choice', 'action', 'unlock', 'draw']))
  .nonempty().refine((items) => new Set(items).size === items.length)
const choiceSlots = z.array(z.object({
  id: text,
  label: text,
  followUp: z.enum(['required', 'forbidden', 'allowed']).optional(),
}).strict()).refine((slots) => new Set(slots.map((slot) => slot.id)).size === slots.length)

export type InteractionPathAuthoring = {
  path: string
  label: string
  kind?: 'group' | undefined
  children?: InteractionPathAuthoring[] | undefined
}
const interactionPathSchema: z.ZodType<InteractionPathAuthoring> = z.lazy(() => z.object({
  path: text,
  label: text,
  kind: z.literal('group').optional(),
  children: z.array(interactionPathSchema).nonempty().optional(),
}).strict())

const authoringSchema = z.object({
  schemaVersion: z.literal(1),
  name: text,
  thumbnailUrl: authoringPath((type) => type.startsWith('image/')).optional(),
  agentGuide: authoringPath((type) => type.startsWith('text/markdown;')).optional(),
  templates,
  maxDrawOutcomes: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
  paramsSchema: z.object({
    type: z.literal('object'),
    additionalProperties: z.literal(false),
    properties: fields,
  }).passthrough(),
  uiSchema: fields,
  defaultConfig: fields,
  choiceSlots: choiceSlots.optional(),
  interactionPaths: z.array(interactionPathSchema).nonempty().optional(),
  preview: z.object({
    manifestUrl: authoringPath((type) => type.startsWith('application/json')),
    startAt: z.object({ flowId: text, nodeId: text }).strict(),
    media: z.record(text, authoringPath((type) => type.startsWith('audio/') || type.startsWith('video/'))),
  }).strict(),
}).strict()
  .refine(({ templates, maxDrawOutcomes }) => maxDrawOutcomes === undefined || templates.includes('draw'), {
    path: ['maxDrawOutcomes'],
  })
  .refine(({ templates, interactionPaths }) => templates.includes('path-choice') === Boolean(interactionPaths), {
    path: ['interactionPaths'],
  })

const requirementsSchema = z.object({ three: version.optional(), gsap: version.optional() }).strict()
const pluginSchema = versionRefSchema.extend({
  sha256,
  hostApi: z.literal(hostApi),
  requires: requirementsSchema.optional(),
  authoring: z.unknown().transform((value) => {
    const result = authoringSchema.safeParse(value)
    return result.success ? result.data : undefined
  }),
})
const runtimeSchema = versionRefSchema.extend({ id: z.enum(runtimeIds), sha256 })
const catalogSchema = z.object({
  schemaVersion: z.literal(1), plugins: z.array(z.unknown()), runtimes: z.array(z.unknown()),
})

export type PluginRelease = z.infer<typeof pluginSchema>
export type RuntimeRelease = z.infer<typeof runtimeSchema>
export type RegistryCatalog = {
  plugins: ReadonlyMap<string, PluginRelease>
  runtimes: ReadonlyMap<string, RuntimeRelease>
}

export function versionKey({ id, version }: VersionRef): string {
  return `${id}@${version}`
}

export function requiredRuntimes(release: PluginRelease): Pick<RuntimeRelease, 'id' | 'version'>[] {
  return runtimeIds.flatMap((id) => {
    const version = release.requires?.[id]
    return version === undefined ? [] : [{ id, version }]
  })
}

function uniqueVersions<Release extends VersionRef>(values: unknown[], schema: z.ZodType<Release, z.ZodTypeDef, unknown>) {
  const result = new Map<string, Release>()
  const seen = new Set<string>()
  for (const value of values) {
    const parsed = schema.safeParse(value)
    if (!parsed.success) continue
    const key = versionKey(parsed.data)
    if (!seen.has(key)) result.set(key, parsed.data)
    else result.delete(key)
    seen.add(key)
  }
  return result
}

export function mergeCatalog(value: unknown, previous?: RegistryCatalog): RegistryCatalog {
  const incoming = catalogSchema.parse(value)
  const runtimes = new Map(previous?.runtimes)
  for (const [key, runtime] of uniqueVersions(incoming.runtimes, runtimeSchema)) {
    if (!runtimes.has(key)) runtimes.set(key, runtime)
  }
  const plugins = new Map(previous?.plugins)
  for (const [key, plugin] of uniqueVersions(incoming.plugins, pluginSchema)) {
    const cached = plugins.get(key)
    if (!cached && requiredRuntimes(plugin).every((ref) => runtimes.has(versionKey(ref)))) {
      plugins.set(key, plugin)
    } else if (cached && !cached.authoring && plugin.authoring && cached.sha256 === plugin.sha256
      && runtimeIds.every((id) => cached.requires?.[id] === plugin.requires?.[id])) {
      plugins.set(key, { ...cached, authoring: plugin.authoring })
    }
  }
  return { plugins, runtimes }
}

export function serializeCatalog(catalog: RegistryCatalog): Buffer {
  return Buffer.from(JSON.stringify({
    schemaVersion: 1, plugins: [...catalog.plugins.values()], runtimes: [...catalog.runtimes.values()],
  }))
}

export function presentPlugin(plugin: PluginRelease) {
  const { id, version, authoring } = plugin
  const root = `${registryApiPath}/plugins/${id}/${version}`
  const pins = requiredRuntimes(plugin)
  return {
    id, version,
    moduleUrl: `${root}/${pluginEntryFile}`,
    requires: pins.map((runtime) => runtime.id),
    runtimeModules: Object.fromEntries(pins.map((runtime) => [
      runtime.id,
      {
        version: runtime.version,
        moduleUrl: `${registryApiPath}/runtimes/${runtime.id}/${runtime.version}/${runtimeEntryFile}`,
      },
    ])),
    ...(authoring && {
      authoring: {
        ...authoring,
        ...(authoring.thumbnailUrl !== undefined && { thumbnailUrl: `${root}/${authoring.thumbnailUrl}` }),
        ...(authoring.agentGuide !== undefined && { agentGuide: `${root}/${authoring.agentGuide}` }),
        preview: {
          ...authoring.preview,
          manifestUrl: `${root}/${authoring.preview.manifestUrl}`,
          media: Object.fromEntries(Object.entries(authoring.preview.media).map(([ref, path]) => [ref, `${root}/${path}`])),
        },
      },
    }),
  }
}

export function presentCatalog(catalog?: RegistryCatalog) {
  return { schemaVersion: 1 as const, plugins: catalog ? [...catalog.plugins.values()].map(presentPlugin) : [] }
}
