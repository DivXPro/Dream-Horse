import { useId, type ReactElement, type ReactNode } from 'react'
import { Combobox } from '@base-ui/react/combobox'
import { CaretDown, Check, MagnifyingGlass, SlidersHorizontal } from '@phosphor-icons/react'
import type { ImageModelSelection } from '@dreamloom/script-core'
import { useTranslation } from '@/i18n'
import { ProviderLogo } from '@/components/ProviderLogo.js'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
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
  type ImageModelOption,
} from '../imagegen/model-selection.js'

function providerLabel(provider: ImageGenProviderDto): string {
  return provider.label ?? provider.supplier?.label ?? provider.id
}

function modelLabel(option: ImageModelOption): string {
  return option.model?.label ?? option.modelId
}

function ImageModelPicker({ options, selected, onSelect, collisionBoundary, trigger, children }: {
  options: ImageModelOption[]
  selected: ImageModelOption | null
  onSelect(option: ImageModelOption): void
  collisionBoundary?: HTMLElement | null | undefined
  trigger: ReactElement
  children: ReactNode
}) {
  const { t } = useTranslation()
  const searchLabel = t('settings.customProviderProbe.search')
  return (
    <Combobox.Root<ImageModelOption>
      items={options}
      value={selected}
      itemToStringLabel={modelLabel}
      itemToStringValue={(option) => option.value}
      isItemEqualToValue={(option, value) => option.value === value.value}
      filter={(option, query) => (
        [modelLabel(option), option.modelId, providerLabel(option.provider)].some(
          (label) => label.toLowerCase().includes(query.trim().toLowerCase()),
        )
      )}
      onValueChange={(option) => { if (option) onSelect(option) }}
    >
      <Combobox.Trigger render={trigger}>{children}</Combobox.Trigger>
      <Combobox.Portal>
        <Combobox.Positioner
          side="top"
          align="end"
          sideOffset={8}
          collisionBoundary={collisionBoundary ?? undefined}
          collisionPadding={8}
          className="z-[70] w-80 max-w-(--available-width)"
        >
          <Combobox.Popup className="dark flex max-h-(--available-height) flex-col overflow-hidden rounded-2xl border border-border bg-popover text-popover-foreground shadow-xl outline-none">
            <div className="flex shrink-0 items-center gap-2 border-b border-border px-3.5 focus-within:border-ring">
              <MagnifyingGlass aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              <Combobox.Input
                aria-label={searchLabel}
                placeholder={searchLabel}
                autoComplete="off"
                spellCheck={false}
                className="h-10 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
              />
            </div>
            <Combobox.Empty className="px-3.5 py-3 text-sm text-muted-foreground empty:hidden">
              {t('settings.customProviderProbe.noMatches')}
            </Combobox.Empty>
            <Combobox.List className="min-h-0 overflow-y-auto overscroll-contain p-1.5 [scrollbar-width:thin] empty:hidden">
              {(option: ImageModelOption) => {
                const capabilities = option.model?.capabilities ?? option.provider.capabilities
                const referenceLimit = capabilities.maxReferences > 0
                  ? t('production.nodes.referenceLimit', { count: capabilities.maxReferences })
                  : undefined
                const details = [providerLabel(option.provider), referenceLimit].filter(Boolean).join(' · ')
                return (
                  <Combobox.Item
                    key={option.value}
                    value={option}
                    aria-label={modelLabel(option)}
                    aria-description={details}
                    className="flex cursor-default items-center gap-2.5 rounded-xl p-2 data-highlighted:bg-muted data-selected:bg-muted/65"
                  >
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted">
                      <ProviderLogo id={option.provider.supplier?.id ?? option.provider.id} />
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="text-sm font-medium [overflow-wrap:anywhere]">{modelLabel(option)}</span>
                      <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{details}</span>
                    </span>
                    <span className="flex size-4 shrink-0 items-center justify-center">
                      <Combobox.ItemIndicator render={<Check aria-hidden className="size-4 text-accent-action" weight="bold" />} />
                    </span>
                  </Combobox.Item>
                )
              }}
            </Combobox.List>
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  )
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
  searchable = false,
  advancedAction,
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
  searchable?: boolean
  advancedAction?: { onSelect(): void; disabled: boolean }
}) {
  const { t } = useTranslation()
  const warningId = useId()
  const resolved = resolveImageModel(providers, defaultProvider, selection)
  const options = imageModelOptions(providers)
  const unavailable = resolved.explicit && !resolved.available
  if (options.length === 0 && !unavailable && !advancedAction) return null
  const select = (option: ImageModelOption) => onChange({ provider: option.provider.id, model: option.modelId })
  const trigger = (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      disabled={disabled || (options.length === 0 && !advancedAction)}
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
        searchable && 'gap-1.5 rounded-lg',
        searchable && !unavailable && 'border-transparent bg-muted/55 text-foreground',
      )}
    />
  )
  const triggerContent = (
    <>
      <ProviderLogo id={resolved.provider?.supplier?.id ?? resolved.provider?.id ?? selection?.provider} />
      {showModelName && <span className="truncate">{resolved.model?.label ?? resolved.modelId}</span>}
      <CaretDown aria-hidden className="size-3 shrink-0 opacity-60" />
    </>
  )
  const groups = providers.flatMap((provider) => {
    const providerOptions = options.filter((option) => option.provider.id === provider.id)
    return providerOptions.length > 0 ? [{ provider, options: providerOptions }] : []
  })
  return (
    <span className={cn('inline-flex min-w-0 max-w-44 flex-col items-start gap-1', className)}>
      {searchable ? (
        <ImageModelPicker
          options={options}
          selected={options.find((option) => option.value === resolved.value) ?? null}
          onSelect={select}
          collisionBoundary={collisionBoundary}
          trigger={trigger}
        >
          {triggerContent}
        </ImageModelPicker>
      ) : (
        <DropdownMenu>
          <DropdownMenuTrigger render={trigger}>{triggerContent}</DropdownMenuTrigger>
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
                if (option) select(option)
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
            {advancedAction && (
              <>
                {groups.length > 0 && <div role="separator" className="-mx-1 my-1 h-px bg-border" />}
                <DropdownMenuItem disabled={advancedAction.disabled} onClick={advancedAction.onSelect}>
                  <SlidersHorizontal />
                  {t('entity.cardGrid.advancedImage')}
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {unavailable && (
        <span id={warningId} className="px-1 text-[10px] text-destructive">
          {t('agent.chat.modelUnavailable')}
        </span>
      )}
    </span>
  )
}
