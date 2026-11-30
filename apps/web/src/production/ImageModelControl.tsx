import { useId } from 'react'
import { CaretDown } from '@phosphor-icons/react'
import type { ImageModelSelection } from '@dreamloom/script-core'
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
}: {
  providers: readonly ImageGenProviderDto[]
  defaultProvider: string | null
  selection: ImageModelSelection | undefined
  onChange(selection: ImageModelSelection): void
  disabled?: boolean
  collisionBoundary?: HTMLElement | null
  testId?: string
  className?: string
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
  const selectedLabel = resolved.available
    ? resolved.model?.label ?? t('production.shootSettings.providerDefaultModel')
    : t('agent.chat.chooseModel')
  const providerName = resolved.provider ? providerLabel(resolved.provider) : selection?.provider
  const title = [providerName, resolved.available ? selectedLabel : resolved.modelId]
    .filter(Boolean)
    .join(' · ')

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
              aria-describedby={unavailable ? warningId : undefined}
              aria-invalid={unavailable || undefined}
              title={title || selectedLabel}
              data-testid={testId}
              className={cn(
                'h-7 max-w-full gap-1.5 rounded-full border px-2.5 text-[12px] font-medium',
                unavailable
                  ? 'border-destructive/45 text-destructive'
                  : 'border-border/55 bg-background/45 text-muted-foreground hover:bg-muted! hover:text-foreground!',
              )}
            />
          }
        >
          <span className="truncate">{selectedLabel}</span>
          <CaretDown className="size-3.5 shrink-0 opacity-60" />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          sideOffset={8}
          collisionBoundary={collisionBoundary ?? undefined}
          collisionPadding={8}
          className="w-64"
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
                    <span className="min-w-0 flex-1 truncate font-medium">
                      {option.model?.label ?? t('production.shootSettings.providerDefaultModel')}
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
