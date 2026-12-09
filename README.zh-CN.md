<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="public/brand/openpe-lockup-dark.png">
    <img src="public/brand/openpe-lockup.png" alt="OpenPE" width="350">
  </picture>
</p>

<p align="center">
  <a href="https://github.com/Open-Power-Electronics/OpenPE/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/Open-Power-Electronics/OpenPE/ci.yml?branch=main&style=flat-square&label=CI" alt="CI status"></a>
  <a href="https://github.com/Open-Power-Electronics/OpenPE/releases"><img src="https://img.shields.io/github/v/release/Open-Power-Electronics/OpenPE?include_prereleases&style=flat-square&label=release" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue?style=flat-square" alt="Apache-2.0 license"></a>
  <img src="https://img.shields.io/badge/platform-Windows%20x64%20%7C%20macOS%20arm64%20%7C%20Linux%20x64-lightgrey?style=flat-square" alt="Windows x64、macOS arm64 和 Linux x64 安装包">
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

OpenPE · Electrical Engineering Studio 是一款基于 [KiCad 10 原生工程文件](docs/FORMAT.md)的开源电力电子设计桌面软件。左侧是 Agent 对话，右侧可切换同一本地工程的 Schematic（原理图）、Layout（PCB 布局）、Assembly（整板装配）和 Source（原生文件）。

![OpenPE 打开 EMC Flyback 布局并选中变压器 T1](assets/readme/workspace.webp)

OpenPE 内置 OpenCASCADE、ngspice、Gmsh 和 Elmer。不连接 Agent 也可以手动编辑和运行受支持的仿真。通用 KiCad 导入、与 KiCad 完全一致的 ERC/DRC、自动布线及生产级认证均不在[支持范围](docs/README.md#coverage-and-limits)内。

## 亮点

<table>
  <tr>
    <td width="33%" valign="top">
      <img src="assets/readme/schematic-simulation.jpg" alt="OpenPE 中光耦与 TL431 反馈回路的原理图，旁边是 VOUT 瞬态波形">
      <p><b>原理图与仿真。</b>编辑电路、绘制自定义符号，并运行受支持的 ngspice 瞬态仿真。</p>
    </td>
    <td width="33%" valign="top">
      <img src="assets/readme/pcb-layout.jpg" alt="OpenPE 中 D3、D7、C18 和 C19 周围铺铜的 PCB 布局对比">
      <p><b>PCB 布局。</b>手动布局布线。在编辑器中绘制自定义封装及其三维 STEP 模型，也可以交给 Agent 绘制。</p>
    </td>
    <td width="33%" valign="top">
      <img src="assets/readme/model-cad.jpg" alt="OpenPE 的 Assembly 视图中，外壳盖板抬起，下方是装配好的电路板">
      <p><b>Assembly（整板装配）。</b>查看装好元器件的三维电路板，在周围绘制 CAD 实体，并将外壳导出为 STEP 文件。</p>
    </td>
  </tr>
</table>

## 功能

- **KiCad 10 原生文件。**在 Source 中编辑 `.kicad_pro`、`.kicad_sch` 和 `.kicad_pcb`，保存包含配套资源的可移植工程。保存会逐字节保留未修改的原生文件。
- **本地检查和制造文件。**无需安装 KiCad，即可运行只读 ERC、DRC 和装配规则检查（ARC），或导出受支持的 Gerber X2、Excellon 和板框 DXF。详见[设计规则](docs/DESIGN-RULES.md)和[导出范围](docs/FORMAT.md#manufacturing-export)。
- **一个工程，四个视图。**Schematic、Layout、Assembly 和 Source 共用同一个原生工程。已应用的设计修改共用同一条撤销历史。
- **层级原理图。**通过图页引脚连接各页，使用图页路径或层级树切换页面，并将各页的封装和网络同步到 Layout。[原生层级支持范围](docs/FORMAT.md#schematic-hierarchy)
- **绘制元器件。**在 Draw component 中，用 Symbol 绘制原理图符号，用 Footprint 绘制焊盘和封装图形，用 Model 绘制元器件的 STEP 模型。在 Assembly 中查看整板装配。
- **本地 Agent。**与你已在使用的 Agent 讨论当前工程，并请求它修改设计。
- **内置分析。**仿真、板温、寄生参数、直流电源完整性和 EMC 评审以插件形式运行在同一个工程上。
- **默认本地。**管理相互独立的工程与对话，恢复设计草稿，比较本地 Git 历史。

## Agent

OpenPE 连接你单独安装的 Agent 运行时。受支持的运行时使用相同的限定范围工作台工具。

| Agent | 权限 |
| --- | --- |
| Codex | 对当前原理图、PCB 布局、Assembly 中的 CAD 设计和受支持的仿真使用限定范围的工具 |
| Claude Code | 对当前原理图、PCB 布局、Assembly 中的 CAD 设计和受支持的仿真使用限定范围的工具 |
| DeepSeek Harness | 对当前原理图、PCB 布局、Assembly 中的 CAD 设计和受支持的仿真使用限定范围的工具 |
| Pi | 对当前原理图、PCB 布局、Assembly 中的 CAD 设计和受支持的仿真使用限定范围的工具 |

[Raw KiCad 模式](DESIGN.md#settings-and-appearance)会暂停工作台，在纯对话视图中直接发送所选的原生文件。工程以原生 KiCad 文件保存在本地磁盘上。你选择的服务商会收到你发送的提示词和上下文。详见 [Agent tools](docs/API.md#agent-tools)。

## 内置插件

| 插件 | 作用 | 边界 |
| --- | --- | --- |
| [SPICE Simulation](docs/SIMULATION.md) | 运行受支持的瞬态仿真并显示波形 | 内置 ngspice 47；不作为生产验证 |
| [Layout Thermal](docs/THERMAL.md) | 用 Gmsh 和 Elmer 估算 PCB 稳态温度 | 是板温而非结温；不含气流模型 |
| [Layout Parasitics](docs/LAYOUT.md#layout-parasitics) | 查看铜网络、测量两端参数，生成 SPICE 子电路或在工程原理图中添加可编辑的 R/L 区块 | 焊盘视为理想导体，电感采用支路自部分电感 |
| [EMC Analysis](docs/EMC.md) | 检查 PCB 几何中的 EMC 风险并记录报告 | 属于设计评审，不给出辐射或合规结论 |
| [Power Integrity](docs/LAYOUT.md#power-integrity) | 计算电源和回流路径的直流压降，显示负载电压、铜损以及各层的电压和电流密度分布图 | 一个理想电源和最多 16 个恒流负载 |
| PE Layout Skill | 为 Agent 提供电力电子 PCB 设计指导 | 仅为指导；不是自动布线器 |

你也可以安装本地 JavaScript 插件，插件需声明输入，并可选择申请工程读取权限。详见 [plugin SDK](docs/PLUGINS.md#plugin-packages-and-sdk)。

## 安装

| 平台 | 安装包 | 状态 |
| --- | --- | --- |
| Windows x64 | `OpenPE-0.2.2-x64.exe` | v0.2.2 Beta，未签名 |
| macOS arm64 | `OpenPE-0.2.2-arm64.dmg` | v0.2.2 Beta，本地临时签名，未经 Apple 公证 |
| Linux x64 | `OpenPE-0.2.2.AppImage` 或 `openpe_0.2.2_amd64.deb` | v0.2.2 Beta，Debian 13 或配备 glibc 2.41 及以上版本的等效系统 |

请从 [Releases](https://github.com/Open-Power-Electronics/OpenPE/releases) 下载对应平台的安装包。所有安装包均内置 ngspice、Gmsh 和 Elmer。首次启动和系统要求见[安装指南](docs/DEVELOPMENT.md#install-the-app)，支持应用内更新的安装方式见[桌面更新](docs/DEVELOPMENT.md#desktop-updates)。

### 从源码运行

需要 Node.js 24 和 Git。在 Linux x64 上，请在 `npm ci` 之后、`npm run dev` 之前完成[求解器构建步骤](docs/DEVELOPMENT.md#maintainer-solver-builds)。

```sh
git clone https://github.com/Open-Power-Electronics/OpenPE.git
cd OpenPE
npm ci
npm run libraries:download
npm run dev
```

[开发指南](docs/DEVELOPMENT.md#run-from-source)还介绍了浏览器模式、离线准备求解器、检查和打包。

## 文档

| 我想要 | 阅读 |
| --- | --- |
| 安装或运行 OpenPE | [Setup and development](docs/DEVELOPMENT.md) |
| 了解支持范围 | [Coverage and limits](docs/README.md#coverage-and-limits) |
| 从示例开始 | [Examples](docs/EXAMPLES.md) |
| 编辑 PCB 及其三维装配 | [Layout and Assembly](docs/LAYOUT.md) |
| 运行仿真或热分析 | [SPICE Simulation](docs/SIMULATION.md)、[Layout Thermal](docs/THERMAL.md) |
| 做 EMC 评审 | [EMC Analysis](docs/EMC.md) |
| 编写插件 | [Plugins](docs/PLUGINS.md) |
| 理解系统架构 | [Architecture](docs/ARCHITECTURE.md) |
| 浏览全部文档 | [Documentation index](docs/README.md) |

## 参与贡献

欢迎通过 [GitHub issues](https://github.com/Open-Power-Electronics/OpenPE/issues) 报告问题。代码改动目前由 OpenPE 核心团队完成。详见 [Contributing](CONTRIBUTING.md)。

## 团队

OpenPE 由来自全球多所知名高校的贡献者共同开发。

**作者：** Xiao Yang · Yukang Zhu · Wenhao Deng · Tian Xia · Chengmin Li · Dongsheng Yang · Tailin Wu

**院校：** 加州大学伯克利分校 · 加州大学洛杉矶分校 · 麻省理工学院 · 格拉斯哥大学 · 埃因霍温理工大学 · 西湖大学

## 致谢

OpenPE 基于 KiCad 文件格式、ngspice、Open CASCADE、Gmsh 和 Elmer 构建，它们的许可声明位于 [`public/licenses/`](public/licenses/)。

## 许可证

[Apache-2.0](LICENSE)。第三方资源保留各自的许可证和署名。
