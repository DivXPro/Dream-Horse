import { useEffect, useRef, useState } from 'react'
import { WarningCircle } from '@phosphor-icons/react'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { IconTooltipButton } from '@/components/ui/icon-tooltip'
import { useTranslation } from '@/i18n/index.js'
import type { RefImageState } from '../imagegen/useImageGenJobs.js'

export function ImageGenFailure({
  state,
  title,
  fallback = title,
  submissionError,
  onDismissSubmissionError,
  onRetry,
}: {
  state: RefImageState | undefined
  title: string
  fallback?: string
  submissionError: string | null
  onDismissSubmissionError(): void
  onRetry?: (() => void) | undefined
}) {
  const { t } = useTranslation()
  const activeJobId = state?.activeJob?.id
  const failedJob = activeJobId === undefined ? state?.failedJob : null
  const failedJobId = failedJob?.id
  const observedJobId = useRef<string | undefined>(undefined)
  const [openJobId, setOpenJobId] = useState<string>()

  useEffect(() => {
    if (activeJobId !== undefined) {
      observedJobId.current = activeJobId
    } else if (failedJobId !== undefined && observedJobId.current === failedJobId) {
      observedJobId.current = undefined
      setOpenJobId(failedJobId)
    }
  }, [activeJobId, failedJobId])

  const message = submissionError ?? (failedJob && openJobId === failedJob.id
    ? failedJob.error?.message ?? fallback
    : null)
  const dismiss = () => {
    setOpenJobId(undefined)
    onDismissSubmissionError()
  }

  return (
    <>
      {failedJob && (
        <IconTooltipButton
          label={title}
          aria-haspopup="dialog"
          className="nodrag size-5 rounded-full text-destructive"
          onClick={(event) => {
            event.stopPropagation()
            setOpenJobId(failedJob.id)
          }}
        >
          <WarningCircle />
        </IconTooltipButton>
      )}
      <AlertDialog
        open={message !== null}
        onOpenChange={(open) => {
          if (!open) dismiss()
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{title}</AlertDialogTitle>
            <AlertDialogDescription className="max-h-60 overflow-y-auto wrap-anywhere">
              {message}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.close')}</AlertDialogCancel>
            {onRetry && (
              <AlertDialogAction
                onClick={() => {
                  dismiss()
                  onRetry()
                }}
              >
                {t('common.retry')}
              </AlertDialogAction>
            )}
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
