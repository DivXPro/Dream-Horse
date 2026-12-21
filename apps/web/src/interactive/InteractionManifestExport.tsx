import { useState } from 'react'
import { DownloadSimple } from '@phosphor-icons/react'
import { parseFilmManifest, type FilmManifest } from '@dreamloom/wrangler'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { createInteractionCatalog } from './interaction-catalog.js'
import { validateInteractionRelease, type InteractionReleaseIssue } from './interaction-release.js'
import { useInteractionWorkshopLabels } from './interaction-workshop-labels.js'

export function InteractionManifestExport({ disabled, readManifest }: {
  disabled: boolean
  readManifest: () => FilmManifest
}) {
  const labels = useInteractionWorkshopLabels()
  const [checking, setChecking] = useState(false)
  const [issues, setIssues] = useState<readonly InteractionReleaseIssue[]>()

  async function download() {
    setChecking(true)
    try {
      const manifest = parseFilmManifest(readManifest())
      const { pluginCatalog } = createInteractionCatalog(window)
      const releaseIssues = await validateInteractionRelease(manifest, pluginCatalog)
      if (releaseIssues.length) {
        setIssues(releaseIssues)
        return
      }
      const url = URL.createObjectURL(new Blob([`${JSON.stringify(manifest, null, 2)}\n`], { type: 'application/json' }))
      const link = document.createElement('a')
      link.href = url
      link.download = 'film-manifest.json'
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch {
      setIssues([])
    } finally {
      setChecking(false)
    }
  }

  return (
    <>
      <Button type="button" variant="ghost" size="icon-sm" aria-label={labels.exportManifest} title={labels.exportManifest}
        disabled={disabled || checking} className="rounded-full" onClick={() => void download()}>
        <DownloadSimple aria-hidden />
      </Button>
      <Dialog open={issues !== undefined} onOpenChange={(open) => { if (!open) setIssues(undefined) }}>
        <DialogContent>
          <DialogTitle>{labels.exportFailed}</DialogTitle>
          <DialogDescription>{issues?.length ? labels.exportIssues : labels.exportUnavailable}</DialogDescription>
          {issues && issues.length > 0 && (
            <ul className="max-h-72 space-y-2 overflow-auto text-sm">
              {issues.map(({ path, code, message }, index) => (
                <li key={index} className="rounded-lg border p-2">
                  <div className="font-mono text-xs [overflow-wrap:anywhere]">{path.join(' / ')}</div>
                  <p className="text-muted-foreground">{code}{message && ` · ${message}`}</p>
                </li>
              ))}
            </ul>
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}
