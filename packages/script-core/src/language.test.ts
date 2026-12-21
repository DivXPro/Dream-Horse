import { describe, expect, test } from 'vitest'
import { createDramaSession } from './drama.js'
import { seedFeatureFilm } from './fixtures.js'
import {
  detectDramaContentLanguage,
  isDramaContentLanguage,
} from './language.js'

describe('detectDramaContentLanguage', () => {
  test('recognises English prose', () => {
    expect(
      detectDramaContentLanguage(
        'The rain has not stopped for three days. She waits by the window and watches the street below. When the phone rings, she does not answer it.',
      ),
    ).toBe('en')
  })

  test('recognises Chinese even when sluglines and transitions are English', () => {
    expect(
      detectDramaContentLanguage(
        '内景 旧仓库 夜\n老周坐在仓库角落的旧沙发上，借着气窗的斜阳擦拭一台胶片机，灰尘在光柱中浮动。\nCUT TO:\n门外的脚步声越来越近，他抬起头，握紧了手里的相机。',
      ),
    ).toBe('zh-CN')
  })

  test('recognises Japanese through kana', () => {
    expect(
      detectDramaContentLanguage(
        '雨は三日間やんでいない。彼女は窓のそばで待ちながら、下の通りを眺めている。電話が鳴っても、彼女は出ない。',
      ),
    ).toBe('ja')
  })

  test('recognises Korean and Russian', () => {
    expect(
      detectDramaContentLanguage(
        '비가 사흘째 그치지 않는다. 그녀는 창가에 서서 아래 거리를 바라본다. 전화가 울려도 받지 않는다.',
      ),
    ).toBe('ko')
    expect(
      detectDramaContentLanguage(
        'Дождь не прекращается уже три дня. Она стоит у окна и смотрит на улицу внизу. Телефон звонит, но она не отвечает.',
      ),
    ).toBe('ru')
  })

  test('returns latin for a Latin-script language that is not clearly English', () => {
    expect(
      detectDramaContentLanguage(
        'La pluie ne cesse pas depuis trois jours. Elle attend près de la fenêtre et regarde la rue en bas. Le téléphone sonne, mais elle ne répond pas.',
      ),
    ).toBe('latin')
  })

  test('needs enough text before making a decision', () => {
    expect(detectDramaContentLanguage('INT. ROOM - NIGHT')).toBeUndefined()
  })
})

test('isDramaContentLanguage narrows the supported values', () => {
  expect(isDramaContentLanguage('en')).toBe(true)
  expect(isDramaContentLanguage('latin')).toBe(true)
  expect(isDramaContentLanguage('fr')).toBe(true)
  expect(isDramaContentLanguage(undefined)).toBe(false)
})

test('DramaSession derives one content language across the whole drama', () => {
  const session = createDramaSession(seedFeatureFilm())
  expect(session.getContentLanguage()).toBe('zh-CN')
})

test('the declared primary language takes precedence over existing screenplay text', () => {
  const session = createDramaSession(seedFeatureFilm(), 'fr')
  expect(session.getContentLanguage()).toBe('fr')
})
