import { useState } from 'react'
import { Eye, EyeOff, Lock } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

export type SecretInputProps = {
  value: string
  onValueChange: (value: string) => void
  placeholder?: string
  /** Used in the visibility button's accessible name. */
  label: string
  className?: string
  autoComplete?: string
  /** Called when Backspace/Delete is pressed while the field is empty. */
  onClearRequest?: () => void
  /** True when the value is a saved-key mask, not a key the user can reveal. */
  masked?: boolean
}

/** Password-style input with an explicit show/hide toggle. */
export function SecretInput({
  value,
  onValueChange,
  placeholder,
  label,
  className,
  autoComplete = 'off',
  onClearRequest,
  masked = false,
}: SecretInputProps) {
  const [visible, setVisible] = useState(false)

  return (
    <div className={cn('flex min-w-0 flex-1 items-center gap-1', className)}>
      <Input
        type={visible ? 'text' : 'password'}
        autoComplete={autoComplete}
        spellCheck={false}
        value={value}
        placeholder={placeholder}
        aria-label={`${label} API Key`}
        className="min-w-0 flex-1"
        onChange={(event) => onValueChange(event.target.value)}
        onKeyDown={(event) => {
          if (value === '' && (event.key === 'Backspace' || event.key === 'Delete')) {
            event.preventDefault()
            onClearRequest?.()
          }
        }}
      />
      <button
        type="button"
        aria-label={
          masked
            ? '已保存的 Key 无法回显'
            : visible
              ? `隐藏 ${label} API Key`
              : `显示 ${label} API Key`
        }
        aria-pressed={visible}
        disabled={masked}
        title={masked ? '已保存的 Key 无法回显，输入新 Key 后可切换显隐' : visible ? '隐藏' : '显示'}
        className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:text-foreground focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-muted-foreground"
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => setVisible((current) => !current)}
      >
        {masked ? (
          <Lock className="size-3.5" />
        ) : visible ? (
          <EyeOff className="size-4" />
        ) : (
          <Eye className="size-4" />
        )}
      </button>
    </div>
  )
}
