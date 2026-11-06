import { Check, RectangleHorizontal, RectangleVertical, Square } from 'lucide-react'
import type { ProductionSettings } from '@dreamloom/script-core'
import { cn } from '@/lib/utils'
import type {
  VideoGenCapabilitiesDto,
  VideoGenModelModeDto,
  VideoGenProviderDto,
} from '../videogen/api.js'

export type ShootSettingsPatch = Partial<
  Pick<ProductionSettings, 'artStyle' | 'aspectRatio' | 'resolution' | 'productionLevel'>
>

type ShootSettingsControlProps = {
  rollId: string
  settings: ProductionSettings
  onChange(patch: ShootSettingsPatch): void
}

/** 美术风格预设(影片级);空串表示本卷显式选择「无风格」。 */
const ART_STYLE_PRESETS = [
  { name: '无风格', description: '不附加风格，保留原始画面' },
  { name: '黑色电影', description: '高对比光影与冷峻氛围' },
  { name: '复古胶片', description: '柔和颗粒与怀旧色彩' },
  { name: '日系清新', description: '明亮通透与自然空气感' },
  { name: '写实电影', description: '自然质感与克制电影光' },
  { name: '赛璐珞动画', description: '平涂上色与清晰手绘轮廓' },
] as const

const RESOLUTIONS = [
  { value: '720p', label: '720p' },
  { value: '1080p', label: '1080p' },
  { value: '4k', label: '4K' },
] as const

/** 画幅固定展示;是否可选完全由所选模型模式的 capabilities 决定。 */
const ASPECT_RATIOS = [
  { value: '16:9', direction: '横屏', Icon: RectangleHorizontal },
  { value: '9:16', direction: '竖屏', Icon: RectangleVertical },
  { value: '1:1', direction: '方形', Icon: Square },
  { value: '4:3', direction: '横屏', Icon: RectangleHorizontal },
  { value: '3:4', direction: '竖屏', Icon: RectangleVertical },
  { value: 'adaptive', direction: '自适应', Icon: RectangleHorizontal },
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
} {
  const standardMode = provider?.modelModes.find((mode) => mode.id === 'standard')
  const proMode = provider?.modelModes.find((mode) => mode.id === 'pro')
  const selectedMode =
    settings.productionLevel === 'ultra' && proMode?.available === true ? proMode : standardMode
  const capabilities = selectedMode?.capabilities ?? provider?.capabilities
  return {
    standardMode,
    proMode,
    selectedMode,
    capabilities,
    capabilitiesReady: capabilities !== undefined,
    effectiveAspectRatio:
      settings.aspectRatio !== undefined && aspectRatioSupported(capabilities, settings.aspectRatio)
        ? settings.aspectRatio
        : undefined,
    effectiveResolution:
      settings.resolution !== undefined && capabilities?.resolutions.includes(settings.resolution)
        ? settings.resolution
        : undefined,
  }
}

export function ShootStyleGrid({ rollId, settings, onChange }: ShootSettingsControlProps) {
  return (
    <div className="grid grid-cols-2 gap-2.5">
      {ART_STYLE_PRESETS.map((preset) => {
        const selected =
          preset.name === '无风格'
            ? settings.artStyle === undefined || settings.artStyle === ''
            : settings.artStyle === preset.name
        return (
          <button
            key={preset.name}
            type="button"
            aria-pressed={selected}
            data-testid={`flow-shoot-style-${rollId}-${preset.name}`}
            className={cn(
              'relative aspect-video overflow-hidden rounded-lg border bg-muted text-left outline-none transition-colors hover:border-primary/50 focus-visible:ring-2 focus-visible:ring-ring/50',
              selected ? 'border-primary ring-1 ring-primary/30' : 'border-border/60',
            )}
            onClick={() => onChange({ artStyle: preset.name === '无风格' ? '' : preset.name })}
          >
            <span
              data-testid={`flow-style-thumb-${rollId}-${preset.name}`}
              aria-hidden="true"
              className="absolute inset-0 block bg-muted/60"
            />
            <span
              data-testid={`flow-style-overlay-${rollId}-${preset.name}`}
              className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/45 to-transparent px-3 pb-2.5 pt-8 text-white"
            >
              <span className="block text-sm font-medium">{preset.name}</span>
              <span className="mt-0.5 block text-[11px] leading-snug text-white/75">
                {preset.description}
              </span>
            </span>
            {selected && (
              <Check className="absolute right-2 top-2 size-4 rounded-full bg-primary p-0.5 text-primary-foreground" />
            )}
          </button>
        )
      })}
    </div>
  )
}

export function ShootGenerationSettings({
  rollId,
  settings,
  provider,
  onChange,
}: ShootSettingsControlProps & { provider: VideoGenProviderDto | undefined }) {
  const { standardMode, proMode, selectedMode, capabilities, effectiveAspectRatio, effectiveResolution } =
    resolveShootProviderSettings(settings, provider)

  return (
    <div className="flex flex-col gap-3">
      <section>
        <h4 className="mb-1.5 text-[11px] text-muted-foreground">画幅比例</h4>
        <div className="grid grid-cols-3 gap-1.5">
          {ASPECT_RATIOS.map(({ value, direction, Icon }) => {
            const disabled = !aspectRatioSupported(capabilities, value)
            return (
              <button
                key={value}
                type="button"
                disabled={disabled}
                aria-label={`${direction} ${value}`}
                aria-pressed={effectiveAspectRatio === value}
                title={disabled ? '所选模型不支持此画幅' : undefined}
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
        <h4 className="mb-1.5 text-[11px] text-muted-foreground">分辨率</h4>
        <div className="grid grid-cols-3 gap-1.5">
          {RESOLUTIONS.map(({ value, label }) => {
            const disabled = !capabilities?.resolutions.includes(value)
            return (
              <button
                key={value}
                type="button"
                disabled={disabled}
                aria-pressed={effectiveResolution === value}
                title={disabled ? '所选模型不支持此分辨率' : undefined}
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
        <h4 className="mb-1.5 text-[11px] text-muted-foreground">模型模式</h4>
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
                onClick={() => onChange({ productionLevel: mode.id === 'pro' ? 'ultra' : 'classic' })}
              >
                <span
                  className={cn(
                    'mt-1 size-2.5 shrink-0 rounded-full border',
                    selected ? 'border-primary bg-primary' : 'border-muted-foreground/50',
                  )}
                />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center justify-between gap-2 text-xs font-medium">
                    {mode.label}
                    {!mode.available && (
                      <span className="text-[10px] font-normal text-muted-foreground">未配置</span>
                    )}
                  </span>
                  <span className="mt-0.5 block break-all text-[10px] text-muted-foreground">
                    {mode.model ?? (mode.id === 'pro' ? '未配置 Pro 模型' : 'Provider 默认模型')}
                  </span>
                </span>
              </button>
            )
          })}
        </div>
      </section>
    </div>
  )
}
