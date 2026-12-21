import { useEffect, useRef, useState } from 'react'
import {
  Microphone,
  Pause,
  UploadSimple,
  X,
} from '@phosphor-icons/react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { useTranslation } from '../i18n/index.js'
import { cn } from '@/lib/utils'
import { NO_SUGGESTIONS } from '@/lib/no-suggestions'
import {
  inspectUploadedVoice,
  MAX_RECORDING_SECONDS,
  MAX_VOICE_AUDIO_BYTES,
  prepareRecordedVoice,
  readAudioDuration,
  VoiceAudioError,
} from './VoiceCaptureDialog.audio.js'

type CaptureMode = 'record' | 'upload'
type RecordStatus = 'idle' | 'recording' | 'processing' | 'recorded'

export type CreateVoiceInput = {
  name: string
  description: string
  file: File
}

function clock(seconds: number): string {
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`
}

function sizeLabel(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

export function VoiceCaptureDialog({
  onClose,
  onCreate,
}: {
  onClose: () => void
  onCreate: (input: CreateVoiceInput) => Promise<void>
}) {
  const { t } = useTranslation()
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [mode, setMode] = useState<CaptureMode>('record')
  const [recordStatus, setRecordStatus] = useState<RecordStatus>('idle')
  const [recordSeconds, setRecordSeconds] = useState(0)
  const [recordedFile, setRecordedFile] = useState<File | null>(null)
  const [uploadedFile, setUploadedFile] = useState<File | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const recorderRef = useRef<MediaRecorder | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const secondsRef = useRef(0)
  const disposedRef = useRef(false)
  const uploadCheckRef = useRef(0)

  const clearTimer = () => {
    if (timerRef.current !== null) {
      clearInterval(timerRef.current)
      timerRef.current = null
    }
  }

  const stopStream = () => {
    streamRef.current?.getTracks().forEach((track) => track.stop())
    streamRef.current = null
  }

  useEffect(() => {
    return () => {
      disposedRef.current = true
      clearTimer()
      const recorder = recorderRef.current
      if (recorder && recorder.state !== 'inactive') {
        recorder.onstop = null
        recorder.stop()
      }
      stopStream()
    }
  }, [])

  const stopRecording = () => {
    clearTimer()
    const recorder = recorderRef.current
    if (recorder && recorder.state !== 'inactive') recorder.stop()
  }

  const startRecording = async () => {
    setError(null)
    if (
      typeof MediaRecorder === 'undefined' ||
      typeof navigator.mediaDevices?.getUserMedia !== 'function'
    ) {
      setError(t('media.resources.recorderUnsupported'))
      return
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      if (disposedRef.current) {
        stream.getTracks().forEach((track) => track.stop())
        return
      }

      const preferredType = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/mp4',
      ].find((type) => MediaRecorder.isTypeSupported(type))
      const recorder = preferredType
        ? new MediaRecorder(stream, { mimeType: preferredType })
        : new MediaRecorder(stream)

      streamRef.current = stream
      recorderRef.current = recorder
      chunksRef.current = []
      secondsRef.current = 0
      setRecordSeconds(0)
      setRecordedFile(null)

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data)
      }
      recorder.onerror = () => {
        if (disposedRef.current) return
        clearTimer()
        setRecordStatus('idle')
        setError(t('media.resources.recordingFailed'))
        stopStream()
      }
      recorder.onstop = () => {
        clearTimer()
        stopStream()
        recorderRef.current = null
        if (disposedRef.current) return

        setRecordStatus('processing')
        const type = recorder.mimeType || preferredType || 'audio/webm'
        const blob = new Blob(chunksRef.current, { type })
        void prepareRecordedVoice(blob).then((file) => {
          if (disposedRef.current) return
          setRecordedFile(file)
          setRecordStatus('recorded')
        }).catch((error: unknown) => {
          if (disposedRef.current) return
          setRecordStatus('idle')
          setError(error instanceof VoiceAudioError && error.reason === 'duration'
            ? t('media.resources.audioDurationInvalid')
            : error instanceof VoiceAudioError && error.reason === 'encode'
              ? t('media.resources.audioEncodeFailed')
              : t('media.resources.recordingFailed'))
        })
      }

      recorder.start(250)
      setRecordStatus('recording')
      timerRef.current = setInterval(() => {
        const next = Math.min(MAX_RECORDING_SECONDS, secondsRef.current + 1)
        secondsRef.current = next
        setRecordSeconds(next)
        if (next >= MAX_RECORDING_SECONDS) stopRecording()
      }, 1000)
    } catch {
      stopStream()
      setError(t('media.resources.microphoneDenied'))
    }
  }

  const chooseFile = async (file: File | undefined | null) => {
    if (!file) return
    const check = uploadCheckRef.current + 1
    uploadCheckRef.current = check
    setUploadedFile(null)
    const extension = file.name.split('.').pop()?.toLowerCase()
    if (!['mp3', 'wav'].includes(extension ?? '')) {
      setError(t('media.resources.audioInvalid'))
      return
    }
    try {
      await inspectUploadedVoice(file, readAudioDuration)
      if (disposedRef.current || uploadCheckRef.current !== check) return
      setError(null)
      setUploadedFile(file)
    } catch (error) {
      if (disposedRef.current || uploadCheckRef.current !== check) return
      setError(error instanceof VoiceAudioError
        ? error.reason === 'duration'
          ? t('media.resources.audioDurationInvalid')
          : error.reason === 'size'
            ? t('media.resources.audioTooLarge', {
                size: Math.round(MAX_VOICE_AUDIO_BYTES / 1024 / 1024),
              })
            : t('media.resources.audioInvalid')
        : t('media.resources.audioInvalid'))
    }
  }

  const changeMode = (next: string) => {
    if (recordStatus === 'recording') stopRecording()
    setMode(next as CaptureMode)
  }

  const sourceFile = mode === 'record' ? recordedFile : uploadedFile
  const canSave =
    name.trim().length > 0 &&
    description.trim().length > 0 &&
    sourceFile !== null &&
    !saving

  const save = async () => {
    if (!canSave || !sourceFile) return
    setSaving(true)
    setError(null)
    try {
      await onCreate({
        name: name.trim(),
        description: description.trim(),
        file: sourceFile,
      })
    } catch (err) {
      setSaving(false)
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        data-testid="voice-capture-dialog"
        className="max-h-[min(92vh,44rem)] w-[min(430px,calc(100vw-2rem))] max-w-[430px] gap-0 overflow-y-auto p-0"
      >
        <DialogClose
          render={(
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="absolute top-3 right-3"
              aria-label={t('common.close')}
            />
          )}
        >
          <X />
        </DialogClose>

        <DialogHeader className="border-b px-5 py-4 pr-12">
          <DialogTitle>{t('media.resources.newVoiceTitle')}</DialogTitle>
          <DialogDescription className="text-xs leading-relaxed">
            {t('media.resources.newVoiceDescription')}
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-4 px-5 py-4">
          <div className="flex flex-col gap-1.5">
            <div className="flex items-baseline justify-between gap-3">
              <label htmlFor="voice-name-input" className="text-xs font-medium">
                {t('media.resources.voiceNameLabel')}
              </label>
              <span className="text-[10px] text-muted-foreground tabular-nums">
                {name.length} / 20
              </span>
            </div>
            <Input
              id="voice-name-input"
              value={name}
              maxLength={20}
              {...NO_SUGGESTIONS}
              placeholder={t('media.resources.voiceNamePlaceholder')}
              onChange={(event) => setName(event.target.value)}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <div className="flex items-baseline justify-between gap-3">
              <label htmlFor="voice-description-input" className="text-xs font-medium">
                {t('media.resources.voiceDescriptionLabel')}
              </label>
              <span className="text-[10px] text-muted-foreground tabular-nums">
                {description.length} / 40
              </span>
            </div>
            <Textarea
              id="voice-description-input"
              value={description}
              maxLength={40}
              placeholder={t('media.resources.voiceDescriptionPlaceholder')}
              className="min-h-16 resize-y"
              onChange={(event) => setDescription(event.target.value)}
            />
            <p className="text-[10px] leading-relaxed text-muted-foreground">
              {t('media.resources.voiceDescriptionHint')}
            </p>
          </div>

          <Tabs value={mode} onValueChange={changeMode} className="gap-2.5">
            <TabsList className="grid w-full grid-cols-2">
              <TabsTrigger value="record">
                <Microphone />
                {t('media.resources.recordMode')}
              </TabsTrigger>
              <TabsTrigger value="upload">
                <UploadSimple />
                {t('media.resources.uploadMode')}
              </TabsTrigger>
            </TabsList>

            <TabsContent value="record">
              <div className="flex flex-col items-center rounded-xl border bg-muted/20 px-5 py-6 text-center">
                <Button
                  type="button"
                  variant="outline"
                  size="icon-lg"
                  className={cn(
                    'size-16 rounded-full',
                    recordStatus === 'recording' && 'border-destructive/40 bg-destructive/10 text-destructive',
                  )}
                  aria-label={
                    recordStatus === 'recording'
                      ? t('media.resources.stopRecording')
                    : t('media.resources.startRecording')
                  }
                  disabled={recordStatus === 'processing'}
                  onClick={() => {
                    if (recordStatus === 'recording') stopRecording()
                    else void startRecording()
                  }}
                >
                  {recordStatus === 'recording'
                    ? <Pause weight="fill" />
                    : <Microphone />}
                </Button>
                <strong className={cn(
                  'mt-3 text-xs font-semibold',
                  recordStatus === 'recording' && 'text-destructive',
                )}>
                  {recordStatus === 'recording'
                    ? t('media.resources.recordingTitle')
                    : recordStatus === 'processing'
                      ? t('media.resources.processingAudio')
                    : recordStatus === 'recorded'
                      ? t('media.resources.recordedTitle')
                      : t('media.resources.recordIdleTitle')}
                </strong>
                <span className="mt-1 max-w-64 text-[10px] leading-relaxed text-muted-foreground">
                  {recordStatus === 'recording'
                    ? t('media.resources.recordingHint')
                    : recordStatus === 'recorded'
                      ? t('media.resources.recordedHint')
                      : t('media.resources.recordIdleHint')}
                </span>
                <time className={cn(
                  'mt-3 font-mono text-sm tracking-wide tabular-nums',
                  recordStatus === 'recording'
                    ? 'text-destructive'
                    : 'text-muted-foreground',
                )}>
                  {clock(recordSeconds)}
                </time>
                {recordedFile && recordStatus === 'recorded' && (
                  <span className="mt-1 text-[10px] text-muted-foreground">
                    MP3 · {sizeLabel(recordedFile.size)}
                  </span>
                )}
              </div>
            </TabsContent>

            <TabsContent value="upload">
              <label
                className="flex min-h-44 cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed bg-muted/10 px-5 py-6 text-center transition-colors hover:border-foreground/50 hover:bg-muted/25"
                onDragOver={(event) => event.preventDefault()}
                  onDrop={(event) => {
                  event.preventDefault()
                  void chooseFile(event.dataTransfer.files?.[0])
                }}
              >
                <input
                  data-testid="character-voice-file"
                  type="file"
                  accept="audio/mpeg,audio/wav"
                  className="sr-only"
                  onChange={(event) => void chooseFile(event.target.files?.[0])}
                />
                <span className="grid size-11 place-items-center rounded-full bg-muted">
                  <UploadSimple className="size-5" />
                </span>
                <strong className="mt-3 text-xs font-semibold">
                  {uploadedFile
                    ? uploadedFile.name
                    : t('media.resources.chooseAudio')}
                </strong>
                <span className="mt-1 text-[10px] leading-relaxed text-muted-foreground">
                  {uploadedFile
                    ? `${sizeLabel(uploadedFile.size)} · ${t('media.resources.audioReady')}`
                    : t('media.resources.audioFormats')}
                </span>
              </label>
            </TabsContent>
          </Tabs>

          <p className="text-[10px] leading-relaxed text-muted-foreground">
            {mode === 'record'
              ? t('media.resources.recordCaptureNote')
              : t('media.resources.uploadCaptureNote')}
          </p>

          {error && (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          )}
        </div>

        <DialogFooter className="-mx-0 -mb-0 justify-between rounded-none bg-transparent px-5 py-3">
          <span className="text-[10px] text-muted-foreground">
            {t('media.resources.createVoiceFooter')}
          </span>
          <div className="flex gap-2">
            <Button type="button" variant="outline" disabled={saving} onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button type="button" disabled={!canSave} onClick={() => void save()}>
              {saving
                ? t('media.resources.creatingVoice')
                : t('media.resources.createVoice')}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
