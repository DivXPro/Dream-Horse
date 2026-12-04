import type { InteractiveEdge, InteractiveEffect, InteractiveVariable } from '@dreamloom/script-core'
import { useTranslation } from '@/i18n'

const chinese = {
  flow: '剧情流程', flowCanvas: '剧情流程图', flowActions: '画布操作', undo: '撤销', redo: '重做',
  filterByFlow: '按流程筛选', allFlows: '全部流程',
  scenes: '场次节点', addFlow: '新增流程', flowName: '流程名称',
  deleteFlow: '删除画布', deleteFlowTitle: '确认删除画布？', noFlows: '还没有画布。',
  deleteFlowWarning: '此画布的节点、流程内变量、场次正文、分镜和制片数据将被删除。指向此画布的跳转节点和相关连线也会删除。',
  deleteFlowEntryWarning: '此画布包含项目起点。删除后需要重新设置起点。',
  projectOutline: '全剧大纲', projectOutlinePlaceholder: '写下全剧的主线、分支和结局…',
  addNode: '新增节点', addSceneNode: '新增场次节点', addFirstNode: '新增第一个节点', newScene: '新场次', variables: '变量设置', play: 'Play',
  addJumpNode: '新增跳转节点', jumpNode: '跳转节点', openJumpTarget: '打开目标节点',
  noJumpTargets: '请先在其他剧情流程中创建场次节点。',
  deleteJumpWarning: '此跳转节点及其连线将被删除。',
  projectEntry: '项目起点', chooseProjectEntry: '设置项目起点', setProjectEntry: '设为项目起点',
  projectEntryCurrent: '当前项目起点', projectEntryHint: '选择整个互动影游正式开始的场次。',
  edgeStyle: '连线样式', curveStyle: '曲线', roundedStyle: '小圆角折线',
  pickTrialNode: '选择试播节点', noTrialNodes: '请先创建场次节点。', startTrial: '开始试播',
  storyboardNeedsVideo: '请在剧本中将场次节点的播放类型设为视频，再制作分镜。',
  nodeSettings: '节点属性', nodeActions: '节点操作', edgeActions: '连线操作', nodeName: '节点名称', script: '剧本正文',
  sceneContent: '场次内容', playbackMedia: '播放素材', connections: '剧情连线', componentSection: '交互组件',
  entryTag: '起点', chooseComponent: '选择组件', changeComponent: '更换组件', configureInteraction: '配置',
  playbackRules: '播放规则', componentParameters: '组件参数', noComponent: '尚未选择交互组件',
  editEnding: '编辑结局', nodeVariables: '变量', editEntryEffects: '编辑入场更新', addEntryEffects: '添加入场更新',
  inspectorDialogHint: '修改当前节点的设置。', saveChanges: '保存',
  nodeColor: '颜色', defaultColor: '默认', currentColor: '当前颜色',
  red: '红色', brown: '棕色', green: '绿色', violet: '紫色', yellow: '黄色', blue: '蓝色', gray: '灰色', orange: '橙色', white: '白色', black: '黑色',
  editScript: '编辑剧本', done: '完成', emptyScript: '点击编写剧本正文。', video: '视频',
  videoSource: '视频来源', productionRolls: '场次胶卷', productionRollHint: '视频由这个场次的制片胶卷提供。',
  noProductionRolls: '这个场次还没有制片胶卷。', openProduction: '打开制片', volume: '胶卷',
  rollSelectedTake: '已选定成片', rollVersions: '个视频版本', rollNoVideo: '尚未选定成片',
  legacyVideoBinding: '此节点仍保留旧版手动视频；场次胶卷有可用成片时优先使用胶卷。',
  agent: 'Agent', scriptTools: '剧本工具',
  openStoryboard: '打开分镜', displayChoice: '选项呈现', list: '列表', subtitle: '字幕', cards: '卡片',
  videoAction: '片中动作', actionLabel: '动作名称', actionStart: '可触发时间（秒）', actionEnd: '关闭时间（秒，可留空）',
  actionEffects: '触发后更新', actionRule: '出现条件', addAction: '添加片中动作', removeAction: '移除片中动作',
  defaultActionLabel: '检查', invalidActionTime: '请输入有效的秒数，且结束时间晚于开始时间。',
  interactionTemplate: '交互模板', autoTemplate: '自动', standardChoice: '标准选择', followUpTemplate: '分支后追加选择',
  followUpHint: '在「出向」中打开一条选项连线，添加后续选择。',
  unlockTemplate: '密码锁', drawTemplate: '抽卡', challengeName: '挑战名称',
  challengeStart: '出现时间（秒）', challengeClose: '关闭时间（秒，可留空）', challengeTimeout: '操作时限（秒，可留空）',
  challengeFallback: '未完成时',
  invalidChallengeTime: '请输入有效时间，关闭时间必须晚于出现时间。',
  invalidChallengeTimeout: '请输入 1 到 600 秒的操作时限。',
  password: '数字密码', savePassword: '保存密码', invalidPassword: '密码需为 1 到 12 位数字。',
  passwordUnavailable: '无法计算密码摘要。', passwordSaved: '已设置 {digits} 位密码。',
  maxAttempts: '尝试次数上限', invalidAttempts: '请输入 1 到 10 的整数。',
  unlockSuccess: '解锁成功', unlockFailure: '每次有效输错', unlockLocked: '次数耗尽',
  outcome: '卡片', outcomeName: '卡片名称', weight: '权重', addOutcome: '添加卡片', removeOutcome: '移除卡片',
  invalidDrawWeight: '权重须为非负整数，卡片总权重须在 1 到 4,294,967,295 之间。',
  pity: '保底', addPity: '启用保底', removePity: '关闭保底', pityVariable: '保底计数变量',
  pityOutcome: '保底卡片', afterMisses: '连续未抽中次数', invalidAfterMisses: '请输入大于 0 的安全整数。',
  noPityVariable: '请先创建一个初值非负的整数变量。', pityManaged: '保底管理 · 只读', missingPityVariable: '保底计数变量不可用。',
  resultRoute: '结果', missingResult: '结果绑定已失效', resultTarget: '独立去向', clearResultTarget: '清除独立去向',
  inheritedTarget: '继承主选项去向', conditionalTarget: '按条件和默认线继续', acceptEffects: '选择时更新',
  interactionRenderer: '呈现组件', defaultRenderer: '播放器默认', pluginId: '组件 ID',
  pluginVersion: '组件版本', pluginConfig: '呈现配置（JSON）', savePlugin: '保存组件', removePlugin: '使用默认组件',
  choiceReferences: '选项连线 ID',
  invalidPluginConfig: '请输入有效的组件 ID、版本和 JSON 对象。',
  followUp: '后续选择', addFollowUp: '添加后续选择', removeFollowUp: '移除后续选择',
  introAudio: '开场音频', responseAudio: '回应音频', removeAudio: '移除音频', audioAttached: '已添加音频',
  uploadingAudio: '正在上传…', audioUploadFailed: '无法上传音频。请重试。',
  response: '回应', responseSettings: '配置', addResponse: '添加回应', removeResponse: '移除回应',
  responseTimeout: '回应时限（秒）', responseDefault: '超时默认回应', invalidResponseTimeout: '时限应在 1 到 60 秒之间。',
  prompt: '选择提示', ending: '结局', endingName: '结局名称',
  choose: '选项', continue: '继续', fallback: '否则', outgoing: '出向', incoming: '来向', addRoute: '添加连线',
  noTargets: '请先创建目标节点。', target: '目标节点', missingTarget: '目标已失效', routeSettings: '连线属性',
  routeName: '连线名称', routeType: '连线类型', priority: '判断顺序', earlier: '上移', later: '下移',
  locateTarget: '定位目标节点', fromNode: '起始节点', choiceOrder: '选项顺序', none: '无',
  choiceTiming: '选择出现时机', atVideoEnd: '片尾', duringVideo: '片中弹出', openAtSeconds: '出现时间（秒）',
  invalidChoiceTime: '请输入有效的秒数，且早于已设置的关闭时间。',
  defaultRoute: '无人选择时', pickDefaultRoute: '选择默认去向', noDefaultRoute: '请设置片尾默认去向。',
  multipleDefaultRoutes: '有多条无条件的「继续」。请在出向中保留一条默认去向。',
  trialFromHere: '从这里试播', trialNotice: '本轮从所选节点开始，变量使用初值。', selectedChoice: '已选择',
  fallbackOrder: '同一个节点只保留一条无条件继续，并放在所有有条件继续之后。',
  rule: '出现条件', effects: '通过后更新', enterEffects: '进入节点时更新', deleteNode: '删除节点',
  editEdge: '编辑连线', deleteEdge: '删除连线', deleteNodeTitle: '确认删除这个节点？', deleteWarning: '关联连线、场次正文和分镜也会删除。',
  operationError: '无法保存此更改。请检查关联数据。',
  filteredEmptySetDescription: '当前流程下没有布景，可切换其他流程继续查看。',
  filteredEmptyCharacterDescription: '当前流程下没有出场角色，可切换其他流程继续查看。',
  locked: '结束 Play', all: '全部', any: '任一', yes: '是', no: '否',
} as const

const english: Record<keyof typeof chinese, string> = {
  flow: 'Story flows', flowCanvas: 'Story flow canvas', flowActions: 'Canvas actions', undo: 'Undo', redo: 'Redo',
  filterByFlow: 'Filter by story flow', allFlows: 'All story flows',
  scenes: 'Scene nodes', addFlow: 'New flow', flowName: 'Flow name',
  deleteFlow: 'Delete canvas', deleteFlowTitle: 'Delete this canvas?', noFlows: 'No canvases yet.',
  deleteFlowWarning: 'This deletes the canvas nodes, flow variables, screenplay scenes, storyboard, and production data. Jump nodes targeting this canvas and related connections will also be removed.',
  deleteFlowEntryWarning: 'This canvas contains the project start. Set a new start after deleting it.',
  projectOutline: 'Project outline', projectOutlinePlaceholder: 'Outline the main story, branches, and endings…',
  addNode: 'Add node', addSceneNode: 'Add scene node', addFirstNode: 'Add your first node', newScene: 'New scene', variables: 'Variables', play: 'Play',
  addJumpNode: 'Add jump node', jumpNode: 'Jump node', openJumpTarget: 'Open destination node',
  noJumpTargets: 'Create a scene node in another story flow first.',
  deleteJumpWarning: 'This removes the jump node and its connections.',
  projectEntry: 'Project start', chooseProjectEntry: 'Choose project start', setProjectEntry: 'Set as project start',
  projectEntryCurrent: 'Current project start', projectEntryHint: 'Choose the opening scene for the interactive film.',
  edgeStyle: 'Connection style', curveStyle: 'Curved', roundedStyle: 'Rounded elbow',
  pickTrialNode: 'Choose a trial node', noTrialNodes: 'Create a scene node first.', startTrial: 'Start trial',
  storyboardNeedsVideo: 'Set a scene node’s playback type to Video in the screenplay to start storyboarding.',
  nodeSettings: 'Node properties', nodeActions: 'Node actions', edgeActions: 'Connection actions', nodeName: 'Node name', script: 'Screenplay',
  sceneContent: 'Scene content', playbackMedia: 'Playback media', connections: 'Connections', componentSection: 'Interaction component',
  entryTag: 'Start', chooseComponent: 'Choose component', changeComponent: 'Replace component', configureInteraction: 'Configure',
  playbackRules: 'Playback rules', componentParameters: 'Component settings', noComponent: 'No interaction component selected',
  editEnding: 'Edit ending', nodeVariables: 'Variables', editEntryEffects: 'Edit entry updates', addEntryEffects: 'Add entry updates',
  inspectorDialogHint: 'Edit settings for this node.', saveChanges: 'Save',
  nodeColor: 'Color', defaultColor: 'Default', currentColor: 'Current color',
  red: 'Red', brown: 'Brown', green: 'Green', violet: 'Violet', yellow: 'Yellow', blue: 'Blue', gray: 'Grey', orange: 'Orange', white: 'White', black: 'Black',
  editScript: 'Edit screenplay', done: 'Done', emptyScript: 'Click to write the screenplay.', video: 'Video',
  videoSource: 'Video source', productionRolls: 'Scene rolls', productionRollHint: 'Video comes from this scene’s production rolls.',
  noProductionRolls: 'This scene has no production rolls yet.', openProduction: 'Open production', volume: 'Roll',
  rollSelectedTake: 'Finished take selected', rollVersions: 'video versions', rollNoVideo: 'No finished take selected',
  legacyVideoBinding: 'This node still keeps a legacy manual video. A ready scene roll takes priority.',
  agent: 'Agent', scriptTools: 'Screenplay tools',
  openStoryboard: 'Open storyboard', displayChoice: 'Choice layout', list: 'List', subtitle: 'Subtitles', cards: 'Cards',
  videoAction: 'In-video action', actionLabel: 'Action name', actionStart: 'Available at (seconds)', actionEnd: 'Close at (seconds, optional)',
  actionEffects: 'Update after triggering', actionRule: 'Availability conditions', addAction: 'Add in-video action', removeAction: 'Remove in-video action',
  defaultActionLabel: 'Inspect', invalidActionTime: 'Enter valid seconds and keep the closing time after the start.',
  interactionTemplate: 'Interaction template', autoTemplate: 'Automatic', standardChoice: 'Standard choice',
  followUpTemplate: 'Branch with a follow-up',
  followUpHint: 'Open an outgoing choice connection to add a follow-up.',
  unlockTemplate: 'Password lock', drawTemplate: 'Card draw', challengeName: 'Challenge name',
  challengeStart: 'Show at (seconds)', challengeClose: 'Close at (seconds, optional)',
  challengeTimeout: 'Time limit (seconds, optional)', challengeFallback: 'If unfinished',
  invalidChallengeTime: 'Enter a valid time and keep the closing time after the start.',
  invalidChallengeTimeout: 'Enter a time limit between 1 and 600 seconds.',
  password: 'Numeric password', savePassword: 'Save password', invalidPassword: 'Use 1 to 12 digits.',
  passwordUnavailable: 'Could not compute the password digest.', passwordSaved: 'A {digits}-digit password is set.',
  maxAttempts: 'Maximum attempts', invalidAttempts: 'Enter an integer between 1 and 10.',
  unlockSuccess: 'Unlocked', unlockFailure: 'Each valid wrong guess', unlockLocked: 'Attempts exhausted',
  outcome: 'Card', outcomeName: 'Card name', weight: 'Weight', addOutcome: 'Add card', removeOutcome: 'Remove card',
  invalidDrawWeight: 'Use nonnegative whole weights with a total between 1 and 4,294,967,295.',
  pity: 'Pity guarantee', addPity: 'Enable pity guarantee', removePity: 'Disable pity guarantee', pityVariable: 'Pity counter',
  pityOutcome: 'Guaranteed card', afterMisses: 'Consecutive misses', invalidAfterMisses: 'Enter a positive safe integer.',
  noPityVariable: 'Create an integer variable with a nonnegative initial value.', pityManaged: 'Pity-managed · Read-only',
  missingPityVariable: 'The pity counter is unavailable.',
  resultRoute: 'Result', missingResult: 'Result binding unavailable', resultTarget: 'Independent destination',
  clearResultTarget: 'Clear independent destination', inheritedTarget: 'Follow the parent choice',
  conditionalTarget: 'Follow conditions or the default', acceptEffects: 'Update when chosen',
  interactionRenderer: 'Renderer', defaultRenderer: 'Player default', pluginId: 'Renderer ID',
  pluginVersion: 'Renderer version', pluginConfig: 'Renderer configuration (JSON)',
  savePlugin: 'Save renderer', removePlugin: 'Use default renderer',
  choiceReferences: 'Choice connection IDs',
  invalidPluginConfig: 'Enter a valid renderer ID, version, and JSON object.',
  followUp: 'Follow-up choices', addFollowUp: 'Add follow-up', removeFollowUp: 'Remove follow-up',
  introAudio: 'Opening audio', responseAudio: 'Response audio', removeAudio: 'Remove audio', audioAttached: 'Audio attached',
  uploadingAudio: 'Uploading…', audioUploadFailed: 'Audio upload failed. Try again.',
  response: 'Response', responseSettings: 'settings', addResponse: 'Add response', removeResponse: 'Remove response',
  responseTimeout: 'Response limit (seconds)', responseDefault: 'Default on timeout',
  invalidResponseTimeout: 'Enter a time between 1 and 60 seconds.',
  prompt: 'Choice prompt', ending: 'Ending', endingName: 'Ending name',
  choose: 'Choice', continue: 'Continue', fallback: 'Otherwise', outgoing: 'Outgoing', incoming: 'Incoming', addRoute: 'Add connection',
  noTargets: 'Create a destination first.', target: 'Destination', missingTarget: 'Destination unavailable', routeSettings: 'Connection properties',
  routeName: 'Connection name', routeType: 'Connection type', priority: 'Evaluation order', earlier: 'Move up', later: 'Move down',
  locateTarget: 'Locate destination', fromNode: 'Source', choiceOrder: 'Choice order', none: 'None',
  choiceTiming: 'Choice timing', atVideoEnd: 'At video end', duringVideo: 'During video', openAtSeconds: 'Show at (seconds)',
  invalidChoiceTime: 'Enter a valid time in seconds, before any configured closing time.',
  defaultRoute: 'If nobody chooses', pickDefaultRoute: 'Choose a default destination', noDefaultRoute: 'Set a default destination at video end.',
  multipleDefaultRoutes: 'There are multiple unconditional Continue routes. Keep one default in Outgoing.',
  trialFromHere: 'Play from here', trialNotice: 'This run starts at this node with initial variable values.', selectedChoice: 'Selected',
  fallbackOrder: 'Keep one unconditional continuation per node and place it after all conditional continuations.',
  rule: 'Conditions', effects: 'Update after following', enterEffects: 'Update on entry', deleteNode: 'Delete node',
  editEdge: 'Edit connection', deleteEdge: 'Delete connection', deleteNodeTitle: 'Delete this node?', deleteWarning: 'This also deletes connected routes, the scene screenplay, and its shots.',
  operationError: 'Could not save the change. Check its references.',
  filteredEmptySetDescription: 'No sets in this story flow. Switch to another flow to keep browsing.',
  filteredEmptyCharacterDescription: 'No characters appear in this story flow. Switch to another flow to keep browsing.',
  locked: 'Exit Play', all: 'All', any: 'Any', yes: 'Yes', no: 'No',
}

export function useInteractiveLabels(): typeof english {
  const { i18n } = useTranslation()
  return i18n.resolvedLanguage?.startsWith('zh') ? chinese : english
}

const comparisonLabel = { eq: '=', ne: '≠', gt: '>', gte: '≥', lt: '<', lte: '≤' }

export function describeInteractiveEdge(edge: InteractiveEdge, labels: typeof english, resultLabel?: string): string {
  return edge.kind === 'result' ? `${labels.resultRoute} · ${resultLabel ?? labels.missingResult}` : edge.label
}

function describeValue(value: boolean | number, labels: typeof english) {
  return typeof value === 'boolean' ? (value ? labels.yes : labels.no) : value
}

export function describeInteractiveRule(
  rule: InteractiveEdge['rule'],
  variables: readonly InteractiveVariable[],
  labels: typeof english,
): string {
  if (!rule?.checks.length) return ''
  const conditions = rule.checks.map(({ variableId, operator, value }) => {
    const variable = variables.find(({ id }) => id === variableId)
    return `${variable?.name ?? variableId} ${comparisonLabel[operator]} ${describeValue(value, labels)}`
  })
  return conditions.length === 1
    ? conditions[0]!
    : `${labels[rule.mode]} · ${conditions.join(' / ')}`
}

export function describeInteractiveEffects(
  effects: readonly InteractiveEffect[] | undefined,
  variables: readonly InteractiveVariable[],
  labels: typeof english,
): string {
  return effects?.map(({ variableId, operation, value }) => {
    const name = variables.find(({ id }) => id === variableId)?.name ?? variableId
    return `${name} ${operation === 'add' ? '+=' : '='} ${describeValue(value, labels)}`
  }).join(' / ') ?? ''
}
