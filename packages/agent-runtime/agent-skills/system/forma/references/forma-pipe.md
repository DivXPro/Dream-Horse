# Forma-Pipe 语法与造型配方

本页参考 [Forma 官方 Skill](https://github.com/wrong-nebula/forma/blob/v0.4.5/SKILL.md)，示例适配梦马按需获取的 `forma-3d@0.4.5`。

造型顺序、模块尺寸和验收方法参考 [Blender 硬表面建模](https://github.com/EL4CTEO/blender-skills/tree/main/skills/blender-hardsurface-modeling)、[模块化环境](https://github.com/EL4CTEO/blender-skills/tree/main/skills/blender-environment-kits)和[资产质检](https://github.com/EL4CTEO/blender-skills/tree/main/skills/blender-asset-qa)。

## 编写脚本

- 一条 `部件名 = 几何 | 操作 | 操作` 定义一个部件。管道从左到右执行，`|` 可放到下一行。尺寸可先用 `width = 1.8` 这类标量定义，再传给各个部件。
- 全场景导出会把命名部件一起装进一个 GLB。不同用料或可单独描述的部件分别命名即可。临时刀具用 `_` 开头，例如 `_opening`，避免随模型导出。
- 图元默认以原点为中心。用 `align(z, min, 0)` 贴地，再用 `move(x, y, z)` 调整模型内部位置。`rot(rx, ry, rz)` 的角度用度。坐标由 GLB 导出自动转换，Forma 的 `+Z` 对应布景台的 `+Y`，Forma 的 `+Y` 对应布景台的 `−Z`。脚本里的移动用于部件之间的相对定位，工具的 `position` 用于摆放整个模型。
- 保持脚本自包含。摄影棚通过 WASM 运行，场景中的模型和本机路径无法通过 `load()` 传入。已有资产的摆放走摄影棚模型库。

## 常用操作

| 造型需求 | Forma-Pipe |
| --- | --- |
| 板材、箱体、柱和球 | `box(width, depth, height)`、`cyl(radius, height, segs=24)`、`sphere(radius)` |
| 沿 Z 轴拉伸闭合轮廓 | `extrude2d([(x1,y1), (x2,y2), (x3,y3)], z0, z1)`，按轮廓顺序给点，由引擎闭合 |
| 瓶罐、柱脚、把手 | 用 `revolve([(r,z), ...], segs=24)` 将径向截面绕 Z 轴旋转。用 `arc_tube` 做弧形把手，直管转折可用 `tube` |
| 镂空或连接实体 | `cut(_cutter)`、`add(_solid)`、`intersect(_solid)`。切穿时让刀具两端稍微伸出，合并时让实体有重叠体积。用 `cut(_hole, at=[...])` 批量定位同尺寸的孔 |
| 倒角与挖空容器 | `bevel(vertical, 0.02, segs=2)`、`shell(0.03, open_top=true)`。用 `vertical`、`top_rim` 等选择器指定要处理的边。空心外壳先倒角再抽壳 |
| 接触面和重复件 | 用 `on(base)` 把部件放在基座顶面。用 `pattern_linear(n, step=(dx,dy,dz))` 布置等距栏杆、格栅和窗棂。成套构件共用厚度、步距和对齐基准 |
| 上色与区分用料 | `mat("painted_wood", color=(0.32, 0.48, 0.62), roughness=0.65)`。`color` 是 0–1 的 sRGB。按部件设色，以 `roughness` 区分哑光和光滑表面，以 `metallic` 表达裸露金属 |

## 双材质柜台

分别定义柜身和台面。台面底部放在柜身顶面高度，整体占地中心在原点。

```forma
base_height = 0.90
body = box(1.80, 0.70, base_height) | align(z, min, 0)
  | mat("painted_wood", color=(0.26, 0.36, 0.32), roughness=0.65)
top = box(2.00, 0.80, 0.08) | align(z, min, 0) | move(0, 0, base_height)
  | mat("oak", color=(0.62, 0.43, 0.25), roughness=0.52)
```

## 拱形布景门洞

用矩形和横放的圆柱组成临时刀具。圆柱中心位于门洞起拱高度，矩形延伸到圆柱内部，刀具贯穿墙体厚度并伸到墙底以下。

```forma
radius = 0.65
spring_height = 1.85
cut_depth = 0.50
_lower = box(2 * radius, cut_depth, spring_height + 0.10)
  | align(z, min, -0.10)
_upper = cyl(radius, cut_depth, segs=32, axis=y) | move(0, 0, spring_height)
_opening = _lower | add(_upper)
wall = box(3.00, 0.24, 2.75) | align(z, min, 0)
  | cut(_opening)
  | mat("plaster", color=(0.75, 0.68, 0.57), roughness=0.88)
```

## 分盖设备箱

箱身与盖板共用尺寸。外边用小倒角接光，盖板略宽于箱身，形成可见的接缝。用 `on(body)` 让盖板随箱身高度变化贴合顶面。需要在摄影棚单独开盖时，将两部分分别入库和摆放。

```forma
width = 0.48
depth = 0.32
height = 0.22
edge = 0.012
body = box(width, depth, height, z0=0)
  | bevel(vertical, edge, segs=2)
  | mat("painted_metal", color=(0.18, 0.24, 0.30), roughness=0.46)
lid = box(width + 0.012, depth + 0.012, 0.022)
  | bevel(vertical, edge, segs=2)
  | on(body)
  | mat("powder_coat", color=(0.25, 0.31, 0.37), roughness=0.64)
```

## 批量穿孔面板

同一把圆柱刀具在三个中心位置贯穿板材。能读取 Forma 执行诊断时，用 `section` 在板材中高处核对结果。本例预期有四个闭环，即一个外轮廓和三个通孔。

```forma
thickness = 0.024
mid = thickness / 2
_hole = cyl(0.018, 0.09, segs=16)
panel = box(0.36, 0.18, thickness, z0=0)
  | cut(_hole, at=[(-0.12, 0, mid), (0, 0, mid), (0.12, 0, mid)])
  | mat("dark_steel", color=(0.28, 0.31, 0.34), metallic=0.75, roughness=0.34)
section(panel, mid)
```

## 旋转轮廓与等距栏杆

用一条半径—高度轮廓塑造立柱的粗细变化。阵列共用步距，横梁长度由根数、步距和两端余量计算，便于改长短时保持一致。

```forma
count = 5
spacing = 0.18
end_margin = 0.07
span = (count - 1) * spacing
rail_width = span + 2 * end_margin
balusters = revolve([(0,0), (0.04,0), (0.04,0.06), (0.023,0.09),
    (0.018,0.34), (0.028,0.39), (0.028,0.45), (0,0.45)], segs=16)
  | move(-span / 2, 0, 0)
  | pattern_linear(count, step=(spacing,0,0))
rail = box(rail_width, 0.08, 0.045, z0=0.45)
  | bevel(vertical, 0.008, segs=2)
```

## 几何与画面验收

1. 严格模式报告错误时，先检查报错部件的刀具是否贯穿、合并实体是否有重叠，以及倒角宽度是否超出局部厚度。能读到诊断时，可用包围盒核对总尺寸和落地点，有孔的部件可用截面核对孔数。
2. 模型挂载后，先从目标机位看轮廓和材质，再从侧面或斜上方检查支撑面、悬空、穿插及部件是否遗漏。两层可见表面重叠引起共面闪烁时，按真实结构把它们错开或合为一层。
3. 以目标机位能分辨的细节决定曲面分段和重复数量。发现圆弧轮廓有明显折角时，提高该曲面的 `segs`。远景略去看不见的紧固件、浅槽和微小倒角。
