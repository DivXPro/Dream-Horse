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
  interaction: {
    commands: '交互命令',
    choiceGroup: '选择组',
    choiceMarker: '选择',
    choiceOption: '选项',
    choiceJoin: '汇合',
    jump: '跳转',
    interactiveEnd: '结局',
    prompt: '观众选择',
    optionText: '输入选项文案',
    endingText: '输入结局名称',
    addOption: '添加选项',
    duplicate: '复制选择组',
    removeGroup: '删除选择组',
    removeOption: '删除选项',
    remove: '删除',
    moveUp: '选项上移',
    moveDown: '选项下移',
    expand: '展开分支',
    collapse: '折叠分支',
    rules: '选项规则',
    once: '仅可选择一次',
    fallback: '无可用选项时自动选择',
    requireTrue: '需要为真',
    requireFalse: '需要为假',
    setTrue: '选择后设为真',
    setFalse: '选择后设为假',
    flagPlaceholder: '多个状态用逗号分隔',
    done: '完成',
    cancel: '取消',
    target: '跳转目标',
    searchTarget: '搜索场名或正文',
    editScene: '编辑场次',
    selectTarget: '选择跳转目标',
    missingTarget: '跳转目标已失效',
    unnamedTarget: '空白剧本块',
    follow: '前往跳转目标',
    back: '返回跳转处',
    incomplete: '分支边界不完整',
    actionHint: '写点画面 · Tab 切换角色、选择等格式',
    sceneTarget: (number: number, title: string) => `第 ${number} 场 · ${title}`,
    choiceCount: (count: number) => `${count} 个选择组`,
  },
  playtest: {
    viewGroup: '在试玩中查看',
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
    set: {
      placeholder: '布景',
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
  /** EntityCombobox (set/character pickers). */
  combobox: {
    set: {
      aria: '布景',
      searchAria: '搜索布景',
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
    sendToAgent: '发送给 AI',
    rewrite: '改写',
    rewriteAria: '改写选项',
    rephrase: '换个说法',
    tension: '更有张力',
    visual: '更有画面感',
    sound: '描写声音',
    custom: '自定义',
    customPlaceholder: '描述你想要的改写',
    customPromptAria: '描述你想要的改写',
    customSubmit: '改写选区',
    promptPlaceholder: '描述修改…',
    promptAria: '描述你想如何修改选中文字',
    send: '发送修改指令',
    more: '更多改写方式',
    toneGroup: '语气',
    polish: '润色',
    tighten: '缩写',
    expand: '扩写',
    tone: '语气',
    translate: '翻译',
    close: '关闭',
    tonePreset: {
      restrained: '更克制',
      intense: '更强烈',
      colloquial: '更口语',
      literary: '更文学',
    },
  },
}
