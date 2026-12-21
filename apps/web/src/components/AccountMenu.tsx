import { Question as CircleHelp, Gauge, Translate as Languages, SignOut as LogOut, Palette, Gear as Settings, Sun, Moon, Monitor, User } from '@phosphor-icons/react'
import { useTheme } from 'next-themes'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useAccount } from '../account/useAccount.js'
import type { AccountInfo } from '../account/api.js'
import { cn } from '@/lib/utils'
import {
  LANGUAGE_FLAGS,
  LANGUAGE_LABELS,
  SUPPORTED_LOCALES,
  getI18n,
  useTranslation,
} from '@/i18n/index.js'

function initialOf(name: string): string {
  return name.trim().slice(0, 1).toUpperCase() || '?'
}

function AccountAvatar({ account, size = 'sm' }: { account: AccountInfo; size?: 'sm' | 'md' }) {
  const className = size === 'md' ? 'size-9 text-sm' : 'size-7 text-xs'
  if (account.user.avatarUrl) {
    return (
      <img
        src={account.user.avatarUrl}
        alt=""
        className={`${className} shrink-0 rounded-full object-cover`}
      />
    )
  }
  const isLocal = account.mode === 'local'
  return (
    <span
      aria-hidden="true"
      className={cn(
        className,
        'flex shrink-0 items-center justify-center rounded-full',
        isLocal
          ? 'bg-sidebar-accent text-sidebar-foreground'
          : 'bg-gradient-to-br from-amber-400 to-rose-500 font-semibold text-white',
      )}
    >
      {isLocal ? <User className={size === 'md' ? 'size-5' : 'size-4'} /> : initialOf(account.user.name)}
    </span>
  )
}

export function AccountMenu({ onOpenSettings }: { onOpenSettings: () => void }) {
  const { account, signOut } = useAccount()
  const { theme = 'system', setTheme } = useTheme()
  const { t, i18n } = useTranslation()
  const billingEnabled = account.features.billing && account.billingUrl !== null
  const helpEnabled = account.helpUrl !== null
  // 本地形态的用户/套餐文案跟随界面语言;云端账号用服务端下发的数据。
  const userName = account.authenticated ? account.user.name : t('account.localUser')
  const planLabel = account.authenticated ? account.plan.label : t('account.localPlan')

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon"
            aria-label={t('shell.account.menuLabel', { name: userName })}
            data-testid="account-menu-trigger"
            className="rounded-full"
          />
        }
      >
        <AccountAvatar account={account} />
      </DropdownMenuTrigger>
      <DropdownMenuContent side="right" align="end" sideOffset={8} className="w-64">
        <DropdownMenuGroup>
          <DropdownMenuLabel className="flex items-center gap-2.5 px-1.5 py-2 text-sm font-normal text-foreground">
            <AccountAvatar account={account} size="md" />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate font-medium">{userName}</span>
              <span className="truncate text-xs text-muted-foreground">
                {planLabel}
              </span>
            </span>
            {account.authenticated && (
              <span className="rounded-full border px-1.5 py-0.5 text-[10px] text-muted-foreground">
                {t('shell.account.signedIn')}
              </span>
            )}
          </DropdownMenuLabel>
        </DropdownMenuGroup>

        <DropdownMenuItem
          disabled={!billingEnabled}
          onClick={() => {
            if (account.billingUrl) window.open(account.billingUrl, '_blank', 'noopener,noreferrer')
          }}
        >
          <Gauge />
          {t('shell.account.usage')}
          <DropdownMenuShortcut>{account.usage?.detail ?? t('account.localPlan')}</DropdownMenuShortcut>
        </DropdownMenuItem>

        <DropdownMenuItem onClick={onOpenSettings}>
          <Settings />
          {t('settings.title')}
          <DropdownMenuShortcut>⌘,</DropdownMenuShortcut>
        </DropdownMenuItem>

        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <Palette />
            {t('shell.account.appearance')}
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <DropdownMenuRadioGroup value={theme} onValueChange={(value) => setTheme(value)}>
              <DropdownMenuRadioItem value="light" closeOnClick>
                <Sun />
                {t('shell.account.theme.light')}
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="dark" closeOnClick>
                <Moon />
                {t('shell.account.theme.dark')}
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="system" closeOnClick>
                <Monitor />
                {t('shell.account.theme.system')}
              </DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </DropdownMenuSubContent>
        </DropdownMenuSub>

        {/* 语言:选项用自己的文字显示(简体中文 / English),不随界面语言变。 */}
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <Languages />
            {t('shell.account.language')}
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <DropdownMenuRadioGroup
              value={i18n.language}
              onValueChange={(value) => void getI18n().changeLanguage(value)}
            >
              {SUPPORTED_LOCALES.map((locale) => (
                <DropdownMenuRadioItem key={locale} value={locale} lang={locale} closeOnClick>
                  <img
                    src={`${import.meta.env.BASE_URL}language-flags/${LANGUAGE_FLAGS[locale]}.svg`}
                    alt=""
                    width={16}
                    height={12}
                    className="shrink-0 rounded-xs ring-1 ring-foreground/10"
                  />
                  {LANGUAGE_LABELS[locale]}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuSubContent>
        </DropdownMenuSub>

        <DropdownMenuItem
          disabled={!helpEnabled}
          onClick={() => {
            if (account.helpUrl) window.open(account.helpUrl, '_blank', 'noopener,noreferrer')
          }}
        >
          <CircleHelp />
          {t('shell.account.help')}
        </DropdownMenuItem>


        <DropdownMenuItem
          disabled={!account.features.signOut}
          onClick={() => {
            if (account.features.signOut) void signOut().catch(() => {})
          }}
        >
          <LogOut />
          {t('shell.account.signOut')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
