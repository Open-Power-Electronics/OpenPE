<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="public/brand/openpe-lockup-dark.png">
    <source media="(prefers-color-scheme: light)" srcset="public/brand/openpe-lockup.png">
    <img src="public/brand/openpe-lockup.png" alt="OpenPE" width="300">
  </picture>
</p>

<p align="center">
  <a href="https://github.com/Open-Power-Electronics/OpenPE/actions/workflows/ci.yml"><picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://img.shields.io/github/actions/workflow/status/Open-Power-Electronics/OpenPE/ci.yml?branch=main&amp;style=flat-square&amp;label=CI&amp;labelColor=30363d">
    <img src="https://img.shields.io/github/actions/workflow/status/Open-Power-Electronics/OpenPE/ci.yml?branch=main&amp;style=flat-square&amp;label=CI" alt="CI status">
  </picture></a>
  <a href="https://github.com/Open-Power-Electronics/OpenPE/releases"><picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://img.shields.io/github/v/release/Open-Power-Electronics/OpenPE?include_prereleases&amp;style=flat-square&amp;label=release&amp;labelColor=30363d">
    <img src="https://img.shields.io/github/v/release/Open-Power-Electronics/OpenPE?include_prereleases&amp;style=flat-square&amp;label=release" alt="Latest release">
  </picture></a>
  <a href="LICENSE"><picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://img.shields.io/badge/license-Apache--2.0-blue?style=flat-square&amp;labelColor=30363d">
    <img src="https://img.shields.io/badge/license-Apache--2.0-blue?style=flat-square" alt="Apache-2.0 license">
  </picture></a>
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

> 本文是 [README.md](README.md) 的简体中文翻译，两者内容保持一致。链接指向的项目文档为英文。

OpenPE 是面向电力电子工程师的开源 AI 原生桌面工作台，基于 [KiCad 10 原生工程文件](docs/FORMAT.md)。你可以与 Agent 对话，同时使用 Schematic（原理图）、Layout（PCB 布局）、Assembly（整板装配）和 Source（原生文件）编辑器。各编辑器共用同一个本地工程和撤销历史。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/workspace-dark.webp">
  <img src="assets/readme/workspace.webp" alt="OpenPE 左侧展开 Agent 对话，右侧在 EMC Flyback 布局中选中变压器 T1">
</picture>

## 与 Agent 协作

OpenPE 会自动检测本机的 Codex、Claude Code、DeepSeek Harness、Pi 和 Antigravity CLI，也支持部分桌面应用自带的 CLI。在 **Settings → Agents** 中，你可以查看检测到的路径，点击文件夹按钮选择可信的 CLI，或恢复自动检测。OpenPE 会在本机分别保存每个 Agent 的选择。请在对应的服务商应用或 CLI 中登录。

兼容的运行时可以通过限定范围的工具查看当前工程、提出原理图、PCB 和 Assembly 编辑建议，或运行受支持的仿真。在 Review（审阅）模式下，由你决定应用哪些编辑。详见 [Agent tools](docs/API.md#agent-tools)。

点击标题栏左上角的 **Toggle sidebar**（切换侧边栏）可收起或展开对话，未发送的草稿会保留。

在工作台对话中输入 `@` 可引用原理图元件、网络或图纸。点击已发送的引用可在图纸上定位该对象。在行首输入 `/` 可新建会话或停止生成。

点击 **Attach files**（添加文件）、将文件拖入输入框，或直接粘贴截图。发送前可预览图片、从 PDF 提取的文字和受支持的 UTF-8 文本文件。详见[附件限制](docs/API.md#chat-attachments)。

[Raw KiCad 模式](DESIGN.md#settings-and-appearance)在纯对话视图中发送选定的原生文件。你选择的服务商会收到你发送的提示词和上下文。

未连接 Agent 时也可以手动编辑和运行受支持的仿真。OpenPE 内置 Open CASCADE、ngspice、Pulsim、Gmsh 和 Elmer。详见[支持范围](docs/README.md#coverage-and-limits)。

## 亮点

<table>
  <tr>
    <td width="33%" valign="top">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="assets/readme/primary-loop-schematic.webp">
        <img src="assets/readme/primary-loop-schematic-light.webp" alt="OpenPE 原理图中高亮的原边回路，包括 C5、C6、T1、Q1 和 R4">
      </picture>
      <p><b>原理图与仿真。</b>编辑电路、绘制自定义符号，运行 ngspice 瞬态仿真或 Pulsim 数字控制闭环仿真。</p>
    </td>
    <td width="33%" valign="top">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="assets/readme/primary-loop-layout.webp">
        <img src="assets/readme/primary-loop-layout-light.webp" alt="OpenPE PCB 布局中高亮的同一组元件、走线和铺铜">
      </picture>
      <p><b>PCB 布局。</b>手动布局布线。在编辑器中绘制自定义封装及其三维 STEP 模型，也可以交给 Agent 绘制。</p>
    </td>
    <td width="33%" valign="top">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="assets/readme/model-cad.jpg">
        <img src="assets/readme/model-cad-light.jpg" alt="OpenPE Assembly 渲染的整板装配，带通风槽的透明盖板下方是电路板和安装件">
      </picture>
      <p><b>Assembly（整板装配）。</b>查看装好元器件的三维电路板，将实体关联到 PCB 封装，手动或借助 Agent <a href="docs/EMC-FLYBACK.md#rebuild-in-assembly">设计外壳</a>。</p>
    </td>
  </tr>
</table>

## 功能

- **KiCad 10 原生文件。** 在 Source 中编辑 `.kicad_pro`、`.kicad_sch` 和 `.kicad_pcb`，保存包含配套资源的可移植工程。保存会逐字节保留未修改的原生文件。
- **本地检查和制造文件。** 无需安装 KiCad，即可运行只读 ERC、DRC 和装配规则检查（ARC），或导出受支持的 Gerber X2、Excellon 和板框 DXF。详见[设计规则](docs/DESIGN-RULES.md)和[导出范围](docs/FORMAT.md#manufacturing-export)。
- **层级原理图。** 同一张子图可多次使用，每个实例有独立的元件位号。通过图页路径或层级树切换页面，用 ERC 检查图页引脚和端口是否匹配，并将各页的封装和网络同步到 Layout。[原生层级支持范围](docs/FORMAT.md#schematic-hierarchy)
- **绘制元器件。** 在 Draw component 中，用 Symbol 绘制原理图符号，用 Footprint 绘制焊盘和封装图形，用 Model 绘制元器件的 STEP 模型。Model 与 Assembly 共用[二维草图、三维拉伸、切削与边角处理](docs/LAYOUT.md#model-cad)工具。在 Assembly 中查看整板装配。
- **元件标签与网络。** 在 **Properties → Setup** 中分配标签，再到 **Visualization → Tags** 选择标签，即可在三个编辑器中追踪导线、[PCB 走线和铺铜](docs/LAYOUT.md#tag-connections)。在 **Visualization → Nets** 中选择网络，可查看该网络的所有分支。[高亮操作说明](DESIGN.md#properties-visualization-and-selection)
- **装配文件。** 将同名的 `.FCStd` 与 KiCad 工程放在一起，也可将几何模型导出为 STEP。在 OpenPE、KiCad 和 [FreeCAD](docs/EMC-FLYBACK.md#edit-in-freecad-and-return-to-assembly) 之间切换前，请先保存并关闭当前工程。
- **装配检查。** 查看[焊盘与连接](docs/LAYOUT.md#assembly-tag-inspection)，调整高亮透明度，或在[爆炸视图](docs/LAYOUT.md#exploded-presentation)中分开查看各层和元件。设计中的位置保持不变。
- **[装配渲染](docs/LAYOUT.md#assembly-rendering-and-lifetime)。** 在 Views 中开启 Render，可直接调整采样次数、分辨率倍率和灯光角度。Settings → Render 还可设置背景和地面颜色、灯光颜色及强度。渲染完成后可导出 PNG。
- **默认本地。** 管理相互独立的工程与对话，恢复设计草稿，比较本地 Git 历史。

## 软件架构

图形界面和 Agent 共用[统一 API](docs/API.md)。无论是手动编辑还是应用 Agent 提案，变更都由 Core 校验，并计入同一份撤销历史。[查看详细架构](docs/ARCHITECTURE.md#architecture-layers)

<p align="center">
  <img src="assets/readme/architecture.svg" width="680" alt="图形界面通过上下文管理模块向 Agent 提供信息。两者通过统一 API 调用工程核心和插件。">
</p>

## 内置插件

<!-- prettier-ignore -->
| 插件                                                  | 作用                                                                             | 边界                                     |
| ----------------------------------------------------- | -------------------------------------------------------------------------------- | ---------------------------------------- |
| [SPICE](docs/SIMULATION.md)                | 对在 Properties → Setup 中勾选 #SPICE 标签的元件运行受支持的瞬态仿真                                                   | 内置 ngspice 47；不作为生产验证          |
| [Pulsim](docs/PULSIM.md) | 为标有 #Pulsim 的元件配置激励源、采样控制模块、移相或互补 PWM，进行闭环仿真 | 支持限定范围的 RLC、二极管和理想化开关模型，不执行 MCU 固件 |
| [Layout Thermal](docs/THERMAL.md)                     | 用 Gmsh 和 Elmer 估算 PCB 稳态温度                                               | 是板温而非结温；不含气流模型             |
| [Layout Parasitics](docs/LAYOUT.md#layout-parasitics) | 查看铜网络，测量两端参数或按[元件标签批量提取路径参数](docs/LAYOUT.md#measuring-tagged-routes)，生成 SPICE 子电路或在原理图中添加可编辑的 R/L 区块 | 焊盘视为理想导体，单条路径的部分电感不等于回路电感 |
| [EMC Analysis](docs/EMC.md)                           | 检查 PCB 几何中的 EMC 风险并记录报告                                             | 属于设计评审，不给出辐射或合规结论       |
| [Power Integrity](docs/LAYOUT.md#power-integrity)     | 计算电源和回流路径的直流压降，显示负载电压、铜损以及各层的电压和电流密度分布图   | 一个理想电源和最多 16 个恒流负载         |
| PE Layout Skill                                       | 为 Agent 提供电力电子 PCB 设计指导                                               | 仅为指导；不是自动布线器                 |

你也可以安装本地 JavaScript 插件，插件需声明输入，并可选择申请工程读取权限。详见 [plugin SDK](docs/PLUGINS.md#plugin-packages-and-sdk)。

## 安装

请从 [GitHub Releases](https://github.com/Open-Power-Electronics/OpenPE/releases) 下载 Windows x64、macOS arm64 或 Linux x64 安装包。安装包格式、系统要求和首次启动步骤见[安装指南](docs/DEVELOPMENT.md#install-the-app)。

### 从源码运行

按[源码配置指南](docs/DEVELOPMENT.md#run-from-source)安装 Node.js 和 Rust 的 WebAssembly 编译目标，准备平台资源并启动开发环境。安装包已包含编译好的 PCB 几何计算模块。

## 文档

[文档索引](docs/README.md)涵盖编辑流程、[示例工程](docs/EXAMPLES.md#catalog)、分析、原生格式和架构。

首页 **Examples** 展示 [EMC Flyback](docs/EMC-FLYBACK.md)、[Boost PFC](docs/PFC-BOOST-STM32.md)、[USB-C Buck-Boost、BLDC Inverter、Battery Balancer 和 LLC Converter](docs/POWER-EXAMPLES.md)。[examples/](examples/) 下的这六个工程各自包含可编辑的 KiCad 工程、已布线的 PCB、FreeCAD 外壳、硬件许可证和署名说明。六个示例的透明上盖默认均无印字。如需添加标记，可在 **Assembly** 中选中上盖，打开 **Properties → Appearance → Panel labels**。点击 **Load more**，原有的九个基础电路会接在这六个示例下方。再点一次即可看到 [DC Electronic Load](docs/POWER-EXAMPLES.md#dc-electronic-load)。

EMC Flyback、Boost PFC 和 BLDC Inverter 在一张原理图上用方框划分电路。USB-C Buck-Boost、Battery Balancer 和 LLC Converter 各有一张总览图和六张子图。

打开 **Assembly** 可以比较[六种外壳](docs/POWER-EXAMPLES.md#enclosures)，从反激电源的开放式铝槽到 LLC 变换器的开窗高壳。选中上盖后点击 **Sketch**，可以调整槽孔角度，也可以按直线或圆周阵列复制切口。

在任意图页打开 **SPICE** 即可查看工程模型。工程中如有匹配的[离线 ngspice 瞬态仿真](docs/SIMULATION.md#power-hardware-transients)结果，会自动恢复仿真设置并显示波形。如果没有，选择 **Run** 即可生成。新工程默认保存精简波形。如需使用电源完整性分析，请勾选 **Keep full waveforms** 并点击 **Run**。安装包包含模型，不含本地生成的结果。各工程的 `SPICE.md` 列出探针和模型假设，`SOURCING.csv` 记录嘉立创料号。[选型说明](docs/EXAMPLES.md#catalog-parts-and-project-guides)列出了例外。[LLC 自制变压器制作说明](examples/llc-converter/T1-WINDING.md)附有骨架和绝缘底座图纸、引线对照和检验记录表。

这些工程用于设计研究。改作实物前，请阅读[验证范围及限制](docs/POWER-EXAMPLES.md#verification)。USB-C 电源和电机驱动的上游作者注明，尚未制板或上电测试。

## 参与贡献

参阅[贡献指南](CONTRIBUTING.md)，了解如何报告问题以及 OpenPE 核心团队的代码变更流程。

## 团队

OpenPE 由来自全球多所知名高校的贡献者共同开发。

**贡献者：** [Xiao Yang](https://fleaxiao.github.io/) · [Yukang Zhu](https://kaynezhu.github.io/) · [Wenhao Deng](https://w3nhao.github.io/) · [Tian Xia](https://github.com/Lunar13737) · [Chengmin Li](https://www.tue.nl/en/research/researchers/chengmin-li) · [Dongsheng Yang](https://www.tue.nl/en/research/researchers/dongsheng-yang) · [Tailin Wu](https://tailin.org/)

**院校：** 埃因霍温理工大学 · 西湖大学 · 加州大学洛杉矶分校 · 格拉斯哥大学 · 加州大学伯克利分校 · 麻省理工学院

## 致谢

OpenPE 基于 KiCad 文件格式、ngspice、Pulsim、Eigen、Open CASCADE、Gmsh 和 Elmer 构建，它们的许可声明位于 [`public/licenses/`](public/licenses/)。

## 许可证

[Apache-2.0](LICENSE)。第三方资源保留各自的许可证和署名。
