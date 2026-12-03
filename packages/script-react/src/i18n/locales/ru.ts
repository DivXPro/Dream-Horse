import type { zhCN } from './zh-CN.js'

/**
 * Russian editor chrome. Mirrors the zh-CN dictionary's shape exactly (the
 * `typeof zhCN` constraint); zh-CN remains the fallback for any key a future
 * edit adds here only on one side.
 */
export const ru: Omit<typeof zhCN, 'interaction'> = {
  playtest: {
    viewGroup: 'Показать в тесте',
  },
  blockType: {
    sceneHeading: 'Заголовок сцены',
    characterCue: 'Персонаж',
    action: 'Действие',
    dialogue: 'Реплика',
    parenthetical: 'Ремарка',
    transition: 'Переход',
    subtitle: 'Титр',
    note: 'Заметка',
  },
  placeholder: {
    action: 'Опишите кадр. Tab переключает формат',
    dialogue: 'Пусть персонаж говорит. Tab переключает формат',
    parenthetical: 'Добавьте оттенок подачи. Tab переключает формат',
    subtitle: 'Введите текст на экране. Tab переключает формат',
    note: 'Оставьте рабочую заметку. Tab переключает формат',
  },
  mention: {
    category: {
      all: 'Все',
      character: 'Персонажи',
      prop: 'Реквизит',
    },
    queryAria: 'Текущий поисковый запрос',
    tabsAria: 'Категории сущностей',
    resultsAria: 'Список сущностей',
    noMatch: 'Совпадений нет — Enter оставит текст как есть',
    createProp: (query: string) => `Создать реквизит «${query}»`,
    footer: '↑↓ выбор · Enter вставить · Tab сменить категорию · Esc закрыть',
  },
  heading: {
    numberAria: {
      omitted: (numberText: string) => `${numberText} (OMITTED) — нажмите, чтобы восстановить`,
      normal: (numberText: string) => `Сцена ${numberText} — нажмите, чтобы пометить OMITTED`,
    },
    number: {
      mark: 'Пометить OMITTED',
      unmark: 'Снять OMITTED',
    },
    intExt: {
      aria: 'Интерьер/натура',
      placeholder: 'Инт/Нат',
      int: 'ИНТ',
      ext: 'НАТ',
      intExt: 'ИНТ/НАТ',
      extInt: 'НАТ/ИНТ',
    },
    set: {
      placeholder: 'Место',
    },
    time: {
      aria: 'Время суток',
      placeholder: 'Время',
    },
    timeOfDay: {
      day: 'ДЕНЬ',
      night: 'НОЧЬ',
      dusk: 'СУМЕРКИ',
      dawn: 'РАССВЕТ',
      morning: 'УТРО',
      afternoon: 'ДЕНЬ',
      noon: 'ПОЛДЕНЬ',
      evening: 'ВЕЧЕР',
      midnight: 'ПОЛНОЧЬ',
      lateNight: 'ГЛУБОКАЯ НОЧЬ',
      continuous: 'НЕПРЕРЫВНО',
      later: 'ПОЗЖЕ',
      momentsLater: 'ЧУТЬ ПОЗЖЕ',
      sameTime: 'В ТО ЖЕ ВРЕМЯ',
    },
  },
  transition: {
    typeAria: 'Тип перехода',
    placeholder: 'Переход',
  },
  cue: {
    fallback: 'Персонаж',
  },
  combobox: {
    set: {
      aria: 'Место',
      searchAria: 'Поиск места',
    },
    character: {
      aria: 'Персонаж',
      searchAria: 'Поиск персонажа',
    },
    noMatch: 'Совпадений нет',
    create: (name: string) => `Создать «${name}»`,
  },
  card: {
    gender: 'Пол',
    age: 'Возраст',
    occupation: 'Профессия / роль',
    appearance: 'Внешность',
  },
  dragHandle: {
    reorder: 'Перетащите для изменения порядка',
    chooseType: (label: string) => `Формат: ${label}`,
  },
  selection: {
    barAria: 'Действия с выделенным текстом',
    sendToAgent: 'Отправить ИИ',
    rewrite: 'Переписать',
    rewriteAria: 'Варианты переписывания',
    rephrase: 'Перефразировать',
    tension: 'Больше напряжения',
    visual: 'Больше образности',
    sound: 'Описать звук',
    custom: 'Свой вариант',
    customPlaceholder: 'Опишите желаемую правку',
    customPromptAria: 'Опишите желаемую правку',
    customSubmit: 'Переписать выбор',
    promptPlaceholder: 'Опишите правку…',
    promptAria: 'Опишите, как изменить выделенный текст',
    send: 'Отправить инструкцию',
    more: 'Другие варианты переписывания',
    toneGroup: 'Тон',
    polish: 'Отшлифовать',
    tighten: 'Сжать',
    expand: 'Расширить',
    tone: 'Тон',
    translate: 'Перевести',
    close: 'Закрыть',
    tonePreset: {
      restrained: 'Сдержаннее',
      intense: 'Сильнее',
      colloquial: 'Разговорнее',
      literary: 'Литературнее',
    },
  },
}
