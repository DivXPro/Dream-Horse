import { Component } from 'react'
import type { ReactNode } from 'react'

type Props = { children: ReactNode }
type State = { error: Error | null }

export class StageEditorErrorBoundary extends Component<Props, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  render() {
    if (this.state.error) {
      return (
        <main className="flex min-h-0 flex-1 items-center justify-center p-6">
          <div className="max-w-md text-center" role="alert">
            <h1 className="text-xl font-semibold">3D 场景编辑器加载失败</h1>
            <p className="mt-2 text-sm text-muted-foreground">{this.state.error.message}</p>
            <button type="button" className="mt-5 text-sm underline" onClick={() => location.reload()}>
              重新加载
            </button>
          </div>
        </main>
      )
    }
    return this.props.children
  }
}
