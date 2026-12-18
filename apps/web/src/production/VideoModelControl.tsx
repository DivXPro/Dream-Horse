import { CaretDown } from '@phosphor-icons/react'
import { ProviderLogo } from '@/components/ProviderLogo.js'
import { defaultVideoDialogModel, videoDialogModelOptions } from '@/components/VideoGenDialog.js'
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
import { useTranslation } from '@/i18n'
import { cn } from '@/lib/utils'
import type { VideoGenProviderDto } from '@/videogen/api.js'

type VideoModelOption = ReturnType<typeof videoDialogModelOptions>[number]

function providerLabel(provider: VideoGenProviderDto): string {
  return provider.label ?? provider.id
}

function selectedProviderId(selection: string | undefined): string | undefined {
  if (!selection) return undefined
  try {
    const [provider] = JSON.parse(selection) as unknown[]
    return typeof provider === 'string' ? provider : undefined
  } catch {
    return undefined
  }
}

function optionLabel(option: VideoModelOption, fallback: string): string {
  return option.label ?? fallback
}

export function VideoModelControl({
  providers,
  defaultProvider,
  selection,
  onChange,
  disabled = false,
  collisionBoundary,
  testId,
  className,
  showModelName = false,
}: {
  providers: readonly VideoGenProviderDto[]
  defaultProvider: string | null
  selection: string | undefined
  onChange(value: string): void
  disabled?: boolean
  collisionBoundary?: HTMLElement | null
  testId?: string
  className?: string
  showModelName?: boolean
}) {
  const { t } = useTranslation()
  const options = videoDialogModelOptions(providers)
  const defaultOption = defaultVideoDialogModel(providers, defaultProvider, options)
  const explicitSelection = selection !== undefined && selection !== ''
  const selected = explicitSelection
    ? options.find((option) => option.value === selection)
    : defaultOption
  const unavailable = explicitSelection && !selected
  if (options.length === 0 && !unavailable) return null

  const displayLabel = selected
    ? optionLabel(selected, providerLabel(selected.provider))
    : t('agent.chat.modelUnavailable')
  const trigger = (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      disabled={disabled || options.length === 0}
      aria-label={t('agent.chat.chooseModel')}
      aria-description={selected ? displayLabel : undefined}
      aria-invalid={unavailable || undefined}
      title={unavailable ? t('agent.chat.modelUnavailable') : displayLabel}
      data-testid={testId}
      className={cn(
        'h-7 gap-1.5 rounded-full border px-2 text-[13px] font-medium',
        unavailable
          ? 'border-destructive/45 text-destructive'
          : 'border-border/55 bg-background/45 text-muted-foreground hover:bg-muted! hover:text-foreground!',
      )}
    />
  )
  const groups = providers.flatMap((provider) => {
    const providerOptions = options.filter((option) => option.provider.id === provider.id)
    return providerOptions.length > 0 ? [{ provider, options: providerOptions }] : []
  })

  return (
    <span className={cn('inline-flex min-w-0 max-w-44 items-center', className)}>
      <DropdownMenu>
        <DropdownMenuTrigger render={trigger}>
          <ProviderLogo id={selected?.provider.id ?? selectedProviderId(selection)} />
          {showModelName && <span className="max-w-28 truncate">{displayLabel}</span>}
          <CaretDown aria-hidden className="size-3 shrink-0 opacity-60" />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          sideOffset={8}
          collisionBoundary={collisionBoundary ?? undefined}
          collisionPadding={8}
          className="w-64 max-w-(--available-width)"
        >
          <DropdownMenuRadioGroup
            value={selected?.value ?? ''}
            onValueChange={(value) => {
              const option = options.find((item) => item.value === value)
              if (option) onChange(option.value)
            }}
          >
            {groups.map(({ provider, options: providerOptions }) => (
              <DropdownMenuGroup key={provider.id}>
                <DropdownMenuLabel>{providerLabel(provider)}</DropdownMenuLabel>
                {providerOptions.map((option) => (
                  <DropdownMenuRadioItem
                    key={option.value}
                    value={option.value}
                    closeOnClick
                    className="gap-2 text-xs"
                  >
                    <ProviderLogo id={provider.id} />
                    <span className="min-w-0 flex-1 font-medium [overflow-wrap:anywhere]">
                      {optionLabel(option, t('production.shootSettings.providerDefaultModel'))}
                    </span>
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuGroup>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  )
}
