import {
  CONVERTIBLE_BLOCK_TYPES,
  blockTypeLabel,
  useScriptLanguage,
} from '@dreamloom/script-react'
import type { ConvertibleBlockType, FormatPanelProps } from '@dreamloom/script-react'
import {
  ArrowsClockwise as RewriteIcon,
  Copy as CopyIcon,
  PencilLine as PencilLineIcon,
  TextAa as TextAaIcon,
  Trash as TrashIcon,
} from '@phosphor-icons/react'
import { requestAgentPrompt } from '@/agent/prompt-request.js'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { FORMAT_ICONS } from './script-format-icons.js'

export function ScriptFormatPanel({
  blockId,
  blockText,
  availableBlockTypes,
  current,
  convert,
  remove,
  open,
  anchor,
  onOpenChange,
}: FormatPanelProps) {
  // Re-render on script-language switches so block labels resolve fresh.
  useScriptLanguage()
  const available = new Set<ConvertibleBlockType>(availableBlockTypes ?? CONVERTIBLE_BLOCK_TYPES)
  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger
        render={
          <button
            type="button"
            tabIndex={-1}
            aria-hidden="true"
            className="pointer-events-none fixed size-px"
            style={{ left: anchor.left, top: anchor.top + anchor.height }}
          />
        }
      />
      <DropdownMenuContent align="start" className="w-48" finalFocus={false}>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger className="gap-2.5">
            <TextAaIcon aria-hidden="true" />
            更改块类型
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <DropdownMenuRadioGroup value={current ?? ''}>
              {CONVERTIBLE_BLOCK_TYPES.map((type) => {
                const Icon = FORMAT_ICONS[type]
                const enabled = available.has(type)
                return (
                  <DropdownMenuRadioItem
                    key={type}
                    value={type}
                    closeOnClick
                    disabled={!enabled}
                    className="gap-2.5"
                    data-testid={`dl-format-panel-${type}`}
                    data-selected={current === type ? '' : undefined}
                    onClick={() => {
                      if (enabled) convert(type)
                    }}
                  >
                    <Icon aria-hidden="true" className="size-4" />
                    {blockTypeLabel(type)}
                  </DropdownMenuRadioItem>
                )
              })}
            </DropdownMenuRadioGroup>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuItem
          className="gap-2.5"
          onClick={() => {
            void navigator.clipboard?.writeText(blockText)
            onOpenChange(false)
          }}
        >
          <CopyIcon aria-hidden="true" />
          复制
        </DropdownMenuItem>
        <DropdownMenuItem
          className="gap-2.5"
          onClick={() => {
            requestAgentPrompt({
              text: `请改写以下剧本块，保留其核心信息，并直接给出改写版本：\n\n${blockText}`,
              data: { blockType: current, blockId },
            })
            onOpenChange(false)
          }}
        >
          <RewriteIcon aria-hidden="true" />
          改写
        </DropdownMenuItem>
        <DropdownMenuItem
          className="gap-2.5"
          onClick={() => {
            requestAgentPrompt({
              text: `请在剧本中编辑以下选中的块。先理解上下文，再按我的后续指示修改：\n\n${blockText}`,
              data: { blockType: current, blockId },
            })
            onOpenChange(false)
          }}
        >
          <PencilLineIcon aria-hidden="true" />
          用 AI 编辑
        </DropdownMenuItem>
        <DropdownMenuItem
          className="gap-2.5 focus:bg-destructive/10! focus:text-destructive! focus:**:text-destructive! data-highlighted:bg-destructive/10! data-highlighted:text-destructive! data-highlighted:**:text-destructive!"
          onClick={remove}
        >
          <TrashIcon aria-hidden="true" />
          删除
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
