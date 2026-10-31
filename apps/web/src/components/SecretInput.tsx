import { useState } from 'react'
import { Eye, EyeOff } from 'lucide-react'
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
}: SecretInputProps) {
  const [visible, setVisible] = useState(false)

  return (
    <div className={cn('relative min-w-0 flex-1', className)}>
      <Input
        type={visible ? 'text' : 'password'}
        autoComplete={autoComplete}
        spellCheck={false}
        value={value}
        placeholder={placeholder}
        className="pr-9"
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
        aria-label={visible ? `隐藏 ${label} API Key` : `显示 ${label} API Key`}
        aria-pressed={visible}
        title={visible ? '隐藏' : '显示'}
        className="absolute inset-y-0 right-0 z-10 flex w-9 cursor-pointer items-center justify-center rounded-r-lg text-muted-foreground transition-colors hover:text-foreground focus-visible:text-foreground focus-visible:outline-none"
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => setVisible((current) => !current)}
      >
        {visible ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
      </button>
    </div>
  )
}
