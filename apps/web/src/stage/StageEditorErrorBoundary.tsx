import { Component } from 'react'
import type { ReactNode } from 'react'
import { useTranslation } from '@/i18n'

type Props = { children: ReactNode; onError?: () => void }
type State = { error: Error | null }

function Fallback({ error, onReload }: { error: Error; onReload: () => void }) {
  const { t } = useTranslation()
  return (
    <main className="flex min-h-0 flex-1 items-center justify-center p-6">
      <div className="max-w-md text-center" role="alert">
        <h1 className="text-xl font-semibold">{t('stage.editor.editorLoadFailed')}</h1>
        <p className="mt-2 text-sm text-muted-foreground">{error.message}</p>
        <button type="button" className="mt-5 text-sm underline" onClick={onReload}>
          {t('stage.editor.reload')}
        </button>
      </div>
    </main>
  )
}

export class StageEditorErrorBoundary extends Component<Props, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidCatch() {
    this.props.onError?.()
  }

  render() {
    if (this.state.error) {
      return <Fallback error={this.state.error} onReload={() => location.reload()} />
    }
    return this.props.children
  }
}
