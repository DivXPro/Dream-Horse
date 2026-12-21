export const MAX_VOICE_AUDIO_BYTES = 3 * 1024 * 1024
export const MAX_RECORDING_SECONDS = 30

const MP3_BITRATE_KBPS = 128
const MP3_FRAME_SAMPLES = 1152
const SUPPORTED_MP3_SAMPLE_RATES = new Set([
  8000, 11025, 12000, 16000, 22050, 24000, 32000, 44100, 48000,
])

export class VoiceAudioError extends Error {
  constructor(readonly reason: 'duration' | 'decode' | 'empty' | 'size' | 'encode') {
    super(reason)
    this.name = 'VoiceAudioError'
  }
}

export function validateVoiceAudioDuration(duration: number): void {
  if (!Number.isFinite(duration) || duration < 5 || duration > 30) {
    throw new VoiceAudioError('duration')
  }
}

export function validateVoiceAudioFileSize(bytes: number): void {
  if (!Number.isFinite(bytes) || bytes <= 0 || bytes > MAX_VOICE_AUDIO_BYTES) {
    throw new VoiceAudioError('size')
  }
}

function sampleAt(channels: Float32Array[], frame: number): number {
  let sample = 0
  for (const channel of channels) sample += channel[frame] ?? 0
  return Math.max(-1, Math.min(1, sample / channels.length))
}

export async function encodeAudioBufferAsMp3(buffer: AudioBuffer): Promise<File> {
  if (!SUPPORTED_MP3_SAMPLE_RATES.has(buffer.sampleRate)) {
    throw new VoiceAudioError('encode')
  }
  const frameCount = Math.min(
    buffer.length,
    Math.floor(buffer.sampleRate * MAX_RECORDING_SECONDS),
  )
  validateVoiceAudioDuration(frameCount / buffer.sampleRate)

  const channels = Array.from(
    { length: buffer.numberOfChannels },
    (_, channel) => buffer.getChannelData(channel),
  )
  const { Mp3Encoder } = await import('@breezystack/lamejs')
  const encoder = new Mp3Encoder(1, buffer.sampleRate, MP3_BITRATE_KBPS)
  const chunks: ArrayBuffer[] = []
  let framesSinceYield = 0
  for (let offset = 0; offset < frameCount; offset += MP3_FRAME_SAMPLES) {
    const size = Math.min(MP3_FRAME_SAMPLES, frameCount - offset)
    const pcm = new Int16Array(size)
    for (let index = 0; index < size; index += 1) {
      const sample = sampleAt(channels, offset + index)
      pcm[index] = sample < 0 ? sample * 0x8000 : sample * 0x7fff
    }
    const encoded = encoder.encodeBuffer(pcm)
    if (encoded.byteLength > 0) chunks.push(encoded.slice().buffer as ArrayBuffer)
    framesSinceYield += 1
    if (framesSinceYield === 64) {
      framesSinceYield = 0
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
  }
  const tail = encoder.flush()
  if (tail.byteLength > 0) chunks.push(tail.slice().buffer as ArrayBuffer)
  if (chunks.length === 0) throw new VoiceAudioError('encode')
  return new File(chunks, 'voice-recording.mp3', { type: 'audio/mpeg' })
}

type DecodeAudio = (data: ArrayBuffer) => Promise<AudioBuffer>

export async function prepareRecordedVoice(
  blob: Blob,
  decodeAudioData?: DecodeAudio,
): Promise<File> {
  if (blob.size === 0) throw new VoiceAudioError('empty')
  const decode = decodeAudioData ?? ((data: ArrayBuffer) => {
    const AudioContextClass = window.AudioContext
    if (!AudioContextClass) throw new VoiceAudioError('decode')
    const context = new AudioContextClass({ sampleRate: 44100 })
    return context.decodeAudioData(data).finally(() => context.close())
  })
  let buffer: AudioBuffer
  try {
    buffer = await decode(await blob.arrayBuffer())
  } catch (error) {
    if (error instanceof VoiceAudioError) throw error
    throw new VoiceAudioError('decode')
  }
  try {
    return await encodeAudioBufferAsMp3(buffer)
  } catch (error) {
    if (error instanceof VoiceAudioError) throw error
    throw new VoiceAudioError('encode')
  }
}

export function readAudioDuration(file: File): Promise<number> {
  return new Promise((resolve, reject) => {
    const audio = document.createElement('audio')
    const url = URL.createObjectURL(file)
    const cleanup = () => {
      audio.removeAttribute('src')
      audio.load()
      URL.revokeObjectURL(url)
    }
    audio.preload = 'metadata'
    audio.onloadedmetadata = () => {
      const duration = audio.duration
      cleanup()
      resolve(duration)
    }
    audio.onerror = () => {
      cleanup()
      reject(new VoiceAudioError('decode'))
    }
    audio.src = url
  })
}

export async function inspectUploadedVoice(
  file: File,
  loadDuration: (file: File) => Promise<number>,
): Promise<void> {
  validateVoiceAudioFileSize(file.size)
  validateVoiceAudioDuration(await loadDuration(file))
}
