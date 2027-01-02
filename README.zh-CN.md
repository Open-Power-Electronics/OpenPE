<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="public/brand/openpe-lockup-dark.png">
    <source media="(prefers-color-scheme: light)" srcset="public/brand/openpe-lockup.png">
    <img src="public/brand/openpe-lockup.png" alt="OpenPE" width="260">
  </picture>
</p>

<p align="center">
  <a href="https://github.com/Open-Power-Electronics/OpenPE/actions/workflows/ci.yml"><picture><source media="(prefers-color-scheme: dark)" srcset="https://img.shields.io/github/actions/workflow/status/Open-Power-Electronics/OpenPE/ci.yml?branch=main&amp;style=flat-square&amp;label=CI&amp;labelColor=30363d"><img src="https://img.shields.io/github/actions/workflow/status/Open-Power-Electronics/OpenPE/ci.yml?branch=main&amp;style=flat-square&amp;label=CI" alt="CI status"></picture></a>
  <a href="https://github.com/Open-Power-Electronics/OpenPE/releases"><picture><source media="(prefers-color-scheme: dark)" srcset="https://img.shields.io/github/v/release/Open-Power-Electronics/OpenPE?style=flat-square&amp;label=release&amp;labelColor=30363d"><img src="https://img.shields.io/github/v/release/Open-Power-Electronics/OpenPE?style=flat-square&amp;label=release" alt="Latest release"></picture></a>
  <a href="LICENSE"><picture><source media="(prefers-color-scheme: dark)" srcset="https://img.shields.io/badge/license-Apache--2.0-blue?style=flat-square&amp;labelColor=30363d"><img src="https://img.shields.io/badge/license-Apache--2.0-blue?style=flat-square" alt="Apache-2.0 license"></picture></a>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://img.shields.io/badge/platform-Windows%20x64%20%7C%20macOS%20arm64%20%7C%20Linux%20x64-465363?style=flat-square&amp;labelColor=30363d">
    <img src="https://img.shields.io/badge/platform-Windows%20x64%20%7C%20macOS%20arm64%20%7C%20Linux%20x64-lightgrey?style=flat-square" alt="Windows x64、macOS arm64 和 Linux x64 安装包">
  </picture>
</p>

<p align="center">
  <a href="https://open-power-electronics.github.io/">官网</a> ·
  <a href="https://github.com/Open-Power-Electronics/OpenPE/releases">下载</a> ·
  <a href="docs/README.md">文档</a> ·
  <a href="CONTRIBUTING.md">参与贡献</a>
</p>

<p align="center">
  <a href="README.md">English</a> · <b>简体中文</b>
</p>

> 本文为 [README.md](README.md) 的简体中文翻译，所链接的项目文档为英文。

OpenPE 是面向电力电子工程师的开源 AI 原生桌面工作台。原理图（Schematic）、PCB 布局（Layout）、整板装配（Assembly）和源文件编辑器（Source）直接使用本地[原始工程文件](docs/projects/README.md#project-files)，共用一份撤销历史。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/workspace-dark.webp">
  <img src="assets/readme/workspace.webp" alt="OpenPE 中的 EMC Flyback 工程，左侧是 Agent 侧栏，中间是 PCB 布局，右侧显示变压器 T1 的属性">
</picture>

## 开始使用

从 [GitHub Releases](https://github.com/Open-Power-Electronics/OpenPE/releases) 下载 Windows x64、macOS arm64 或 Linux x64 安装包。系统要求和首次启动步骤见[安装指南](docs/DEVELOPMENT.md#install-the-app)。也可以[从源码运行](docs/DEVELOPMENT.md#run-from-source)。

### 打开工程

- **直接编辑。** 在 **Open project** 中选择 KiCad 工程（`.kicad_pro`）或 PCB（`.kicad_pcb`）。OpenPE 会一起读取关联的原理图、板文件、库和同名 FreeCAD 装配（`.FCStd`）。单独打开没有配套工程的 PCB 时，首次保存需要选择工程位置。
- **导入副本。** 通过 **File → Import Altium Designer…** 或 **Open project** 选择 `.PrjPcb`、`.SchDoc` 或 `.PcbDoc`。可同时选择多张图纸和一块 PCB。核对[导入报告和限制](docs/projects/README.md#altium-designer-import)后，在所选父目录下新建可编辑的 KiCad 工程，原始 Altium 文件保持不变。
- **左右分屏。** 点击视图标签栏右侧的 [Split editor](docs/design/shell.md#split-editor)，即可并排查看同一工程的两个视图。两侧都有 Schematic、Layout、Assembly 和 Source 四个标签。关闭任一侧，另一侧就会恢复全宽。
- **保存。** 在 Source 中直接修改工程文本。**Save** 写回当前工程，未改动的设计文件逐字节保留。使用 **Save as** 创建单独的工作副本。[文件支持范围与保存规则](docs/projects/README.md)

### 试用示例

在 **Home → Examples** 选择[示例工程](docs/examples/README.md#catalog)。点击任意项目卡片左上角的星星，即可将项目收藏到 Examples 最前面。再次点击可取消收藏。首页默认显示 3 个最近项目和 6 张 Examples 卡片。左右滑动或点击箭头即可查看更多。在 **Settings → Appearance → Home** 中点选列数预览卡，即可设置首页每行显示的卡片数。桌面版直接打开原文件。想保留原示例，请先用 **Save as** 另存。装有 Git 时，OpenPE 会为打开的示例准备[本地版本历史](docs/projects/version-history.md#per-project-opening-and-concurrency)。浏览器开发版打开的是可编辑副本。

从 [EMC Flyback](docs/examples/emc-flyback.md#loop-tags) 的原边回路开始，在原理图和 Layout 中追踪同一组元件，再到 Assembly 中[查看外壳结构](docs/examples/emc-flyback.md#enclosure-cad)。九个精选工程中包括 LM5116 降压、ADP1074 正激和 LT8710 SEPIC。全部工程均配有可编辑外壳，并自带[瞬态仿真](docs/examples/TESTBENCHES.md#power-hardware-transients)所需的模型。目录中还包括九个[控制器参考电路](docs/examples/README.md#reference-circuits)。

制作实物前请阅读各工程的[验证范围及限制](docs/examples/README.md#verification-limits)。

## 亮点

<table>
  <tr>
    <td width="33%" valign="top">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="assets/readme/primary-loop-schematic.webp">
        <img src="assets/readme/primary-loop-schematic-light.webp" alt="OpenPE 原理图中高亮的原边回路，包括 C5、C6、T1、Q1 和 R4">
      </picture>
      <p><b>原理图与仿真。</b>编辑电路、绘制符号，用 ngspice 做瞬态仿真，或用 Pulsim 做采样控制闭环仿真。</p>
    </td>
    <td width="33%" valign="top">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="assets/readme/primary-loop-layout.webp">
        <img src="assets/readme/primary-loop-layout-light.webp" alt="OpenPE PCB 布局中高亮的同一组元件、走线和铺铜">
      </picture>
      <p><b>PCB 布局。</b>手动布局布线，自行或借助 Agent 绘制封装和 STEP 模型。</p>
    </td>
    <td width="33%" valign="top">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="assets/readme/model-cad.jpg">
        <img src="assets/readme/model-cad-light.jpg" alt="OpenPE Assembly 渲染的整板装配，带通风槽的透明盖板下方是电路板和安装件">
      </picture>
      <p><b>Assembly（整板装配）。</b>查看三维整板，将实体关联到封装，并<a href="docs/examples/emc-flyback.md#rebuild-in-assembly">设计外壳</a>。</p>
    </td>
  </tr>
</table>

## 与 Agent 协作

OpenPE 自动检测本机的 Codex、Claude Code、DeepSeek Harness、Pi 和 Antigravity CLI。在 **Settings → Agents** 中可查看路径、选择可信的 CLI 或恢复自动检测。请通过对应的服务商登录。

兼容的 Agent 可通过[权限受限的工具](docs/agent/tools.md)查看当前工程、提出原理图、PCB 和装配修改建议，或运行受支持的仿真。在 Review 模式下，由你决定采纳哪些修改。

点击 **Toggle sidebar** 可收起或展开对话，草稿会保留。

输入 `@` 引用元件、网络或图纸，点击已发送的引用即可定位。在行首输入 `/` 可新建会话或停止生成。

点击 **Attach files**、拖入文件或粘贴截图。发送前可预览图片、PDF 提取文本和受支持的 UTF-8 文件。详见[附件限制](docs/agent/chat.md#chat-attachments)。

[Direct Mode](docs/agent/README.md#direct-mode)仅用于对话，可发送选定的原生文件。你选择的服务商会收到你发送的提示词和上下文。

无需 Agent 也能手动编辑和运行[受支持的仿真](docs/README.md#analysis)。OpenPE 内置 Open CASCADE、ngspice、Pulsim、Gmsh 和 Elmer。

## 功能

- **本地检查和制造文件。** 无需安装 KiCad，即可运行只读的 [ERC、DRC 和装配规则检查（ARC）](docs/rules/README.md)，并[导出 Gerber X2、Excellon 和板框 DXF](docs/projects/export.md#manufacturing-export)。
- **层级原理图。** 复用子图时，各实例有独立位号。可按路径或层级树切换图页，用 ERC 检查引脚与端口是否匹配，并将封装和网络同步到 Layout。[层级支持范围](docs/projects/electrical.md#schematic-hierarchy)
- **绘制元器件。** 在 Draw component 中，用 Symbol 绘制符号、Footprint 绘制焊盘和封装图形、Model 创建 STEP 模型。Model 与 Assembly 共用[草图、拉伸、切削和边角处理工具](docs/assembly/cad.md)。
- **PCB 泪滴。** 在 Layout 中按网络或整板添加、替换或移除焊盘、过孔和走线变宽处的[泪滴](docs/layout/zones.md#teardrops)。一次即可撤销整个操作。
- **元件标签与网络。** 在 **Properties → Setup** 分配标签，通过 **Visualization → Tags** 跨编辑器追踪导线、[PCB 走线和铺铜](docs/layout/display.md#tag-connections)，或用 **Visualization → Nets** 查看网络分支。[高亮操作说明](docs/design/panels.md#properties-visualization-and-selection)
- **装配文件。** 将同名 `.FCStd` 与 KiCad 工程放在一起，也可导出 STEP。在 OpenPE、KiCad 和 [FreeCAD](docs/examples/emc-flyback.md#edit-in-freecad-and-return-to-assembly) 之间切换前，请先保存并关闭工程。
- **装配检查。** 查看[焊盘与连接](docs/assembly/README.md#assembly-tag-inspection)、调整高亮透明度，或用[爆炸视图](docs/assembly/README.md#exploded-presentation)分层查看，元件实际位置保持不变。
- **[装配渲染](docs/assembly/rendering.md#render-settings-and-output)。** 在 Views → Render 调整采样次数、分辨率和灯光角度，在 Settings → Workspace → Render 设置颜色和光照强度，完成后可导出 PNG。
- **默认本地。** 独立管理工程与对话，恢复草稿。在原理图、Layout 或 Assembly 左下角选择 [**Review**](docs/projects/version-history.md#review-mode)，回放你和 Agent 的编辑操作或比较版本。选择 **Restore this point** 并确认后，整个工程会回到选定的已完成步骤，永久舍弃本次会话中此后的修改。Commit 在本地 Git 中保存一个工程快照，并清除截至此次提交的内存回放记录。

## 内置插件

<!-- prettier-ignore -->
| 插件 | 作用 | 边界 |
| --- | --- | --- |
| [SPICE](docs/plugins/spice-simulation.md) | 在 Properties → Setup 标记 #SPICE，用 ngspice 47 运行瞬态仿真 | 仅供设计分析，不作为生产验证 |
| [Pulsim](docs/plugins/power-simulation.md) | 对标有 #Pulsim 的元件做仿真，支持可编程激励源、采样控制、移相或互补 PWM | 限定的 RLC、二极管和理想开关模型，不执行 MCU 固件 |
| [Layout Thermal](docs/plugins/layout-thermal.md) | 用 Gmsh 和 Elmer 估算 PCB 稳态温度 | 不计算结温和气流 |
| [Layout Parasitics](docs/plugins/layout-parasitics.md) | 测量端子对或[带标签的路径](docs/plugins/layout-parasitics.md#measuring-tagged-routes)，生成 SPICE 子电路或可编辑的 R/L 区块 | 假设焊盘为理想导体，单条路径的测量无法给出回路电感 |
| [Power Integrity](docs/plugins/power-integrity.md) | 按层显示直流电压和电流密度，报告供电及回流压降、负载电压和铜损 | 一个理想电源，最多 16 个恒流负载 |
| [EMC Analysis](docs/plugins/emc-analysis.md) | 根据 PCB 几何形状报告 EMC 风险 | 不评定辐射或合规性 |
| [PE Layout Skill](docs/plugins/pe-layout-skill.md) | 为 Agent 提供电力电子 PCB 设计指导 | 不提供自动布线 |

在 [Plugins](docs/plugins/README.md) 中可以启用或停用功能，管理受支持的 Agent 扩展。[本地插件 SDK](docs/plugins/SDK.md) 介绍了如何声明输入参数、按需申请工程读取权限，并注册只读命令。

在原理图工具栏点击 **Add component** 旁的 **Download SPICE models**，将[厂商模型](docs/plugins/spice-simulation.md#download-spice-models)添加到本地库。在元件属性中可以选择本地模型或受支持的默认模型，也可以点击 **File** 旁的星光图标，起草请求，让 Agent 设计包含该元件模型的 `.lib` 文件。运行仿真需要受支持的电路和[经过验证的模型](docs/plugins/spice-simulation.md#reviewed-manufacturer-models)。

新工程中的 SPICE 默认保存精简波形。如需将 SPICE 结果导入 Power Integrity，请在运行前勾选 **Keep full waveforms**。详见[分析工具与适用范围](docs/README.md#analysis)。

## 软件架构

图形界面和 Agent 共用[统一 API](docs/API.md)。Core 校验手动修改和已批准的 Agent 提案，将两者计入同一份撤销历史。[查看详细架构](docs/ARCHITECTURE.md#architecture-layers)

<p align="center">
  <img src="assets/readme/architecture.svg" width="600" alt="图形界面通过上下文管理模块向 Agent 提供信息。两者通过统一 API 调用工程核心和插件。">
</p>

OpenPE 自带[离线 KiCad 元件库](docs/components/README.md#resources-and-preparation)。内置的 [Rust/WebAssembly 内核](docs/architecture/repository.md#rust-and-webassembly) 解析较大的 KiCad 文件，并在原理图中查找导线接触点。在 PCB 布局中，它检查电气接触和间距，计算铺铜轮廓并生成[飞线](docs/layout/display.md#airwires-and-copper-display)。布局和装配视图共用它将板面划分为三角网格。装配视图还用它判断爆炸图中元件的分离方向，并为渲染构建三角形索引。

原理图和 PCB 布局支持 [WebGPU 或 SVG](docs/architecture/rendering.md)。在支持的铜层上，WebGPU 可以直接更新高亮颜色，无需重建三角网格。整板装配和 STEP 预览需要 WebGPU。

## 文档

从[文档索引](docs/README.md)按功能查找操作指南，或直接浏览[示例工程](docs/examples/README.md#catalog)和[插件目录](docs/plugins/README.md#catalog)。

[API 参考](docs/API.md) · [系统架构](docs/ARCHITECTURE.md) · [界面设计](DESIGN.md) · [开发指南](docs/DEVELOPMENT.md)

## 参与贡献

[贡献指南](CONTRIBUTING.md)介绍了问题反馈方式和核心团队的开发流程。

## 团队

OpenPE 由全球多所高校的贡献者共同开发。

**贡献者：** [Xiao Yang](https://fleaxiao.github.io/) · [Yukang Zhu](https://kaynezhu.github.io/) · [Wenhao Deng](https://w3nhao.github.io/) · [Tian Xia](https://github.com/Lunar13737) · [Chengmin Li](https://www.tue.nl/en/research/researchers/chengmin-li) · [Dongsheng Yang](https://www.tue.nl/en/research/researchers/dongsheng-yang) · [Tailin Wu](https://tailin.org/)

**院校：** 埃因霍温理工大学 · 西湖大学 · 加州大学洛杉矶分校 · 格拉斯哥大学 · 加州大学伯克利分校 · 麻省理工学院

## 致谢

OpenPE 基于 KiCad 文件格式、ngspice、Pulsim、Eigen、Open CASCADE、Gmsh 和 Elmer 构建，它们的许可声明位于 [`public/licenses/`](public/licenses/)。

## 许可证

[Apache-2.0](LICENSE)。第三方资源保留各自的许可证和署名。
