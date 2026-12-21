import type { FilmChallengeSnapshot } from '@dreamloom/wrangler'
import { expect, it, vi } from 'vitest'
import type { ChallengeLabels, FilmPlayerLabels } from '../src/player-view.js'
import { createStage } from '../src/stage.js'

const labels: FilmPlayerLabels & ChallengeLabels = {
  start: 'Start', play: 'Play', pause: 'Pause', retry: 'Retry', controls: 'Controls',
  choices: 'Choices', actions: 'Actions', unnamedChoice: String, selectedChoice: String,
  mediaFailed: 'Media failed', autoplayBlocked: 'Autoplay blocked', emptyStage: 'Ready', diagnostic: String,
  challengeOpen: 'Open', challengeCode: 'Code', challengeSubmit: 'Submit', challengeDraw: 'Draw',
  challengeClose: 'Close', challengeAttempts: String, challengeInvalid: 'Invalid',
  challengeUnlocked: 'Unlocked', challengeIncorrect: 'Incorrect', challengeLocked: 'Locked',
}

it('submits the current password attempt count with the code', () => {
  const stage = createStage(document, labels, 'contain')
  const dispatch = vi.fn(() => ({ accepted: true } as const))
  const challenge: FilmChallengeSnapshot = {
    id: 'safe', label: 'Safe', kind: 'unlock', open: true, complete: false, digits: 4, attemptsRemaining: 2,
  }
  const render = () => stage.present({
    film: {
      current: undefined, visitToken: undefined, trail: [], globalValues: {}, flowValues: {},
      options: [], actions: [], mediaTimeMs: 0, pendingMedia: undefined, pendingChoice: undefined,
      ending: undefined, diagnostic: undefined, challenge,
    },
    mediaStatus: 'playing', paused: true, mediaTimeMs: 0, durationMs: undefined, pluginIssue: undefined,
  }, undefined, false, true, false, dispatch, false, false)
  render()
  const input = stage.root.querySelector('input')!
  input.value = '1234'
  input.form!.dispatchEvent(new Event('submit', { cancelable: true }))
  expect(dispatch).toHaveBeenLastCalledWith({
    type: 'submit', challengeId: 'safe', value: '1234', expectedAttemptsRemaining: 2,
  })

  challenge.attemptsRemaining = 1
  render()
  input.value = '0420'
  input.form!.dispatchEvent(new Event('submit', { cancelable: true }))
  expect(dispatch).toHaveBeenLastCalledWith({
    type: 'submit', challengeId: 'safe', value: '0420', expectedAttemptsRemaining: 1,
  })
})
