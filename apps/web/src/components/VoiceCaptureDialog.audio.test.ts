import { describe, expect, test } from 'vitest'
import {
  VoiceAudioError,
  encodeAudioBufferAsMp3,
  prepareRecordedVoice,
  validateVoiceAudioFileSize,
  validateVoiceAudioDuration,
} from './VoiceCaptureDialog.audio.js'

function audioBuffer(duration: number, sampleRate = 8000, channels = 1): AudioBuffer {
  const length = Math.round(duration * sampleRate)
  const data = Array.from({ length: channels }, () => new Float32Array(length))
  return {
    duration,
    length,
    numberOfChannels: channels,
    sampleRate,
    getChannelData: (channel: number) => data[channel]!,
  } as AudioBuffer
}

describe('voice audio preparation', () => {
  test('rejects samples shorter than five seconds', () => {
    expect(() => validateVoiceAudioDuration(4.99)).toThrow(VoiceAudioError)
    expect(() => validateVoiceAudioDuration(5)).not.toThrow()
    expect(() => validateVoiceAudioDuration(30)).not.toThrow()
    expect(() => validateVoiceAudioDuration(30.01)).toThrow(VoiceAudioError)
  })

  test('rejects uploads larger than three megabytes', () => {
    expect(() => validateVoiceAudioFileSize(3 * 1024 * 1024)).not.toThrow()
    expect(() => validateVoiceAudioFileSize(3 * 1024 * 1024 + 1))
      .toThrowError(expect.objectContaining({ reason: 'size' }))
  })

  test('encodes browser recordings as compact MP3 files', async () => {
    const source = audioBuffer(5, 44_100, 2)
    for (let index = 0; index < source.length; index += 1) {
      source.getChannelData(0)[index] = Math.sin(index / 20) * 0.4
      source.getChannelData(1)[index] = Math.sin(index / 20) * 0.4
    }
    const encoded = await encodeAudioBufferAsMp3(source)

    expect(encoded.type).toBe('audio/mpeg')
    expect(encoded.name).toBe('voice-recording.mp3')
    expect(encoded.size).toBeGreaterThan(1000)
    expect(encoded.size).toBeLessThan(5 * 44_100 * 2 * 2)
  })

  test('prepareRecordedVoice decodes MediaRecorder output before saving', async () => {
    const decodeAudioData = async () => audioBuffer(5)
    const blob = new Blob(['webm'], { type: 'audio/webm' })
    Object.defineProperty(blob, 'arrayBuffer', {
      value: async () => new TextEncoder().encode('webm').buffer,
    })
    const file = await prepareRecordedVoice(
      blob,
      decodeAudioData,
    )
    expect(file.type).toBe('audio/mpeg')
    expect(file.name).toBe('voice-recording.mp3')
  })
})
