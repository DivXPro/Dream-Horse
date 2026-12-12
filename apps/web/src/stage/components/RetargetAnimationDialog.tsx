import { useState } from 'react'
import { useTranslation } from '@/i18n'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { convertLibraryAnimation } from '../retargetLibraryAnimation'

export function RetargetAnimationDialog({ disabled }: { disabled: boolean }) {
  const { i18n } = useTranslation()
  const zh = (i18n.resolvedLanguage ?? i18n.language).startsWith('zh')
  const text = (chinese: string, english: string) => zh ? chinese : english
  const [source, setSource] = useState<File>()
  const [target, setTarget] = useState<File>()
  const [direction, setDirection] = useState<'mixamo-ue5' | 'ue5-mixamo'>('mixamo-ue5')
  const [unitScale, setUnitScale] = useState('1')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const convert = async () => {
    if (!source || !target || disabled || busy) return
    setBusy(true)
    setError('')
    try {
      const [sourceBytes, targetBytes] = await Promise.all([source.arrayBuffer(), target.arrayBuffer()])
      const result = convertLibraryAnimation(new Uint8Array(sourceBytes), new Uint8Array(targetBytes), {
        sourceProfile: direction === 'mixamo-ue5' ? 'mixamo' : 'ue5',
        targetProfile: direction === 'mixamo-ue5' ? 'ue5' : 'mixamo',
        sourceUnitScale: Number(unitScale),
      })
      const url = URL.createObjectURL(new Blob([new Uint8Array(result.bytes)], { type: 'model/gltf-binary' }))
      try {
        const anchor = document.createElement('a')
        anchor.href = url
        anchor.download = `${source.name.replace(/\.glb$/i, '')}-retargeted.glb`
        anchor.click()
      } finally {
        URL.revokeObjectURL(url)
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog>
      <DialogTrigger render={<Button size="sm" variant="outline" disabled={disabled} />}>
        {text('重定向动画', 'Retarget animation')}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{text('重定向动画', 'Retarget animation')}</DialogTitle>
          <DialogDescription>
            {text('选择含动作的源 GLB 和目标模型 GLB，下载结果后可通过模型导入使用。转换效果需要检查。', 'Choose a source animation GLB and a target model GLB. Download the result and import it as a model. Inspect the result before use.')}
          </DialogDescription>
        </DialogHeader>
        <label className="grid gap-1 text-sm">
          {text('源动作 GLB', 'Source animation GLB')}
          <Input type="file" accept=".glb" onChange={(event) => setSource(event.target.files?.[0])} />
        </label>
        <label className="grid gap-1 text-sm">
          {text('目标模型 GLB', 'Target model GLB')}
          <Input type="file" accept=".glb" onChange={(event) => setTarget(event.target.files?.[0])} />
        </label>
        <label className="grid gap-1 text-sm">
          {text('转换方向', 'Direction')}
          <select className="rounded-md border bg-background p-2" value={direction} onChange={(event) => setDirection(event.target.value as typeof direction)}>
            <option value="mixamo-ue5">Mixamo → UE5 Manny / Quinn</option>
            <option value="ue5-mixamo">UE5 Manny / Quinn → Mixamo</option>
          </select>
        </label>
        <label className="grid gap-1 text-sm">
          {text('源单位换算为米的倍率', 'Source units to meters')}
          <Input type="number" min="0.000001" step="any" value={unitScale} onChange={(event) => setUnitScale(event.target.value)} />
        </label>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <Button disabled={disabled || busy || !source || !target} onClick={() => void convert()}>
          {busy ? text('转换中…', 'Converting…') : text('转换并下载', 'Convert and download')}
        </Button>
      </DialogContent>
    </Dialog>
  )
}
