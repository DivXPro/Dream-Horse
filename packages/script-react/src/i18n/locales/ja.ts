import type { zhCN } from './zh-CN.js'

/**
 * Japanese editor chrome. Mirrors the zh-CN dictionary's shape exactly (the
 * `typeof zhCN` constraint); zh-CN remains the fallback for any key a future
 * edit adds here only on one side.
 */
export const ja: Omit<typeof zhCN, 'interaction'> = {
  playtest: {
    viewGroup: '試遊で見る',
  },
  blockType: {
    sceneHeading: 'シーン見出し',
    characterCue: 'キャラクター',
    action: 'ト書き',
    dialogue: '台詞',
    parenthetical: 'ト書き注記',
    transition: 'トランジション',
    subtitle: '字幕',
    note: 'メモ',
  },
  placeholder: {
    action: '画面を書く。Tab で書式を切り替え',
    dialogue: 'キャラクターに話させる。Tab で書式を切り替え',
    parenthetical: 'ニュアンスを補足。Tab で書式を切り替え',
    subtitle: '画面に表示する文字を書く。Tab で書式を切り替え',
    note: '制作メモを残す。Tab で書式を切り替え',
  },
  mention: {
    category: {
      all: 'すべて',
      character: 'キャラクター',
      prop: '小道具',
    },
    queryAria: '現在の検索語',
    tabsAria: '実体のカテゴリ',
    resultsAria: '実体一覧',
    noMatch: '一致する実体がありません。Enter でそのまま入力',
    createProp: (query: string) => `小道具「${query}」を作成`,
    footer: '↑↓ 選択 · Enter 挿入 · Tab カテゴリ切替 · Esc 閉じる',
  },
  heading: {
    numberAria: {
      omitted: (numberText: string) => `${numberText}（省略）— クリックで復元`,
      normal: (numberText: string) => `シーン ${numberText} — クリックで OMITTED に`,
    },
    number: {
      mark: 'OMITTED にする',
      unmark: 'OMITTED を解除',
    },
    intExt: {
      aria: '内外',
      placeholder: '内/外',
      int: '内',
      ext: '外',
      intExt: '内外',
      extInt: '外内',
    },
    set: {
      placeholder: '場所',
    },
    time: {
      aria: '時間帯',
      placeholder: '時間帯',
    },
    timeOfDay: {
      day: '昼',
      night: '夜',
      dusk: '夕暮れ',
      dawn: '夜明け',
      morning: '朝',
      afternoon: '午後',
      noon: '正午',
      evening: '宵',
      midnight: '真夜中',
      lateNight: '深夜',
      continuous: '連続',
      later: 'その後',
      momentsLater: 'まもなく',
      sameTime: '同時刻',
    },
  },
  transition: {
    typeAria: 'トランジションの種類',
    placeholder: 'トランジション',
  },
  cue: {
    fallback: 'キャラクター',
  },
  combobox: {
    set: {
      aria: '場所',
      searchAria: '場所を検索',
    },
    character: {
      aria: 'キャラクター',
      searchAria: 'キャラクターを検索',
    },
    noMatch: '一致する項目がありません',
    create: (name: string) => `「${name}」を作成`,
  },
  card: {
    gender: '性別',
    age: '年齢',
    occupation: '職業・立場',
    appearance: 'ビジュアル',
  },
  dragHandle: {
    reorder: 'ドラッグして並べ替え',
    chooseType: (label: string) => `${label}の書式を選択`,
  },
  selection: {
    barAria: '選択テキストの操作',
    sendToAgent: 'AI に送る',
    rewrite: '書き換え',
    rewriteAria: '書き換えの選択肢',
    rephrase: '別の言い方',
    tension: '緊張感を強く',
    visual: '映像的に',
    sound: '音の描写',
    custom: 'カスタム',
    customPlaceholder: '希望する書き換えを入力',
    customPromptAria: '希望する書き換えを入力',
    customSubmit: '選択範囲を書き換え',
    promptPlaceholder: '編集内容を入力…',
    promptAria: '選択テキストの編集内容を入力',
    send: '編集指示を送信',
    more: 'その他の書き換え',
    toneGroup: 'トーン',
    polish: '推敲',
    tighten: '簡潔に',
    expand: '膨らませる',
    tone: 'トーン',
    translate: '翻訳',
    close: '閉じる',
    tonePreset: {
      restrained: 'より控えめ',
      intense: 'より強烈',
      colloquial: 'より口語的',
      literary: 'より文学的',
    },
  },
}
