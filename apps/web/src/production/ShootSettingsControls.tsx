import {
  CaretDown,
  Check,
  Palette,
  Prohibit,
  Rectangle as RectangleHorizontal,
  Rectangle as RectangleVertical,
  Square,
} from '@phosphor-icons/react'
import type { ReactNode } from 'react'
import { artStyleDisplayName, BUILT_IN_ART_STYLES, findArtStyle } from '@dreamloom/script-core'
import type { ArtStyle, ProductionSettings } from '@dreamloom/script-core'
import { cn } from '@/lib/utils'
import { useTranslation } from '@/i18n'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import type {
  VideoGenCapabilitiesDto,
  VideoGenModelModeDto,
  VideoGenProviderDto,
} from '../videogen/api.js'
import { artStyleImageUrl } from './style-references.js'

export type ShootSettingsPatch = Partial<
  Pick<ProductionSettings, 'artStyle' | 'aspectRatio' | 'resolution' | 'model' | 'productionLevel'>
>

type ShootSettingsControlProps = {
  rollId: string
  settings: ProductionSettings
  onChange(patch: ShootSettingsPatch): void
}

type ShootToolbarControlProps = ShootSettingsControlProps & {
  provider: VideoGenProviderDto | undefined
  collisionBoundary?: HTMLElement | undefined
}

/** ASPECT_RATIOS 的 direction 只是展示标签,不是存值。 */
const ASPECT_DIRECTION_LABEL_KEYS: Record<string, string> = {
  landscape: 'production.shootSettings.direction.landscape',
  portrait: 'production.shootSettings.direction.portrait',
  square: 'production.shootSettings.direction.square',
  adaptive: 'production.shootSettings.direction.adaptive',
}

const RESOLUTIONS = [
  { value: '480p', label: '480p' },
  { value: '720p', label: '720p' },
  { value: '1080p', label: '1080p' },
  { value: '4k', label: '4K' },
] as const

/** 画幅固定展示;是否可选完全由所选模型模式的 capabilities 决定。
 *  direction 仅为展示方向标签(经 ASPECT_DIRECTION_LABEL_KEYS 查 t())。 */
const ASPECT_RATIOS = [
  { value: '16:9', direction: 'landscape', Icon: RectangleHorizontal },
  { value: '9:16', direction: 'portrait', Icon: RectangleVertical },
  { value: '1:1', direction: 'square', Icon: Square },
  { value: '4:3', direction: 'landscape', Icon: RectangleHorizontal },
  { value: '3:4', direction: 'portrait', Icon: RectangleVertical },
  { value: 'adaptive', direction: 'adaptive', Icon: RectangleHorizontal },
] as const

const CONCRETE_ASPECT_RATIOS =
  ASPECT_RATIOS.filter(({ value }) => value !== 'adaptive').map(({ value }) => value)

/** adaptive 是 Agent 规划意图,不要求 provider 原生声明该字面量;最终由服务端选定具体画幅。 */
export function aspectRatioSupported(
  capabilities: VideoGenCapabilitiesDto | undefined,
  value: string,
): boolean {
  if (!capabilities) return false
  if (value !== 'adaptive') return capabilities.aspectRatios.includes(value)
  return capabilities.aspectRatios.includes('adaptive') ||
    CONCRETE_ASPECT_RATIOS.some((ratio) => capabilities.aspectRatios.includes(ratio))
}

/** 控件与开拍请求共用同一 provider 选择和能力裁剪，避免显示值与提交值不一致。 */
export function resolveShootProviderSettings(
  settings: ProductionSettings,
  provider: VideoGenProviderDto | undefined,
): {
  standardMode: VideoGenModelModeDto | undefined
  proMode: VideoGenModelModeDto | undefined
  selectedMode: VideoGenModelModeDto | undefined
  capabilities: VideoGenCapabilitiesDto | undefined
  capabilitiesReady: boolean
  effectiveAspectRatio: ProductionSettings['aspectRatio']
  effectiveResolution: ProductionSettings['resolution']
  resolutionOptions: Array<(typeof RESOLUTIONS)[number]>
} {
  const standardMode = provider?.modelModes.find((mode) => mode.id === 'standard')
  const proMode = provider?.modelModes.find((mode) => mode.id === 'pro')
  const legacySelectedMode =
    settings.productionLevel === 'ultra' && proMode?.available === true ? proMode : standardMode
  const selectedMode =
    settings.model !== undefined
      ? (provider?.modelModes.find(
          (mode) => mode.available && mode.model !== null && mode.model === settings.model,
        ) ?? standardMode)
      : legacySelectedMode
  const capabilities = selectedMode?.capabilities ?? provider?.capabilities
  const aspectRatio = settings.aspectRatio ?? '16:9'
  const resolution = settings.resolution ?? '720p'
  return {
    standardMode,
    proMode,
    selectedMode,
    capabilities,
    capabilitiesReady: capabilities !== undefined,
    effectiveAspectRatio:
      capabilities === undefined || aspectRatioSupported(capabilities, aspectRatio)
        ? aspectRatio
        : ASPECT_RATIOS.find(({ value }) => aspectRatioSupported(capabilities, value))?.value,
    effectiveResolution:
      capabilities === undefined || capabilities.resolutions.includes(resolution)
        ? resolution
        : RESOLUTIONS.find(({ value }) => capabilities.resolutions.includes(value))?.value,
    resolutionOptions: RESOLUTIONS.filter(
      ({ value }) => value !== '480p' || capabilities?.resolutions.includes(value),
    ),
  }
}

/** Flora 风格的矩形画幅图示:只在选项菜单里出现,trigger 只显示数值。 */
export function RatioGlyph({ ratio }: { ratio: string }) {
  const adaptive = ratio === 'adaptive'
  const [width = 1, height = 1] = ratio.split(':').map(Number)
  const scale = 12 / Math.max(width, height)
  return (
    <span
      aria-hidden="true"
      className="flex size-6 shrink-0 items-center justify-center rounded-[8px] bg-muted/55 p-1.5 text-muted-foreground"
    >
      <span
        className={cn(
          'rounded-[2px] bg-current',
          adaptive && 'border border-dashed border-current bg-transparent',
        )}
        style={
          adaptive
            ? { width: 12, height: 12 }
            : {
                width: Math.round(width * scale * 100) / 100,
                height: Math.round(height * scale * 100) / 100,
              }
        }
      />
    </span>
  )
}

const TOOLBAR_TRIGGER_CLASS =
  'h-7 max-w-28 gap-1.5 rounded-full px-2.5 text-[13px] text-muted-foreground hover:bg-muted! hover:text-foreground!'

/** 模型独立成一个 toolbar selector,不再和画幅/分辨率挤在设置弹层里。 */
export function ShootModeControl({
  rollId,
  settings,
  provider,
  collisionBoundary,
  onChange,
}: ShootToolbarControlProps) {
  const { t } = useTranslation()
  const { standardMode, proMode, selectedMode } = resolveShootProviderSettings(settings, provider)
  const modeOptions = [standardMode, proMode].flatMap((mode) => (mode ? [mode] : []))
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={modeOptions.length === 0}
            aria-label={t('production.shootSettings.modelHeading')}
            title={selectedMode?.model ?? t('production.shootSettings.modelHeading')}
            data-testid={`flow-shoot-toolbar-model-${rollId}`}
            className={TOOLBAR_TRIGGER_CLASS}
          />
        }
      >
        <span className="truncate">
          {selectedMode?.model ?? selectedMode?.label ?? t('production.shootSettings.modelHeading')}
        </span>
        <CaretDown className="size-3.5 shrink-0 opacity-60" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side="top"
        align="start"
        sideOffset={8}
        collisionBoundary={collisionBoundary ?? undefined}
        collisionPadding={8}
        className="w-60"
      >
        {modeOptions.length > 0 && (
          <DropdownMenuRadioGroup
            value={selectedMode?.id ?? 'standard'}
            onValueChange={(value) => {
              const mode = modeOptions.find((item) => item.id === value)
              if (mode?.model) onChange({ model: mode.model })
              else onChange({ productionLevel: value === 'pro' ? 'ultra' : 'classic' })
            }}
          >
            {modeOptions.map((mode) => (
              <DropdownMenuRadioItem
                key={mode.id}
                value={mode.id}
                closeOnClick
                disabled={!mode.available}
                aria-pressed={selectedMode?.id === mode.id}
                data-testid={`flow-shoot-model-${rollId}-${mode.id}`}
                className="gap-2 text-xs"
              >
                <span className="min-w-0 flex-1 truncate font-medium">
                  {mode.model ??
                    (mode.id === 'pro'
                      ? t('production.shootSettings.proModelFallback')
                      : t('production.shootSettings.providerDefaultModel'))}
                </span>
                <span className="text-[10px] text-muted-foreground">{mode.label}</span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** 画幅独立 selector;选项中显示矩形图示,trigger 只显示当前值。 */
export function ShootAspectRatioControl({
  rollId,
  settings,
  provider,
  collisionBoundary,
  onChange,
}: ShootToolbarControlProps) {
  const { t } = useTranslation()
  const { capabilities, effectiveAspectRatio } = resolveShootProviderSettings(settings, provider)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={t('production.shootSettings.aspectRatioHeading')}
            data-testid={`flow-shoot-aspect-trigger-${rollId}`}
            className={TOOLBAR_TRIGGER_CLASS}
          />
        }
      >
        <span className="truncate">
          {effectiveAspectRatio === 'adaptive'
            ? t('production.shootSettings.direction.adaptive')
            : (effectiveAspectRatio ?? '—')}
        </span>
        <CaretDown className="size-3.5 shrink-0 opacity-60" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side="top"
        align="start"
        sideOffset={8}
        collisionBoundary={collisionBoundary ?? undefined}
        collisionPadding={8}
        className="min-w-48"
      >
        <DropdownMenuRadioGroup
          value={effectiveAspectRatio ?? ''}
          onValueChange={(value) => onChange({ aspectRatio: value })}
        >
          {ASPECT_RATIOS.map(({ value, direction }) => {
            const disabled = !aspectRatioSupported(capabilities, value)
            return (
              <DropdownMenuRadioItem
                key={value}
                value={value}
                closeOnClick
                disabled={disabled}
                aria-label={`${t(ASPECT_DIRECTION_LABEL_KEYS[direction]!)} ${value}`}
                aria-pressed={effectiveAspectRatio === value}
                title={disabled ? t('production.shootSettings.unsupportedAspect') : undefined}
                data-testid={`flow-shoot-aspect-${rollId}-${value}`}
                className="gap-2 text-xs"
              >
                <RatioGlyph ratio={value} />
                <span className="font-medium tabular-nums">{value}</span>
                <span className="ml-auto text-[10px] text-muted-foreground">
                  {t(ASPECT_DIRECTION_LABEL_KEYS[direction]!)}
                </span>
              </DropdownMenuRadioItem>
            )
          })}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** 分辨率独立 selector;只列 provider 支持的档位。 */
export function ShootResolutionControl({
  rollId,
  settings,
  provider,
  collisionBoundary,
  onChange,
}: ShootToolbarControlProps) {
  const { t } = useTranslation()
  const { capabilities, effectiveResolution, resolutionOptions } = resolveShootProviderSettings(settings, provider)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={t('production.shootSettings.resolutionHeading')}
            data-testid={`flow-shoot-resolution-trigger-${rollId}`}
            className={TOOLBAR_TRIGGER_CLASS}
          />
        }
      >
        <span className="truncate">
          {effectiveResolution === '4k'
            ? '4K'
            : (effectiveResolution ?? '—')}
        </span>
        <CaretDown className="size-3.5 shrink-0 opacity-60" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side="top"
        align="start"
        sideOffset={8}
        collisionBoundary={collisionBoundary ?? undefined}
        collisionPadding={8}
        className="min-w-28"
      >
        <DropdownMenuRadioGroup
          value={effectiveResolution ?? ''}
          onValueChange={(value) => onChange({ resolution: value })}
        >
          {resolutionOptions.map(({ value, label }) => {
            const disabled = !capabilities?.resolutions.includes(value)
            return (
              <DropdownMenuRadioItem
                key={value}
                value={value}
                closeOnClick
                disabled={disabled}
                aria-pressed={effectiveResolution === value}
                title={disabled ? t('production.shootSettings.unsupportedResolution') : undefined}
                data-testid={`flow-shoot-resolution-${rollId}-${value}`}
                className="text-xs"
              >
                {label}
              </DropdownMenuRadioItem>
            )
          })}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function ShootStyleGrid({
  heading,
  rollId,
  settings,
  onChange,
  artStyles,
  inherited,
}: ShootSettingsControlProps & { heading: ReactNode; artStyles: readonly ArtStyle[]; inherited: boolean }) {
  const { t, i18n } = useTranslation()
  const activeStyle = settings.artStyle ?? ''
  const activePreset = findArtStyle(artStyles, activeStyle)
  const noStyle = t('production.shootSettings.styles.none.name')
  const presets = artStyles.filter(({ archived }) => !archived).map((style) => {
    const { id, description, film } = style
    const seed = BUILT_IN_ART_STYLES.find((builtin) => builtin.id === id)
    return {
      id,
      name: artStyleDisplayName(style, i18n.language),
      description: seed?.description === description ? t(`production.shootSettings.styles.${id}.description`, { defaultValue: description }) : description,
      film: seed?.film === film ? t(`production.shootSettings.styles.${id}.film`, { defaultValue: film }) : film,
      imageUrl: artStyleImageUrl(style.referenceImage),
    }
  })
  const showSavedStyle = activeStyle !== '' && (!activePreset || activePreset.archived)
  return (
    <div className="@container flex min-h-0 min-w-0 flex-col">
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border/60 px-4 py-2.5">
        <div className="min-w-0">
          {heading}
          {showSavedStyle && (
            <span className="mt-0.5 block truncate text-xs text-muted-foreground">
              {t('production.shootSettings.currentStyle', {
                style: activePreset ? artStyleDisplayName(activePreset, i18n.language) : activeStyle,
              })}
            </span>
          )}
        </div>
        <div className="flex shrink-0 gap-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-pressed={inherited}
            className="rounded-full text-xs text-muted-foreground aria-pressed:bg-fill-selected aria-pressed:text-foreground"
            onClick={() => onChange({ artStyle: undefined })}
          >
            {t('artStyles:inherit')}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-pressed={!inherited && activeStyle === ''}
            title={t('production.shootSettings.styles.none.description')}
            data-testid={`flow-shoot-style-${rollId}-${noStyle}`}
            className="rounded-full text-xs text-muted-foreground aria-pressed:bg-fill-selected aria-pressed:text-foreground"
            onClick={() => onChange({ artStyle: '' })}
          >
            <Prohibit aria-hidden="true" />
            {noStyle}
          </Button>
        </div>
      </div>
      <div className="grid min-h-0 auto-rows-max grid-cols-2 gap-3 overflow-y-auto overscroll-contain scroll-p-3 p-3 @min-[40rem]:grid-cols-3">
        {presets.map(({ id, name, description, film, imageUrl }) => {
          const selected = activePreset?.id === id
          return (
            <button
              key={id}
              type="button"
              aria-pressed={selected}
              data-testid={`flow-shoot-style-${rollId}-${name}`}
              className="flex min-w-0 flex-col overflow-hidden rounded-lg border border-border/60 bg-card text-left text-card-foreground outline-none transition-colors duration-150 hover:border-foreground/40 hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-ring aria-pressed:border-outline-active aria-pressed:bg-fill-selected aria-pressed:ring-1 aria-pressed:ring-outline-active motion-reduce:transition-none"
              onClick={() => onChange({ artStyle: id })}
            >
              <span className="relative block w-full bg-muted">
                {imageUrl ? <img
                  alt=""
                  src={imageUrl}
                  width={640}
                  height={360}
                  decoding="async"
                  draggable={false}
                  data-testid={`flow-style-thumb-${rollId}-${name}`}
                  className="aspect-video h-auto w-full object-cover"
                /> : (
                  <span className="flex aspect-video items-center justify-center text-muted-foreground" aria-hidden="true">
                    <Palette className="size-5" />
                  </span>
                )}
                <span className="absolute inset-x-0 bottom-0 block bg-linear-to-t from-black/85 via-black/65 via-55% to-transparent px-3 pt-6 pb-2.5 text-sm leading-tight font-semibold text-white text-shadow-sm">
                  {name}
                </span>
                {selected && (
                  <span className="absolute top-2 right-2 flex size-5 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-sm ring-1 ring-primary-foreground/50">
                    <Check aria-hidden="true" weight="bold" className="size-3" />
                  </span>
                )}
              </span>
              {(description || film) && (
                <span className="flex w-full flex-col gap-1 px-3 py-2.5 leading-snug">
                  {description && <span className="text-xs text-card-foreground/85">{description}</span>}
                  {film && <span className="text-[11px] text-muted-foreground">
                    {t('production.shootSettings.filmReference', { film })}
                  </span>}
                </span>
              )}
            </button>
          )
        })}
      </div>
    </div>
  )
}

export function ShootGenerationSettings({
  rollId,
  settings,
  provider,
  onChange,
}: ShootSettingsControlProps & { provider: VideoGenProviderDto | undefined }) {
  const { t } = useTranslation()
  const { standardMode, proMode, selectedMode, capabilities, effectiveAspectRatio, effectiveResolution, resolutionOptions } =
    resolveShootProviderSettings(settings, provider)

  return (
    <div className="flex flex-col gap-3">
      <section>
        <h4 className="mb-1.5 text-[11px] text-muted-foreground">{t('production.shootSettings.aspectRatioHeading')}</h4>
        <div className="grid grid-cols-3 gap-1.5">
          {ASPECT_RATIOS.map(({ value, direction, Icon }) => {
            const disabled = !aspectRatioSupported(capabilities, value)
            return (
              <button
                key={value}
                type="button"
                disabled={disabled}
                aria-label={`${t(ASPECT_DIRECTION_LABEL_KEYS[direction]!)} ${value}`}
                aria-pressed={effectiveAspectRatio === value}
                title={disabled ? t('production.shootSettings.unsupportedAspect') : undefined}
                data-testid={`flow-shoot-aspect-${rollId}-${value}`}
                className={cn(
                  'flex items-center justify-center gap-1.5 rounded-md border px-2 py-1.5 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-35',
                  effectiveAspectRatio === value
                    ? 'border-primary bg-primary/10 text-primary'
                    : 'border-border/60 hover:bg-muted/50',
                )}
                onClick={() => onChange({ aspectRatio: value })}
              >
                <Icon className="size-3.5" />
                {value}
              </button>
            )
          })}
        </div>
      </section>
      <section>
        <h4 className="mb-1.5 text-[11px] text-muted-foreground">{t('production.shootSettings.resolutionHeading')}</h4>
        <div className="grid grid-cols-3 gap-1.5">
          {resolutionOptions.map(({ value, label }) => {
            const disabled = !capabilities?.resolutions.includes(value)
            return (
              <button
                key={value}
                type="button"
                disabled={disabled}
                aria-pressed={effectiveResolution === value}
                title={disabled ? t('production.shootSettings.unsupportedResolution') : undefined}
                data-testid={`flow-shoot-resolution-${rollId}-${value}`}
                className={cn(
                  'rounded-md border px-2 py-1.5 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-35',
                  effectiveResolution === value
                    ? 'border-primary bg-primary/10 text-primary'
                    : 'border-border/60 hover:bg-muted/50',
                )}
                onClick={() => onChange({ resolution: value })}
              >
                {label}
              </button>
            )
          })}
        </div>
      </section>
      <section>
        <h4 className="mb-1.5 text-[11px] text-muted-foreground">{t('production.shootSettings.modelHeading')}</h4>
        <div className="flex flex-col gap-1.5">
          {[standardMode, proMode].map((mode) => {
            if (!mode) return null
            const selected = selectedMode?.id === mode.id
            return (
              <button
                key={mode.id}
                type="button"
                disabled={!mode.available}
                aria-pressed={selected}
                data-testid={`flow-shoot-model-${rollId}-${mode.id}`}
                className={cn(
                  'flex items-start gap-2 rounded-md border px-2.5 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50',
                  selected ? 'border-primary bg-primary/10' : 'border-border/60 hover:bg-muted/50',
                )}
                onClick={() => {
                  if (mode.model) onChange({ model: mode.model })
                  else onChange({ productionLevel: mode.id === 'pro' ? 'ultra' : 'classic' })
                }}
              >
                <span
                  className={cn(
                    'mt-1 size-2.5 shrink-0 rounded-full border',
                    selected ? 'border-primary bg-primary' : 'border-muted-foreground/50',
                  )}
                />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center justify-between gap-2 text-xs font-medium">
                    {mode.model ??
                      (mode.id === 'pro'
                        ? t('production.shootSettings.proModelFallback')
                        : t('production.shootSettings.providerDefaultModel'))}
                    {!mode.available && (
                      <span className="text-[10px] font-normal text-muted-foreground">{t('production.shootSettings.notConfigured')}</span>
                    )}
                  </span>
                  <span className="mt-0.5 block text-[10px] text-muted-foreground">{mode.label}</span>
                </span>
              </button>
            )
          })}
        </div>
      </section>
    </div>
  )
}
