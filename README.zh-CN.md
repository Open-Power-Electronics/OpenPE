<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="public/brand/openpe-lockup-dark.png">
    <source media="(prefers-color-scheme: light)" srcset="public/brand/openpe-lockup.png">
    <img src="public/brand/openpe-lockup.png" alt="OpenPE" width="260">
  </picture>
</p>

<p align="center">
  <a href="https://github.com/Open-Power-Electronics/OpenPE/actions/workflows/ci.yml"><picture><source media="(prefers-color-scheme: dark)" srcset="https://img.shields.io/github/actions/workflow/status/Open-Power-Electronics/OpenPE/ci.yml?branch=main&amp;style=flat-square&amp;label=CI&amp;labelColor=30363d"><img src="https://img.shields.io/github/actions/workflow/status/Open-Power-Electronics/OpenPE/ci.yml?branch=main&amp;style=flat-square&amp;label=CI" alt="CI status"></picture></a>
  <a href="https://github.com/Open-Power-Electronics/OpenPE/releases"><picture><source media="(prefers-color-scheme: dark)" srcset="https://img.shields.io/github/v/release/Open-Power-Electronics/OpenPE?include_prereleases&amp;style=flat-square&amp;label=release&amp;labelColor=30363d"><img src="https://img.shields.io/github/v/release/Open-Power-Electronics/OpenPE?include_prereleases&amp;style=flat-square&amp;label=release" alt="Latest release"></picture></a>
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

OpenPE 是面向电力电子工程师的开源 AI 原生桌面工作台。原理图、PCB 布局、整板装配和 Source 编辑器共用一个本地 [KiCad 10 原生工程](docs/FORMAT.md)和同一份撤销历史。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/workspace-dark.webp">
  <img src="assets/readme/workspace.webp" alt="OpenPE 左侧展开 Agent 对话，右侧在 EMC Flyback 布局中选中变压器 T1">
</picture>

## 与 Agent 协作

OpenPE 自动检测本机的 Codex、Claude Code、DeepSeek Harness、Pi 和 Antigravity CLI。在 **Settings → Agents** 中可查看路径、选择可信的 CLI 或恢复自动检测。请通过对应的服务商登录。

兼容的 Agent 可通过[权限受限的工具](docs/API.md#agent-tools)查看当前工程、提出原理图、PCB 和装配修改建议，或运行受支持的仿真。在 Review 模式下，由你决定采纳哪些修改。

点击 **Toggle sidebar** 可收起或展开对话，草稿会保留。

输入 `@` 引用元件、网络或图纸，点击已发送的引用即可定位。在行首输入 `/` 可新建会话或停止生成。

点击 **Attach files**、拖入文件或粘贴截图。发送前可预览图片、PDF 提取文本和受支持的 UTF-8 文件。详见[附件限制](docs/API.md#chat-attachments)。

[Raw KiCad 模式](DESIGN.md#settings-and-appearance)仅用于对话，可发送选定的原生文件。你选择的服务商会收到你发送的提示词和上下文。

无需 Agent 也能手动编辑和运行[受支持的仿真](docs/README.md#coverage-and-limits)。OpenPE 内置 Open CASCADE、ngspice、Pulsim、Gmsh 和 Elmer。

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
      <p><b>Assembly（整板装配）。</b>查看三维整板，将实体关联到封装，并<a href="docs/EMC-FLYBACK.md#rebuild-in-assembly">设计外壳</a>。</p>
    </td>
  </tr>
</table>

## 功能

- **KiCad 10 原生文件。** 在 Source 中编辑 `.kicad_pro`、`.kicad_sch` 和 `.kicad_pcb`。保存时保留配套资源，未修改的文件逐字节保持原样。
- **[导入 Altium Designer](docs/FORMAT.md#altium-designer-import)。** 在桌面端点 **File → Import Altium Designer…** 或 **Open project**，选择 `.PrjPcb`、`.SchDoc` 或 `.PcbDoc`，也可以多选原理图和一块 PCB。选择保存位置后，OpenPE 会新建可编辑的 KiCad 工程。
- **本地检查和制造文件。** 无需安装 KiCad，即可运行只读的 [ERC、DRC 和装配规则检查（ARC）](docs/DESIGN-RULES.md)，并[导出 Gerber X2、Excellon 和板框 DXF](docs/FORMAT.md#manufacturing-export)。
- **层级原理图。** 复用子图时，各实例有独立位号。可按路径或层级树切换图页，用 ERC 检查引脚与端口是否匹配，并将封装和网络同步到 Layout。[层级支持范围](docs/FORMAT.md#schematic-hierarchy)
- **绘制元器件。** 在 Draw component 中，用 Symbol 绘制符号、Footprint 绘制焊盘和封装图形、Model 创建 STEP 模型。Model 与 Assembly 共用[草图、拉伸、切削和边角处理工具](docs/LAYOUT.md#model-cad)。
- **元件标签与网络。** 在 **Properties → Setup** 分配标签，通过 **Visualization → Tags** 跨编辑器追踪导线、[PCB 走线和铺铜](docs/LAYOUT.md#tag-connections)，或用 **Visualization → Nets** 查看网络分支。[高亮操作说明](DESIGN.md#properties-visualization-and-selection)
- **装配文件。** 将同名 `.FCStd` 与 KiCad 工程放在一起，也可导出 STEP。在 OpenPE、KiCad 和 [FreeCAD](docs/EMC-FLYBACK.md#edit-in-freecad-and-return-to-assembly) 之间切换前，请先保存并关闭工程。
- **装配检查。** 查看[焊盘与连接](docs/LAYOUT.md#assembly-tag-inspection)、调整高亮透明度，或用[爆炸视图](docs/LAYOUT.md#exploded-presentation)分层查看，元件实际位置保持不变。
- **[装配渲染](docs/LAYOUT.md#assembly-rendering-and-lifetime)。** 在 Views → Render 调整采样次数、分辨率和灯光角度，在 Settings → Render 设置颜色和光照强度，完成后可导出 PNG。
- **默认本地。** 独立管理工程与对话，恢复草稿，比较本地 Git 版本。

## 软件架构

图形界面和 Agent 共用[统一 API](docs/API.md)。Core 校验手动修改和已批准的 Agent 提案，将两者计入同一份撤销历史。[查看详细架构](docs/ARCHITECTURE.md#architecture-layers)

<p align="center">
  <img src="assets/readme/architecture.svg" width="600" alt="图形界面通过上下文管理模块向 Agent 提供信息。两者通过统一 API 调用工程核心和插件。">
</p>

## 内置插件

<!-- prettier-ignore -->
| 插件 | 作用 | 边界 |
| --- | --- | --- |
| [SPICE](docs/SIMULATION.md) | 在 Properties → Setup 标记 #SPICE，用 ngspice 47 运行瞬态仿真 | 仅供设计分析，不作为生产验证 |
| [Pulsim](docs/PULSIM.md) | 对标有 #Pulsim 的元件做仿真，支持可编程激励源、采样控制、移相或互补 PWM | 限定的 RLC、二极管和理想开关模型，不执行 MCU 固件 |
| [Layout Thermal](docs/THERMAL.md) | 用 Gmsh 和 Elmer 估算 PCB 稳态温度 | 不计算结温和气流 |
| [Layout Parasitics](docs/LAYOUT.md#layout-parasitics) | 测量端子对或[带标签的路径](docs/LAYOUT.md#measuring-tagged-routes)，生成 SPICE 子电路或可编辑的 R/L 区块 | 假设焊盘为理想导体，单条路径的测量无法给出回路电感 |
| [EMC Analysis](docs/EMC.md) | 根据 PCB 几何形状报告 EMC 风险 | 不评定辐射或合规性 |
| [Power Integrity](docs/LAYOUT.md#power-integrity) | 按层显示直流电压和电流密度，报告供电及回流压降、负载电压和铜损 | 一个理想电源，最多 16 个恒流负载 |
| PE Layout Skill | 为 Agent 提供电力电子 PCB 设计指导 | 不提供自动布线 |

本地 JavaScript 插件需声明输入，可申请工程读取权限。详见 [插件 SDK](docs/PLUGINS.md#plugin-packages-and-sdk)。

## 安装

从 [GitHub Releases](https://github.com/Open-Power-Electronics/OpenPE/releases) 下载 Windows x64、macOS arm64 或 Linux x64 安装包。系统要求和首次启动步骤见[安装指南](docs/DEVELOPMENT.md#install-the-app)。

OpenPE 自带[离线 KiCad 元件库](docs/LIBRARIES.md#resources-and-preparation)。内置的 Rust/WebAssembly 模块解析较大的 KiCad 原理图和 PCB 文件的嵌套结构，检查 PCB 电气接触和布线间距，计算铺铜轮廓，并为尚未连通的铜区生成[飞线](docs/LAYOUT.md#airwires-and-copper-display)。

原理图和 PCB 布局支持 [WebGPU 或 SVG](docs/ARCHITECTURE.md#shared-2d-drawing)。在支持的铜层上，WebGPU 可以直接更新高亮颜色，无需重建三角网格。整板装配和 STEP 预览需要 WebGPU。

### 从源码运行

按[源码配置指南](docs/DEVELOPMENT.md#run-from-source)准备 Node.js、Rust WebAssembly 编译目标和平台资源。

## 文档

[文档索引](docs/README.md)涵盖编辑流程、[示例工程](docs/EXAMPLES.md#catalog)、分析、原生格式和架构。

### 打开示例

桌面版直接打开示例原文件，**Save** 会把修改写回原目录。要保留原示例，请用 **Save as** 另存一份。安装 Git 后，OpenPE 会在打开每个示例时为它准备[本地版本历史](docs/VERSION-HISTORY.md#per-project-opening-and-concurrency)。

浏览器版按需加载[选中的原生工程](docs/EXAMPLES.md#thumbnail-and-project-data)，并将它作为可编辑的副本打开。

**Home → Examples** 展示 [EMC Flyback](docs/EMC-FLYBACK.md)、[Boost PFC](docs/PFC-BOOST-STM32.md)、[USB-C Buck-Boost、BLDC Inverter、Battery Balancer 和 LLC Converter](docs/POWER-EXAMPLES.md)。这六个[工程](examples/)均含可编辑的 KiCad 文件、已布线的 PCB、FreeCAD 外壳、硬件许可证和署名。点击 **Load more** 查看九个控制器示例，再点一次查看 [DC Electronic Load](docs/POWER-EXAMPLES.md#dc-electronic-load)。

EMC Flyback、Boost PFC 和 BLDC Inverter 各用一张原理图。其余三个精选工程各有一张总览图和六张子图。

在 **Assembly** 中比较[六种外壳](docs/POWER-EXAMPLES.md#enclosures)。选中上盖后，可在 **Sketch** 中修改开孔，或在 **Properties → Appearance → Panel labels** 中添加标记。

六个工程均附带模型。在任意图页打开 **SPICE**，可恢复匹配的 [ngspice 瞬态仿真](docs/SIMULATION.md#power-hardware-transients)结果，或点击 **Run** 生成结果。新工程默认保存精简波形，做电源完整性分析前请勾选 **Keep full waveforms** 再运行。探针和模型假设见 `SPICE.md`，`SOURCING.csv` 中的料号说明见[选型指南](docs/EXAMPLES.md#catalog-parts-and-project-guides)，图纸和检验记录见 [LLC 变压器绕制说明](examples/llc-converter/T1-WINDING.md)。

制作实物前，请阅读[验证范围及限制](docs/POWER-EXAMPLES.md#verification)。据上游作者说明，USB-C 电源和电机驱动尚未制板或上电测试。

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
