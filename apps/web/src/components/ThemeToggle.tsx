import { Monitor, Moon, Sun } from '@phosphor-icons/react'
import { useTheme } from 'next-themes'
import { Button } from '@/components/ui/button'
import { useTranslation } from '@/i18n/index.js'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

const MODES = [
  { value: 'light', icon: Sun },
  { value: 'dark', icon: Moon },
  { value: 'system', icon: Monitor },
] as const

/**
 * 全局主题切换(浅色/深色/跟随系统)。next-themes 把选择写到 <html> 的
 * class 与 localStorage;`.dark` 下的 token 覆盖见 app.css。
 */
export function ThemeToggle() {
  const { theme = 'system', setTheme } = useTheme()
  const { t } = useTranslation()
  // 图标反映当前选中的档位(而非 resolvedTheme),「跟随系统」显示 Monitor。
  const Icon = MODES.find((mode) => mode.value === theme)?.icon ?? Monitor
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon"
            aria-label={t('shell.account.theme.toggle')}
            data-testid="theme-toggle"
          />
        }
      >
        <Icon />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" side="right">
        <DropdownMenuRadioGroup value={theme} onValueChange={(value) => setTheme(value)}>
          {MODES.map((mode) => (
            // 主题选择是单发动作,选完即关(Base UI RadioItem 默认不关)。
            <DropdownMenuRadioItem key={mode.value} value={mode.value} closeOnClick>
              <mode.icon />
              {t(`shell.account.theme.${mode.value}`)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
