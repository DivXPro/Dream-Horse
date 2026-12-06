import { useId } from 'react'
import { CaretDown } from '@phosphor-icons/react'
import type { ImageModelSelection } from '@dreamloom/script-core'
import { useTranslation } from '@/i18n'
import { ProviderLogo } from '@/components/ProviderLogo.js'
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
import { cn } from '@/lib/utils'
import type { ImageGenProviderDto } from '../imagegen/api.js'
import {
  imageModelOptions,
  resolveImageModel,
} from '../imagegen/model-selection.js'

function providerLabel(provider: ImageGenProviderDto): string {
  return provider.label ?? provider.supplier?.label ?? provider.id
}

/** Enabled image models grouped by provider; stale explicit choices stay visible and block generation. */
export function ImageModelControl({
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
  providers: readonly ImageGenProviderDto[]
  defaultProvider: string | null
  selection: ImageModelSelection | undefined
  onChange(selection: ImageModelSelection): void
  disabled?: boolean
  collisionBoundary?: HTMLElement | null
  testId?: string
  className?: string
  showModelName?: boolean
}) {
  const { t } = useTranslation()
  const warningId = useId()
  const resolved = resolveImageModel(providers, defaultProvider, selection)
  const options = imageModelOptions(providers)
  const unavailable = resolved.explicit && !resolved.available
  if (options.length === 0 && !unavailable) return null
  const groups = providers.flatMap((provider) => {
    const providerOptions = options.filter((option) => option.provider.id === provider.id)
    return providerOptions.length > 0 ? [{ provider, options: providerOptions }] : []
  })
  return (
    <span className={cn('inline-flex min-w-0 max-w-44 flex-col items-start gap-1', className)}>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={disabled || options.length === 0}
              aria-label={t('agent.chat.chooseModel')}
              aria-description={resolved.available ? resolved.model?.label ?? resolved.modelId ?? undefined : undefined}
              aria-describedby={unavailable ? warningId : undefined}
              aria-invalid={unavailable || undefined}
              data-testid={testId}
              className={cn(
                'h-7 gap-1 rounded-full border px-2',
                unavailable
                  ? 'border-destructive/45 text-destructive'
                  : 'border-border/55 bg-background/45 text-muted-foreground hover:bg-muted! hover:text-foreground!',
              )}
            />
          }
        >
          <ProviderLogo id={resolved.provider?.id ?? selection?.provider} />
          {showModelName && <span className="truncate">{resolved.model?.label ?? resolved.modelId}</span>}
          <CaretDown aria-hidden="true" className="size-3 shrink-0 opacity-60" />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          sideOffset={8}
          collisionBoundary={collisionBoundary ?? undefined}
          collisionPadding={8}
          className="w-64 max-w-(--available-width)"
        >
          <DropdownMenuRadioGroup
            value={resolved.value ?? ''}
            onValueChange={(value) => {
              const option = options.find((item) => item.value === value)
              if (!option) return
              onChange({ provider: option.provider.id, model: option.modelId })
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
                      {option.model?.label ?? option.modelId}
                    </span>
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuGroup>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      {unavailable && (
        <span id={warningId} className="px-1 text-[10px] text-destructive">
          {t('agent.chat.modelUnavailable')}
        </span>
      )}
    </span>
  )
}
