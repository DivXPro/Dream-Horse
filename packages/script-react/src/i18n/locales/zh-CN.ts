/**
 * Editor chrome dictionary (zh-CN, the typed source). Every value is the exact
 * UI string previously hard-coded at the consuming call site; `en.ts` mirrors
 * this shape with English translations. Template entries are functions so
 * interpolation stays type-checked.
 */
export const zhCN = {
  /** Block-type names: the drag-handle gutter, the "turn into" format panel. */
  blockType: {
    sceneHeading: '场次',
    characterCue: '角色',
    action: '动作',
    dialogue: '台词',
    parenthetical: '括注',
    transition: '转场',
    subtitle: '字幕',
    note: '旁注',
  },
  /** Empty-block hint text (rendered by CSS via the data-placeholder attr). */
  placeholder: {
    action: '写点画面，按 Tab 可以切换格式',
    dialogue: '让角色说点什么，按 Tab 可以切换格式',
    parenthetical: '补一句语气，按 Tab 可以切换格式',
    subtitle: '写下屏幕上的字，按 Tab 可以切换格式',
    note: '留句创作备注，按 Tab 可以切换格式',
  },
  /** Unified @ entity popup: category tabs, group headers, footer hints. */
  mention: {
    category: {
      all: '全部',
      character: '角色',
      prop: '道具',
    },
    queryAria: '当前搜索词',
    tabsAria: '实体分类',
    resultsAria: '实体列表',
    noMatch: '无匹配实体，回车按原文录入',
    createProp: (query: string) => `新建道具「${query}」`,
    footer: '↑↓ 选择 · Enter 插入 · Tab 切换分类 · Esc 关闭',
  },
  /** Scene heading node view: number menu, field pickers, segment placeholders. */
  heading: {
    numberAria: {
      omitted: (numberText: string) => `${numberText}(已省略),点击恢复本场`,
      normal: (numberText: string) => `场号 ${numberText},点击标记为 OMITTED`,
    },
    number: {
      mark: '标记为 OMITTED',
      unmark: '取消 OMITTED',
    },
    intExt: {
      aria: '内景/外景',
      placeholder: '内/外',
      int: '内',
      ext: '外',
      intExt: '内外',
      extInt: '外内',
    },
    location: {
      placeholder: '地点',
    },
    time: {
      aria: '时段',
      placeholder: '时段',
    },
    timeOfDay: {
      day: '日',
      night: '夜',
      dusk: '黄昏',
      dawn: '黎明',
      morning: '清晨',
      afternoon: '午后',
      noon: '正午',
      evening: '晚上',
      midnight: '午夜',
      lateNight: '深夜',
      continuous: '连续',
      later: '稍后',
      momentsLater: '片刻之后',
      sameTime: '同时',
    },
  },
  /** Transition node view picker. */
  transition: {
    typeAria: '转场类型',
    placeholder: '转场',
  },
  /** Character cue node view / cue picker empty-state text. */
  cue: {
    fallback: '角色',
  },
  /** EntityCombobox (location/character pickers). */
  combobox: {
    location: {
      aria: '地点',
      searchAria: '搜索地点',
    },
    character: {
      aria: '角色',
      searchAria: '搜索角色',
    },
    noMatch: '无匹配条目',
    create: (name: string) => `创建「${name}」`,
  },
  /** DefaultCharacterCard profile field labels. */
  card: {
    gender: '性别',
    age: '年龄',
    occupation: '职业/身份',
    appearance: '形象',
  },
  /** Block drag-handle gutter chrome. */
  dragHandle: {
    reorder: '拖动以调整顺序',
    chooseType: (label: string) => `选择${label}格式`,
  },
  /** Selection action bar: rewrite menu, AI edit, close. */
  selection: {
    barAria: '选中文字的操作',
    rewrite: '改写',
    rewriteAria: '改写选项',
    promptPlaceholder: '描述修改…',
    promptAria: '描述你想如何修改选中文字',
    send: '发送修改指令',
    more: '更多改写方式',
    toneGroup: '语气',
    polish: '润色',
    tighten: '精简',
    expand: '扩写',
    tone: '语气',
    translate: '翻译',
    custom: '用 AI 编辑',
    close: '关闭',
    tonePreset: {
      restrained: '更克制',
      intense: '更强烈',
      colloquial: '更口语',
      literary: '更文学',
    },
  },
}
