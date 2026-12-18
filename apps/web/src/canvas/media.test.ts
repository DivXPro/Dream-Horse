import { expect, test } from 'vitest'
import { mediaAccept, mediaKind, mediaKindOf, mediaMimeType, normalizeMediaFile } from './media.js'

test('按 MIME 和扩展名识别常见图片、视频与音频格式', () => {
  expect(mediaKindOf(new File(['photo'], 'photo.webp', { type: 'image/webp' }))).toBe('image')
  expect(mediaKindOf(new File(['photo'], 'photo.heic'))).toBe('image')
  expect(mediaKindOf(new File(['clip'], 'clip.mkv'))).toBe('video')
  expect(mediaKindOf(new File(['clip'], 'clip.mkv', { type: 'application/x-matroska' }))).toBe('video')
  expect(mediaKindOf(new File(['voice'], 'voice.m4a', { type: 'application/mp4' }))).toBe('audio')
  expect(mediaKindOf(new File(['voice'], 'voice.flac', { type: 'application/octet-stream' }))).toBe('audio')
  expect(mediaKindOf(new File(['document'], 'renamed.jpg', { type: 'application/pdf' }))).toBeUndefined()
  expect(() => mediaKind(new File(['document'], 'notes.txt', { type: 'text/plain' }))).toThrow()
})

test('为空 MIME 或通用二进制 MIME 的媒体补齐类型，已有类型保持不变', () => {
  expect(normalizeMediaFile(new File(['clip'], 'take.mov')).type).toBe('video/quicktime')
  expect(normalizeMediaFile(new File(['voice'], 'voice.m4a', { type: 'application/octet-stream' })).type).toBe('audio/mp4')
  expect(mediaMimeType(new File(['clip'], 'take.mkv'))).toBe('video/x-matroska')
  expect(normalizeMediaFile(new File(['clip'], 'take.mkv', { type: 'application/x-matroska' })).type).toBe('video/x-matroska')
  const image = new File(['photo'], 'photo.png', { type: 'image/png' })
  expect(normalizeMediaFile(image)).toBe(image)
})

test('上传 accept 同时覆盖通配 MIME 和常见扩展名', () => {
  expect(mediaAccept.image.split(',')).toEqual(expect.arrayContaining(['image/*', '.webp', '.heic', '.gif', '.jxl']))
  expect(mediaAccept.video.split(',')).toEqual(expect.arrayContaining(['video/*', '.mov', '.mkv', '.m2ts', '.3g2']))
  expect(mediaAccept.audio.split(',')).toEqual(expect.arrayContaining(['audio/*', '.m4a', '.flac', '.ogg', '.amr', '.mka']))
})
