export const CONCEPT = "一座电影制片装配机：剧本页进入后，选角转台、微缩布景台和道具工坊各自造出实体素材，台车把三路素材送入镜头装配位，摄影机拍下顺序关键帧，放映机收卷成片。";

export const PART_LIST = [
  ["机座", ["铸铁底板", "四组调平脚垫", "四根脚柱", "四只锁紧螺母", "周边槽", "四颗角螺钉", "前缘标尺", "铭牌", "铭牌螺钉", "运输槽", "双导轨", "十五根滚筒", "五根横梁", "四个护角"]],
  ["剧本进给", ["弹簧托纸盘", "四页剧本", "两块进纸侧板", "两根进纸辊", "两只轴承", "压纸桥", "压纸旋钮", "移动剧本页"]],
  ["角色生成", ["选角机座", "旋转铸造台", "扫描门左右柱", "扫描门顶梁", "升降扫描环", "四个演员底座", "林澜的腿/裙/躯干/双臂/头/发型", "周野的腿/躯干/双臂/头/短发", "苏琪的腿/裙/躯干/双臂/头/长发型", "陈默的腿/躯干/双臂/头/短发", "选角柔光箱", "柔光箱支架", "柔光箱底座", "调焦旋钮"]],
  ["场景生成", ["布景升降台", "房屋地基", "房屋墙体", "三角屋顶", "门", "两扇窗", "树干", "三团树冠", "路灯杆", "路灯头", "龙门左右柱", "龙门顶梁", "移动打印头", "场景柔光箱", "柔光箱支架"]],
  ["道具生成", ["道具工作台", "三件道具托盘", "提灯底座", "提灯玻璃罩", "提灯顶盖", "提灯提手", "书本封面", "书本纸页", "雨伞杆", "雨伞伞面", "冲压机左右柱", "冲压机顶梁", "升降压头", "手轮"]],
  ["镜头装配", ["台车双轨", "运输台车", "四只台车轮", "镜头托盘", "男女微缩演员", "微缩房屋", "微缩提灯", "场记板底板", "场记板上板", "剪辑台", "剪辑转轮", "四颗剪辑键", "四张分镜卡"]],
  ["摄影生成", ["摄影移动车", "四只移动车轮", "云台", "摄影机机身", "顶部手柄", "遮光斗", "四组镜筒环", "跟焦轮", "机顶监视器", "监视器屏幕", "五颗机身按钮", "任务进度屏"]],
  ["成片收卷", ["放映机座", "放映机机身", "供片片盘", "收片片盘", "两只片盘轮毂", "十二条片盘辐条", "片门", "四帧胶片", "试片监视器", "成片画面", "收卷手轮"]],
];

export const MODEL = {
  sceneCount: 1,
  scriptBlocks: 6,
  characterCount: 4,
  locationCount: 1,
  propCount: 3,
  shots: [3, 3, 4, 2],
  phases: [
    { id: "script", title: "剧本文档", seconds: 3.2 },
    { id: "assets", title: "角色 / 场景 / 道具", seconds: 7.2 },
    { id: "storyboard", title: "分镜与镜头定稿", seconds: 4.2 },
    { id: "assembly", title: "三路素材镜头装配", seconds: 5.2 },
    { id: "capture", title: "摄影机按序拍摄", seconds: 4.2 },
    { id: "render", title: "异步视频生成", seconds: 5.2 },
    { id: "output", title: "成片与尾帧接力", seconds: 4.2 },
  ],
};

export const TOTAL_SECONDS = MODEL.shots.reduce((sum, value) => sum + value, 0);
export const PART_COUNT = PART_LIST.reduce((sum, [, parts]) => sum + parts.length, 0);

const clamp = (value) => Math.min(1, Math.max(0, value));
const smooth = (value) => { const x = clamp(value); return x * x * (3 - 2 * x); };
const ease = (value) => 1 - Math.pow(1 - clamp(value), 3);
const staged = (progress, index, count, span = 0.58) => smooth((progress - index * (1 - span) / Math.max(1, count - 1)) / span);

export function frameAt(phase, elapsed) {
  const seconds = Math.max(0, elapsed);
  const p = clamp(seconds / MODEL.phases[phase].seconds);
  const actors = MODEL.shots.map((_, index) => phase > 1 ? 1 : phase === 1 ? staged(p, index, 4, 0.62) : 0.22);
  const location = phase > 1 ? 1 : phase === 1 ? smooth((p - 0.08) / 0.72) : 0.22;
  const props = [0, 1, 2].map((index) => phase > 1 ? 1 : phase === 1 ? staged(p, index, 3, 0.64) : 0.22);
  let carrierX = -72;
  if (phase === 3) carrierX = -72 + 96 * ease(p);
  if (phase === 4) carrierX = 24 + 46 * ease(p);
  if (phase >= 5) carrierX = 70;
  const assembled = phase > 3 ? 1 : phase === 3 ? smooth(p / 0.72) : 0;
  const capture = phase === 4 ? p : phase > 4 ? 1 : 0;
  const job = phase === 5 ? p : phase > 5 ? 1 : 0;
  const shutter = phase === 4 ? Math.max(0, 1 - Math.abs(p - 0.58) / 0.12) : 0;
  const output = phase === 6 ? p : 0;
  const generatedCount = actors.filter((value) => value > 0.92).length;
  const propCount = props.filter((value) => value > 0.92).length;
  let readout = `输入 · ${MODEL.sceneCount} 场 / ${MODEL.scriptBlocks} 个正文块`;
  if (phase === 1) readout = `独立生成 · 角色 ${generatedCount}/4 · 场景 ${location > 0.92 ? 1 : 0}/1 · 道具 ${propCount}/3`;
  if (phase === 2) readout = `分镜 · ${Math.max(1, Math.ceil(p * 4))}/4 镜 · 共 ${TOTAL_SECONDS} 秒`;
  if (phase === 3) readout = `镜头装配 · ${Math.round(assembled * 3)}/3 类素材已到位`;
  if (phase === 4) readout = `顺序关键帧 · ${Math.min(4, Math.floor(capture * 4) + 1)}/4 · 12 秒时间轴`;
  if (phase === 5) readout = job < 0.12 ? "视频任务 · queued" : job < 0.9 ? `视频任务 · running ${Math.round(job * 100)}%` : "视频任务 · succeeded";
  if (phase === 6) readout = `成片 · 4 镜 / 12 秒 · 收卷 ${Math.round(output * 100)}%`;
  return {
    p, actors, location, props, carrierX, assembled, capture, job, shutter, output,
    storyboard: phase === 2 ? p : phase > 2 ? 1 : 0.35,
    scan: phase === 1 ? 9 + 30 * smooth(p) : 39,
    printhead: phase === 1 ? -18 + 36 * smooth(p) : 18,
    press: phase === 1 ? 6 * (1 - smooth((p - 0.25) / 0.45)) : 0,
    reel: phase === 6 ? output * Math.PI * 8 : phase > 5 ? 0 : job * Math.PI * 2,
    filmFrames: phase >= 6 ? 4 : Math.min(4, Math.floor(capture * 4)),
    readout,
  };
}

export const DETAILS = [
  "剧本文档保留场景标题、动作、角色提示与台词等结构化正文块；本图用一场六块作为演示输入。",
  "三座工位各自出件：两男两女的选角转台、房屋与树木的微缩布景、提灯/书本/雨伞道具。对应项目的角色形象、场景堪景图和道具设定图任务，生成后回填各自实体档案。",
  "每个分镜有独立镜头卡和定稿图；演示一卷四个镜头，时长 3 + 3 + 4 + 2 = 12 秒。",
  "运输台车把角色、场景与道具汇入同一镜头托盘。实际制片按场景、胶片和镜头顺序组织时间轴，并选择本卷参考素材。",
  "遮光斗、跟焦轮和场记板完成镜头装配；定稿帧可按视频模型能力作为顺序关键帧，不支持时降级为首帧加文字时间轴。",
  "客户端组装镜头 brief，服务端合成提示词并通过异步任务生成视频；读数演示 queued → running → succeeded，不表示真实任务耗时。",
  "成片保存为工作区素材并收卷；尾帧提取成功时，可保存为下一卷连续生成的接力素材。",
];
