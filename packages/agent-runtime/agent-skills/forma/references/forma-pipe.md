# Forma-Pipe 语法与造型配方

本页参考 [Forma 官方 Skill](https://github.com/wrong-nebula/forma/blob/v0.4.5/SKILL.md)，示例适配梦马按需获取的 `forma-3d@0.4.5`。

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
| 镂空或连接实体 | `cut(_cutter)`、`add(_solid)`、`intersect(_solid)`。切穿时让刀具两端稍微伸出，合并时让实体有重叠体积 |
| 倒角与挖空容器 | `bevel(vertical, 0.02, segs=2)`、`shell(0.03, open_top=true)`。边用 `vertical`、`top_rim` 等语义选择器 |
| 上色与区分用料 | `mat("painted_wood", color=(0.32, 0.48, 0.62), roughness=0.65)`。`color` 是 0–1 的 sRGB，按部件设材质 |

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
