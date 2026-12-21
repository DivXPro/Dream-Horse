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
import {
  artStyleDisplayName,
  BUILT_IN_ART_STYLES,
  findArtStyle,
  ROLL_MAX_SEC,
} from '@dreamloom/script-core'
import type { ArtStyle, InteractiveAspectRatio, ProductionSettings } from '@dreamloom/script-core'
import { cn } from '@/lib/utils'
import { useTranslation } from '@/i18n'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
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
  Pick<ProductionSettings, 'artStyle' | 'aspectRatio' | 'resolution' | 'provider' | 'model' | 'productionLevel'>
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

type ShootModelMode = Omit<VideoGenModelModeDto, 'id' | 'label'> & { id: string; label: string }

function shootModelModes(provider: VideoGenProviderDto | undefined): ShootModelMode[] {
  return provider?.models?.filter((model) => !model.capabilities.minReferenceVideos)
    .map((model) => ({ ...model, model: model.id, available: true })) ?? provider?.modelModes ?? []
}

export function resolveShootProvider(
  settings: ProductionSettings,
  providers: readonly VideoGenProviderDto[],
  defaultProvider: string | null,
) {
  return providers.find((item) => item.id === (settings.provider ?? defaultProvider)) ??
    (settings.provider === undefined ? providers[0] : undefined)
}

function modelPatch(provider: VideoGenProviderDto, mode: ShootModelMode): ShootSettingsPatch {
  const pro = provider.modelModes.find(({ id, available }) => id === 'pro' && available)
  return {
    provider: provider.id,
    model: mode.model ?? undefined,
    productionLevel: mode.id === 'pro' || (mode.model && mode.model === pro?.model) ? 'ultra' : 'classic',
  }
}

function modelTestId(rollId: string, provider: VideoGenProviderDto, mode: ShootModelMode, grouped: boolean) {
  return `flow-shoot-model-${rollId}-${grouped || provider.models ? `${provider.id}-` : ''}${mode.id}`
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
  { value: '768p', label: '768p' },
  { value: '1080p', label: '1080p' },
  { value: '2k', label: '2K' },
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
  fixedAspectRatio?: InteractiveAspectRatio,
): {
  selectedMode: ShootModelMode | undefined
  capabilities: VideoGenCapabilitiesDto | undefined
  capabilitiesReady: boolean
  effectiveAspectRatio: ProductionSettings['aspectRatio']
  effectiveResolution: ProductionSettings['resolution']
  resolutionOptions: Array<(typeof RESOLUTIONS)[number]>
} {
  const modes = shootModelModes(provider)
  const standardMode = modes.find((mode) => provider?.models ? mode.model === provider.defaultModel : mode.id === 'standard') ?? modes[0]
  const legacyPro = provider?.modelModes.find((mode) => mode.id === 'pro' && mode.available)
  const proMode = provider?.models
    ? modes.find((mode) => mode.model === legacyPro?.model)
    : legacyPro
  const defaultMode =
    settings.productionLevel === 'ultra' && proMode?.available === true ? proMode : standardMode
  const savedModel = settings.model
  const aliases = provider?.modelAliases
  const model = savedModel !== undefined && aliases && Object.hasOwn(aliases, savedModel)
    ? aliases[savedModel]
    : savedModel
  const selectedMode = model === undefined
    ? defaultMode
    : modes.find((mode) => mode.available && mode.model === model) ??
      (settings.provider === undefined ? standardMode : undefined)
  const capabilities = selectedMode?.capabilities ?? (modes.length === 0 ? provider?.capabilities : undefined)
  const aspectRatio = fixedAspectRatio ?? settings.aspectRatio ?? '16:9'
  const aspectRatioFallback = fixedAspectRatio === undefined
    ? ASPECT_RATIOS.find(({ value }) => aspectRatioSupported(capabilities, value))?.value
    : undefined
  const resolution = settings.resolution ?? '720p'
  const preferredResolution = resolution === '720p' && capabilities?.resolutions.includes('768p')
    ? '768p'
    : resolution === '1080p' && capabilities?.resolutions.includes('2k')
      ? '2k'
      : resolution
  return {
    selectedMode,
    capabilities,
    capabilitiesReady: capabilities !== undefined,
    effectiveAspectRatio:
      capabilities === undefined || aspectRatioSupported(capabilities, aspectRatio)
        ? aspectRatio
        : aspectRatioFallback,
    effectiveResolution:
      capabilities === undefined || capabilities.resolutions.includes(preferredResolution)
        ? preferredResolution
        : RESOLUTIONS.find(({ value }) => capabilities.resolutions.includes(value))?.value,
    resolutionOptions: RESOLUTIONS.filter(
      ({ value }) => !['480p', '768p', '2k'].includes(value) || capabilities?.resolutions.includes(value),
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

/** 拍摄时长独立成 toolbar selector;自动档把时长还给分镜时长合计。 */
export function ShootDurationControl({
  rollId,
  value,
  automaticValue,
  durationRange,
  durationOptions,
  collisionBoundary,
  onChange,
}: {
  rollId: string
  value: number | undefined
  automaticValue: number
  durationOptions?: readonly number[] | undefined
  durationRange?: readonly [number, number] | undefined
  collisionBoundary?: HTMLElement | undefined
  onChange(value: number | undefined): void
}) {
  const { t } = useTranslation()
  const effective = value ?? automaticValue
  const min = Math.ceil(durationRange?.[0] ?? 1)
  const max = Math.floor(durationRange?.[1] ?? ROLL_MAX_SEC)
  const options = durationOptions ?? Array.from({ length: Math.max(0, max - min + 1) }, (_, index) => min + index)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={t('production.shootSettings.durationHeading')}
            data-testid={`flow-shoot-duration-trigger-${rollId}`}
            className={TOOLBAR_TRIGGER_CLASS}
          />
        }
      >
        <span className="truncate">{effective}s</span>
        <CaretDown className="size-3.5 shrink-0 opacity-60" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side="top"
        align="start"
        sideOffset={8}
        collisionBoundary={collisionBoundary ?? undefined}
        collisionPadding={8}
        className="min-w-32"
      >
        <DropdownMenuRadioGroup
          value={value === undefined ? 'auto' : String(value)}
          onValueChange={(next) => onChange(next === 'auto' ? undefined : Number(next))}
        >
          <DropdownMenuRadioItem
            value="auto"
            closeOnClick
            aria-pressed={value === undefined}
            data-testid={`flow-shoot-duration-${rollId}-auto`}
            className="text-xs"
          >
            {t('production.shootSettings.durationAuto', { duration: automaticValue })}
          </DropdownMenuRadioItem>
          {options.map((seconds) => (
            <DropdownMenuRadioItem
              key={seconds}
              value={String(seconds)}
              closeOnClick
              aria-pressed={value === seconds}
              data-testid={`flow-shoot-duration-${rollId}-${seconds}`}
              className="text-xs tabular-nums"
            >
              {seconds}s
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** 模型独立成一个 toolbar selector,不再和画幅/分辨率挤在设置弹层里。 */
export function ShootModeControl({
  rollId,
  settings,
  provider,
  providers,
  collisionBoundary,
  onChange,
}: ShootToolbarControlProps & { providers: readonly VideoGenProviderDto[] }) {
  const { t } = useTranslation()
  const { selectedMode } = resolveShootProviderSettings(settings, provider)
  const options = providers.flatMap((item) => shootModelModes(item).map((mode) => ({
    provider: item, mode, value: `${item.id}/${mode.id}`,
  })))
  const selectedLabel = (provider?.models ? selectedMode?.label : selectedMode?.model) ?? selectedMode?.label
  const triggerLabel = selectedLabel ?? (settings.provider ? t('production.shootSettings.notConfigured') : t('production.shootSettings.modelHeading'))
  const title = [provider?.label ?? settings.provider, selectedLabel ?? settings.model].filter(Boolean).join(' · ') || triggerLabel
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={options.length === 0}
            aria-label={t('production.shootSettings.modelHeading')}
            title={title}
            data-testid={`flow-shoot-toolbar-model-${rollId}`}
            className={TOOLBAR_TRIGGER_CLASS}
          />
        }
      >
        <span className="truncate">{triggerLabel}</span>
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
        <DropdownMenuRadioGroup
          value={provider && selectedMode ? `${provider.id}/${selectedMode.id}` : ''}
          onValueChange={(value) => {
            const option = options.find((item) => item.value === value)
            if (option?.mode.available) onChange(modelPatch(option.provider, option.mode))
          }}
        >
          {providers.map((item) => (
            <DropdownMenuGroup key={item.id}>
              <DropdownMenuLabel>{item.label ?? item.id}</DropdownMenuLabel>
              {shootModelModes(item).map((mode) => (
                <DropdownMenuRadioItem
                  key={mode.id}
                  value={`${item.id}/${mode.id}`}
                  closeOnClick
                  disabled={!mode.available}
                  aria-pressed={item.id === provider?.id && selectedMode?.id === mode.id}
                  data-testid={modelTestId(rollId, item, mode, providers.length > 1)}
                  className="gap-2 text-xs"
                >
                  <span className="min-w-0 flex-1 truncate font-medium">
                    {item.models ? mode.label : mode.model ??
                      (mode.id === 'pro'
                        ? t('production.shootSettings.proModelFallback')
                        : t('production.shootSettings.providerDefaultModel'))}
                  </span>
                  {!item.models && <span className="text-[10px] text-muted-foreground">{mode.label}</span>}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuGroup>
          ))}
        </DropdownMenuRadioGroup>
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
          {RESOLUTIONS.find(({ value }) => value === effectiveResolution)?.label ?? '—'}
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
  providers,
  fixedAspectRatio,
  onChange,
}: ShootSettingsControlProps & {
  provider: VideoGenProviderDto | undefined
  providers: readonly VideoGenProviderDto[]
  fixedAspectRatio?: InteractiveAspectRatio | undefined
}) {
  const { t } = useTranslation()
  const { selectedMode, capabilities, effectiveAspectRatio, effectiveResolution, resolutionOptions } =
    resolveShootProviderSettings(settings, provider, fixedAspectRatio)

  return (
    <div className="flex flex-col gap-3">
      {fixedAspectRatio === undefined && <section>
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
      </section>}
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
        <div className="flex flex-col gap-2.5">
          {providers.map((item) => (
            <div key={item.id} className="flex flex-col gap-1.5">
              <p className="text-xs font-medium">{item.label ?? item.id}</p>
              {shootModelModes(item).map((mode) => {
                const selected = item.id === provider?.id && selectedMode?.id === mode.id
                return (
                  <button
                    key={mode.id}
                    type="button"
                    disabled={!mode.available}
                    aria-pressed={selected}
                    data-testid={modelTestId(rollId, item, mode, providers.length > 1)}
                    className={cn(
                      'flex items-center gap-2 rounded-md border px-2.5 py-2 text-left text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50',
                      selected ? 'border-primary bg-primary/10' : 'border-border/60 hover:bg-muted/50',
                    )}
                    onClick={() => onChange(modelPatch(item, mode))}
                  >
                    {selected ? <Check className="size-3 shrink-0 text-primary" /> : <span className="size-3 shrink-0" />}
                    <span className="min-w-0 flex-1">
                      {item.models ? mode.label : mode.model ?? t(
                        mode.id === 'pro' ? 'production.shootSettings.proModelFallback' : 'production.shootSettings.providerDefaultModel',
                      )}
                    </span>
                    {!item.models && <span className="text-[10px] text-muted-foreground">
                      {mode.available ? mode.label : t('production.shootSettings.notConfigured')}
                    </span>}
                  </button>
                )
              })}
            </div>
          ))}
        </div>
      </section>
    </div>
  )
}
