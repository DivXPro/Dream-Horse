import { describe, expect, test } from 'vitest'
import { isExpiredReferenceMediaError } from '../src/videogen/errors.js'

describe('isExpiredReferenceMediaError', () => {
  test.each([
    'Higgsfield generation request failed (HTTP 400): reference video URL expired',
    'seedance task failed: DownloadFailed reference video URL is invalid',
    'kling video submit 410: input media link not found',
  ])('recognizes an expired input URL: %s', (message) => {
    expect(isExpiredReferenceMediaError(new Error(message))).toBe(true)
  })

  test.each([
    'Higgsfield generation request failed (HTTP 400): invalid prompt',
    'kling video result download failed (404)',
    'kling video task 123 not found in the query response',
    'seedance submit 404: video endpoint not found',
    'seedance submit 401: invalid API key',
    'authentication token expired',
  ])('does not retry unrelated failures: %s', (message) => {
    expect(isExpiredReferenceMediaError(new Error(message))).toBe(false)
  })
})
