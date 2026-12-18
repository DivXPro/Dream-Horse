import { useId } from 'react'
import { FilmStrip, Sparkle } from '@phosphor-icons/react'
import { Switch } from '@/components/ui/switch'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslation } from '@/i18n'
import { CanvasToolbar } from './CanvasToolbar.js'
import { useProductionFlow } from './flow-context.js'
import { useProductionEntityGroups } from './ProductionEntityPicker.js'
import { rollReferenceMode, rollUsesStoryboardReference } from './reference-config.js'
import type { CanvasModeControl } from './useCanvasMode.js'

function ReferenceSettings() {
  const { t } = useTranslation()
  const { session, currentRoll: { roll } } = useProductionFlow()
  const storyboard = rollUsesStoryboardReference(roll)
  const smart = rollReferenceMode(roll) === 'agent'
  const labelId = useId()
  const options = [
    {
      id: `${labelId}-storyboard`, icon: FilmStrip, label: t('production.toolbar.storyboardReference'), checked: storyboard,
      hint: storyboard ? t('production.toolbar.storyboardReferenceOn') : t('production.toolbar.storyboardReferenceOff'),
      testId: `production-storyboard-reference-${roll.id}`,
      patch: (checked: boolean) => ({ useStoryboardReference: checked }),
    },
    {
      id: `${labelId}-smart`, icon: Sparkle, label: t('production.toolbar.smartComplete'), checked: smart,
      hint: smart ? t('production.toolbar.smartTooltipAgent') : t('production.toolbar.smartTooltipManual'),
      patch: (checked: boolean) => ({ referenceMode: checked ? 'agent' as const : 'manual' as const }),
    },
  ]
  return (
    <fieldset>
      <legend className="px-2 pt-1.5 pb-1 text-xs font-medium text-muted-foreground">{t('production.toolbar.shootReferences')}</legend>
      {options.map(({ id, icon: Icon, label, hint, checked, testId, patch }) => (
        <Tooltip key={id} delay={150}>
          <TooltipTrigger render={
            <label className="flex min-h-10 cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-muted">
              <Icon className="size-4 shrink-0 text-muted-foreground" />
              <span className="flex-1" id={id}>{label}</span>
              <Switch size="sm" aria-labelledby={id} data-testid={testId} checked={checked}
                onCheckedChange={(value) => {
                  const latest = session.getProductionRoll(roll.id)
                  if (latest) session.upsertProductionRoll({ ...latest, ...patch(value) })
                }} />
            </label>
          } />
          <TooltipContent side="top" className="max-w-64 whitespace-normal">{hint}</TooltipContent>
        </Tooltip>
      ))}
    </fieldset>
  )
}

export function ProductionToolbar(props: {
  control: CanvasModeControl
  onPickStage(): void
  onAddImage(): void
  onAddText(): void
  onAddLabel(): void
  onAddField(): void
  onUploadMedia(file: File, kind: 'image' | 'video'): Promise<void>
  onImportMedia(entryId: string, assetId: string, name: string): Promise<void>
}) {
  const { references, addNode } = useProductionFlow()
  const groups = useProductionEntityGroups()
  const visible = new Set([
    ...references.characters.map(({ id }) => `character:${id}`),
    ...references.props.map(({ id }) => `prop:${id}`),
    ...references.sets.map(({ id }) => `set:${id}`),
  ])
  return (
    <CanvasToolbar {...props} workspace="production" settings={<ReferenceSettings />}
      groups={groups} isVisible={(id) => visible.has(id)} onAddEntity={addNode} />
  )
}
