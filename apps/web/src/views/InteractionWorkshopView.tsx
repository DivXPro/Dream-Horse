import { useEffect, useState } from 'react'
import { ArrowClockwise, ArrowLeft, ArrowRight, Code, FilmStrip, PuzzlePiece } from '@phosphor-icons/react'
import type { FilmPluginRef, FilmPluginValue } from '@dreamloom/wrangler'
import { validateInteractionConfig, type InteractionComponentDefinition } from '@dreamloom/wrangler-player'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { InteractionParameterForm } from '../interactive/InteractionParameterForm.js'
import { InteractionWorkshopPreview } from '../interactive/InteractionWorkshopPreview.js'
import { useInteractionComponents, type createInteractionCatalog } from '../interactive/interaction-catalog.js'
import { useInteractionWorkshopLabels } from '../interactive/interaction-workshop-labels.js'

type ComponentRef = Pick<FilmPluginRef, 'id' | 'version'>
type CatalogProps = ReturnType<typeof createInteractionCatalog>
type RequestState<Value> = { status: 'loading' } | { status: 'failed' } | { status: 'ready'; value: Value }

function ComponentSource({ definition, pluginCatalog }: {
  definition: InteractionComponentDefinition
  pluginCatalog: CatalogProps['pluginCatalog']
}) {
  const labels = useInteractionWorkshopLabels()
  const [request, setRequest] = useState<RequestState<string>>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const abort = new AbortController()
    void pluginCatalog.readSource(definition, abort.signal).then((source) => {
      if (!abort.signal.aborted) {
        setRequest(source === undefined ? { status: 'failed' } : { status: 'ready', value: source })
      }
    }).catch(() => {
      if (!abort.signal.aborted) setRequest({ status: 'failed' })
    })
    return () => abort.abort()
  }, [attempt, definition, pluginCatalog])

  if (request.status === 'failed') {
    return <div className="space-y-2">
      <p role="alert" className="text-destructive">{labels.codeFailed}</p>
      <Button variant="outline" onClick={() => { setRequest({ status: 'loading' }); setAttempt((current) => current + 1) }}>
        {labels.retry}
      </Button>
    </div>
  }
  if (request.status === 'loading') return <p role="status">{labels.codeLoading}</p>
  return <pre tabIndex={0} className="max-h-[60vh] overflow-auto rounded-xl border bg-card p-4 text-xs leading-relaxed">
    <code>{request.value}</code>
  </pre>
}

function ComponentDetails({ definition, onBack, ...catalog }: CatalogProps & {
  definition: InteractionComponentDefinition
  onBack: () => void
}) {
  const labels = useInteractionWorkshopLabels()
  const [tab, setTab] = useState('parameters')
  const [config, setConfig] = useState<Record<string, FilmPluginValue>>(() => structuredClone(definition.authoring.defaultConfig))
  const valid = validateInteractionConfig(definition, config).length === 0
  return (
    <>
      <Button variant="ghost" size="sm" className="-ml-2 w-fit" onClick={onBack}>
        <ArrowLeft aria-hidden />{labels.back}
      </Button>
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">{definition.authoring.name}</h1>
        <p className="text-sm text-muted-foreground">{definition.id}@{definition.version}</p>
      </header>
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList aria-label={definition.authoring.name}>
          <TabsTrigger value="parameters">{labels.parameters}</TabsTrigger>
          <TabsTrigger value="preview"><FilmStrip aria-hidden />{labels.preview}</TabsTrigger>
          <TabsTrigger value="code"><Code aria-hidden />{labels.code}</TabsTrigger>
        </TabsList>
        <TabsContent value="parameters" className="pt-3">
          <div className="max-w-2xl space-y-4 rounded-xl border bg-card p-4 sm:p-6">
            <InteractionParameterForm definition={definition} value={config} onChange={setConfig} />
            <Button disabled={!valid} onClick={() => setTab('preview')}>
              <FilmStrip aria-hidden />{labels.start}
            </Button>
          </div>
        </TabsContent>
        <TabsContent value="preview" className="pt-3">
          {tab === 'preview' && (valid
            ? <InteractionWorkshopPreview definition={definition} config={config} {...catalog} />
            : <p role="alert" className="text-destructive">{labels.invalidConfig}</p>)}
        </TabsContent>
        <TabsContent value="code" className="pt-3">
          {tab === 'code' && <ComponentSource definition={definition} pluginCatalog={catalog.pluginCatalog} />}
        </TabsContent>
      </Tabs>
    </>
  )
}

export function InteractionWorkshopView({ component, onOpen, onBack }: {
  component?: ComponentRef | undefined
  onOpen: (component: ComponentRef) => void
  onBack: () => void
}) {
  const labels = useInteractionWorkshopLabels()
  const { catalog, request, retry, refreshing, syncFailed } = useInteractionComponents()

  const definition = request.status === 'ready' && component
    ? request.components.find(({ id, version }) => id === component.id && version === component.version)
    : undefined

  return (
    <main className="min-h-0 flex-1 overflow-auto overscroll-contain">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-8 sm:px-8 sm:py-12">
        {definition ? (
          <ComponentDetails key={`${definition.id}@${definition.version}`} definition={definition} onBack={onBack} {...catalog} />
        ) : (
          <>
            <header className="flex flex-wrap items-center justify-between gap-2">
              <h1 className="text-2xl font-semibold tracking-tight">{labels.title}</h1>
              {!component && request.status === 'ready' && (
                <Button variant="outline" size="sm" disabled={refreshing} onClick={retry}>
                  <ArrowClockwise aria-hidden />{refreshing ? labels.refreshing : labels.refresh}
                </Button>
              )}
            </header>
            {syncFailed && request.status === 'ready' && (
              <p role="status" className="text-sm text-muted-foreground">{labels.refreshFailed}</p>
            )}
            {request.status === 'loading' ? (
              <p role="status" className="text-sm text-muted-foreground">{labels.loading}</p>
            ) : request.status === 'failed' ? (
              <div className="space-y-2">
                <p role="alert" className="text-sm text-destructive">{labels.catalogFailed}</p>
                <Button variant="outline" onClick={retry}>
                  {labels.retry}
                </Button>
              </div>
            ) : component ? (
              <div className="space-y-2">
                <p role="alert" className="text-sm text-destructive">{labels.unavailable} {component.id}@{component.version}</p>
                <Button variant="outline" onClick={onBack}>{labels.back}</Button>
              </div>
            ) : request.components.length === 0 ? (
              <p className="text-sm text-muted-foreground">{labels.empty}</p>
            ) : (
              <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {request.components.map(({ id, version, authoring }) => (
                  <li key={`${id}@${version}`}>
                    <Button variant="outline" className="h-auto w-full justify-start gap-3 whitespace-normal bg-card p-4 text-left"
                      onClick={() => onOpen({ id, version })}>
                      <PuzzlePiece className="size-6 text-muted-foreground" aria-hidden />
                      <span className="flex min-w-0 flex-1 flex-col gap-1">
                        <span className="font-semibold">{authoring.name}</span>
                        <span className="text-xs text-muted-foreground">
                          {version} · {authoring.templates.map((template) => labels.templates[template]).join(' / ')}
                        </span>
                      </span>
                      <ArrowRight aria-hidden />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </main>
  )
}
