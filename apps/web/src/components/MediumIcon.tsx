import { GameController, TelevisionSimple } from '@phosphor-icons/react'
import type { DramaMedium } from '@dreamloom/script-core'

type MediumIconWeight = 'light' | 'regular' | 'fill'

type MediumIconProps = {
  medium: DramaMedium
  className?: string | undefined
  weight?: MediumIconWeight
}

function CinemaScreenIcon({
  className,
  weight = 'regular',
}: Omit<MediumIconProps, 'medium'>) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={weight === 'fill' ? 2 : weight === 'light' ? 1.5 : 1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <path d="M2.5 4q9.5-1.5 19 0v10.5q-9.5-1.5-19 0ZM5 21a3 3 0 0 1 6 0m2 0a3 3 0 0 1 6 0" />
    </svg>
  )
}

export function MediumIcon({ medium, className, weight = 'regular' }: MediumIconProps) {
  if (medium === 'film') {
    return <CinemaScreenIcon className={className} weight={weight} />
  }
  if (medium === 'interactive') {
    return <GameController className={className} weight={weight} />
  }
  return <TelevisionSimple className={className} weight={weight} />
}
