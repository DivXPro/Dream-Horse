import {
  CONVERTIBLE_BLOCK_TYPES,
  blockTypeLabel,
  useScriptLanguage,
} from '@dreamloom/script-react'
import type { FormatPanelProps } from '@dreamloom/script-react'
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
  current,
  convert,
  remove,
  open,
  anchor,
  onOpenChange,
}: FormatPanelProps) {
  // Re-render on script-language switches so block labels resolve fresh.
  useScriptLanguage()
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
          <DropdownMenuSubTrigger>更改块类型</DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <DropdownMenuRadioGroup value={current ?? ''}>
              {CONVERTIBLE_BLOCK_TYPES.map((type) => {
                const Icon = FORMAT_ICONS[type]
                return (
                  <DropdownMenuRadioItem
                    key={type}
                    value={type}
                    closeOnClick
                    className="gap-2.5"
                    data-testid={`dl-format-panel-${type}`}
                    data-selected={current === type ? '' : undefined}
                    onClick={() => convert(type)}
                  >
                    <Icon aria-hidden="true" className="size-4" />
                    {blockTypeLabel(type)}
                  </DropdownMenuRadioItem>
                )
              })}
            </DropdownMenuRadioGroup>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuItem onClick={() => {
          void navigator.clipboard?.writeText(blockText)
          onOpenChange(false)
        }}>复制</DropdownMenuItem>
        <DropdownMenuItem onClick={remove}>删除</DropdownMenuItem>
        <DropdownMenuItem onClick={() => {
          requestAgentPrompt({
            text: `请改写以下剧本块，保留其核心信息，并直接给出改写版本：\n\n${blockText}`,
            data: { blockType: current, blockId },
          })
          onOpenChange(false)
        }}>改写</DropdownMenuItem>
        <DropdownMenuItem onClick={() => {
          requestAgentPrompt({
            text: `请在剧本中编辑以下选中的块。先理解上下文，再按我的后续指示修改：\n\n${blockText}`,
            data: { blockType: current, blockId },
          })
          onOpenChange(false)
        }}>用 AI 编辑</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
