import { Languages } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { SUPPORTED_LOCALES, getI18n, useTranslation, type AppLanguage } from './index.js'

const OPTION_LABEL_KEYS: Record<AppLanguage, string> = {
  'zh-CN': 'settings.language.options.zhCN',
  en: 'settings.language.options.en',
}

/**
 * 语言切换(简体中文 / English)。选择经 detector 持久化到
 * localStorage(`dreamloom-language`),刷新后保持。
 */
export function LanguageToggle() {
  const { t, i18n } = useTranslation()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon"
            aria-label={t('aria.changeLanguage')}
            data-testid="language-toggle"
          />
        }
      >
        <Languages />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" side="right">
        <DropdownMenuRadioGroup
          value={i18n.language}
          onValueChange={(value) => void getI18n().changeLanguage(value)}
        >
          {SUPPORTED_LOCALES.map((locale) => (
            // 语言选择是单发动作,选完即关(Base UI RadioItem 默认不关)。
            <DropdownMenuRadioItem key={locale} value={locale} closeOnClick>
              {t(OPTION_LABEL_KEYS[locale])}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
