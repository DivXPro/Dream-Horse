import {
  CircleHelp,
  Gauge,
  LogOut,
  Palette,
  Settings,
  Sun,
  Moon,
  Monitor,
} from 'lucide-react'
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
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useAccount } from '../account/useAccount.js'
import type { AccountInfo } from '../account/api.js'

function initialOf(name: string): string {
  return name.trim().slice(0, 1).toUpperCase() || '本'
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
  return (
    <span
      aria-hidden="true"
      className={`${className} flex shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-amber-400 to-rose-500 font-semibold text-white`}
    >
      {initialOf(account.user.name)}
    </span>
  )
}

export function AccountMenu({ onOpenSettings }: { onOpenSettings: () => void }) {
  const { account, signOut } = useAccount()
  const { theme = 'system', setTheme } = useTheme()
  const billingEnabled = account.features.billing && account.billingUrl !== null
  const helpEnabled = account.helpUrl !== null

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon"
            aria-label={`${account.user.name} 账户菜单`}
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
              <span className="truncate font-medium">{account.user.name}</span>
              <span className="truncate text-xs text-muted-foreground">
                {account.plan.label}
              </span>
            </span>
            {account.authenticated && (
              <span className="rounded-full border px-1.5 py-0.5 text-[10px] text-muted-foreground">
                已登录
              </span>
            )}
          </DropdownMenuLabel>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />

        <DropdownMenuItem
          disabled={!billingEnabled}
          onClick={() => {
            if (account.billingUrl) window.open(account.billingUrl, '_blank', 'noopener,noreferrer')
          }}
        >
          <Gauge />
          剩余用量
          <DropdownMenuShortcut>{account.usage?.detail ?? '本地版'}</DropdownMenuShortcut>
        </DropdownMenuItem>

        <DropdownMenuItem onClick={onOpenSettings}>
          <Settings />
          设置
          <DropdownMenuShortcut>⌘,</DropdownMenuShortcut>
        </DropdownMenuItem>

        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <Palette />
            外观
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <DropdownMenuRadioGroup value={theme} onValueChange={(value) => setTheme(value)}>
              <DropdownMenuRadioItem value="light" closeOnClick>
                <Sun />
                浅色
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="dark" closeOnClick>
                <Moon />
                深色
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="system" closeOnClick>
                <Monitor />
                跟随系统
              </DropdownMenuRadioItem>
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
          帮助
        </DropdownMenuItem>

        <DropdownMenuSeparator />

        <DropdownMenuItem
          disabled={!account.features.signOut}
          onClick={() => {
            if (account.features.signOut) void signOut().catch(() => {})
          }}
        >
          <LogOut />
          退出登录
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
