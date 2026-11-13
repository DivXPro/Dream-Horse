import { Warning as TriangleAlert } from '@phosphor-icons/react'
import { Alert, AlertAction, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { useTranslation } from '@/i18n/index.js'
import { cn } from '@/lib/utils'

/**
 * 生图/生成失败提示的统一外壳:destructive Alert(图标 + 标题 + 服务端消息),
 * 需要重试时把按钮放进 AlertAction,保持信息层级一致,不再用裸红字。
 */
export function GenErrorAlert({
  title,
  message,
  onRetry,
  testId,
  className,
}: {
  title: string
  message: string
  onRetry?: () => void
  testId?: string
  className?: string
}) {
  const { t } = useTranslation()
  return (
    <Alert
      variant="destructive"
      {...(testId !== undefined ? { 'data-testid': testId } : {})}
      className={cn('px-2.5 py-1.5 text-xs', className)}
    >
      <TriangleAlert />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription className="line-clamp-2">{message}</AlertDescription>
      {onRetry !== undefined && (
        <AlertAction>
          <Button variant="ghost" size="xs" onClick={onRetry}>
            {t('common.retry')}
          </Button>
        </AlertAction>
      )}
    </Alert>
  )
}
