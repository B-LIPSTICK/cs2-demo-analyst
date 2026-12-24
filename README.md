<div align="center">

<img src="assets/logo/csicon-512.png" alt="CS2 Demo Analyst Logo" width="150" />

# CS2 Demo Analyst

**CS2电竞级录像分析工具**  
*语音转写 · 游戏内语音显示 · 精准直跳 · 官方双轨回合走势图 · AI 智能复盘*

[![Platform](https://img.shields.io/badge/platform-Windows%2010%2B-blue?logo=windows)](https://github.com/B-LIPSTICK/cs2-demo-analyst/releases)
[![稳定版](https://img.shields.io/badge/stable-v1.0.7-007aff)](https://github.com/B-LIPSTICK/cs2-demo-analyst/releases/latest)
[![Beta](https://img.shields.io/badge/beta-v1.1.0--beta.2-cc7400)](https://github.com/B-LIPSTICK/cs2-demo-analyst/releases/tag/v1.1.0-beta.2)
[![Electron](https://img.shields.io/badge/Electron-43.4-47848F?logo=electron)](https://www.electronjs.org/)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react)](https://react.dev/)
[![License](https://img.shields.io/badge/license-MIT-green)](LICENSE)

<p>
  <a href="README.en.md">English</a> | <b>简体中文</b>
</p>

</div>

---

## 快速开始

### 下载与运行

日常使用请下载[最新稳定版](https://github.com/B-LIPSTICK/cs2-demo-analyst/releases/latest)。想试用二维战术复盘（含道具/C4/同步原声）、动态背景和详情页切场，可以手动下载 [v1.1.0 Beta 2](https://github.com/B-LIPSTICK/cs2-demo-analyst/releases/tag/v1.1.0-beta.2)。应用内更新只检查正式版。

| Windows x64 测试版 | 使用方式 |
| --- | --- |
| [便携包 ZIP](https://github.com/B-LIPSTICK/cs2-demo-analyst/releases/download/v1.1.0-beta.2/CS2-Demo-Analyst-1.1.0-beta.2-win64-portable.zip) | 完整解压到新目录，运行 `CS2 Demo Analyst.exe`。 |
| [安装程序 EXE](https://github.com/B-LIPSTICK/cs2-demo-analyst/releases/download/v1.1.0-beta.2/CS2-Demo-Analyst-1.1.0-beta.2-setup.exe) | 按向导安装。和便携包二选一。 |

**试用前**请退出应用并备份 `%APPDATA%\CS2 Demo Analyst`。两个版本共用这个目录，回退时可能需要重新填写 API 密钥。测试版未做代码签名，下载后可对照 [SHA256SUMS.txt](https://github.com/B-LIPSTICK/cs2-demo-analyst/releases/download/v1.1.0-beta.2/SHA256SUMS.txt) 校验。

> **前提**：Valve 官方匹配下载的 demo 不带语音数据，这类文件无法显示说话者——数据不在文件里。带语音的是 FACEIT、5E、完美世界等第三方平台的 demo。

### 基础使用流程

1. **添加录像目录**：首次打开软件，点击顶部「添加目录」或「自动检测平台目录」，一键识别完美世界、5E 或 Steam 录像路径；
2. **极速解析对局**：Demo 载入后自动提取比分、击杀流与走势图，点击卡片即可进入详情页深度复盘；
3. **精准直跳现场**：在击杀流或走势图中点击任意时间戳，CS2 自动精准直跳至交火前 4 秒缓冲区；
4. **原声转写与 AI 复盘**：
   - 在转写页使用本地 Whisper 提取队内原声开麦交流，支持按选手、回合快速过滤；
   - 在 AI 分析页一键生成赛后战术总结，点击回答中的回合与时间点秒级联动游戏。

---

## 界面效果与功能预览

### 1. 官方双轨回合走势图与深度复盘工作台
![Demo 详情页与走势图](docs/screenshots/1.0-detail.png)
*像素级还原 CS:GO / CS2 官方双轨走势图（存活人数槽、5种终局标志、换边比分），联动可直跳击杀流与选手高阶战绩榜（Rating、ADR、KAST、首杀率）。*

### 2. 录像资料库与多平台智能管理
![v1.1.0 Beta 1 录像库，使用示例对局](docs/screenshots/v1.1.0-beta.1/library.png)

Beta 支持列表和网格视图，可按语音、收藏、目录筛选，或直接搜索地图、队伍和文件名。[空库时的导入提示](docs/screenshots/v1.1.0-beta.1/empty.png)靠左显示，已有录像时保持正常布局。

### 3. 游戏内原声语音转写与逐行直跳
![语音转写](docs/screenshots/1.0-transcript.png)
*本地 Whisper 离线转写队内开麦语音，支持按阵营、选手及回合筛选，点击任意台词秒级跳转回放对应画面。*

### 4. AI 智能复盘与战术战况深度诊断
![AI 智能复盘](docs/screenshots/1.0-ai.png)
*深度关联全场击杀事件与语音交流，免翻墙直连大模型分析残局破防与战术决策，点击输出的时间戳秒级联动游戏。*

---

## 核心特性

### 1. CS:GO / CS2 原生双轨回合走势图 (Match Timeline Bar)
- **100% 像素级还原官方电竞记分板走势设计**：
  - 动态双轨分队（上下半区）与中场换边机制（T 琥珀金 / CT 冰霜蓝）；
  - 动态计算获胜方 **5 格幸存人数槽（Survivor Bars）**，一眼识别 1vX 极限残局翻盘还是 0 伤亡完美歼灭；
  - 5 种官方矢量胜负图标：全歼（Elimination）、引爆（Exploded）、拆包（Defused）、超时（Timeout）与终局奖杯（Trophy）；
  - 任意回合点击联动击杀流与高光事件。

### 2. 4 秒交火提前量极速直跳 (Live Jump with Lead-In)
- **交火缓冲保护**：在击杀流、战术事件或 AI 复盘中点击任意时间戳，自动提前约 256 ticks（4秒），完整观摩架枪、道具预压与对枪全过程；
- **智能双模自适应**：
  - **CS2 运行中**：通过底层管道下发 `demo_gototick` 实时秒切，录像无缝平滑跳转；
  - **CS2 未启动时**：一键自动拉起游戏并精准定位到目标 Tick 开始回放；
  - 选手数据弹窗内点击跳转自动保留在当前页，不被打断跳出。

### 3. CS2 游戏内麦克风语音 HUD 悬浮层 (Panorama Overlay)
- **仿原生队员开麦指示**：
  - 回放时在游戏画面左下角实时呈现当前开麦说话的队员；
  - 官方小圆角方形头像 + 阵营色名字（color-T / color-CT）+ 平滑呼吸发光动效；
  - 语音 HUD 使用 Panorama 资源，仅用于录像回放。可在设置中关闭。

### 4. 国内零门槛 AI 大模型智能复盘 (AI Post-Mortem)
- **国内直连、免梯畅享**：
  - 原生深度集成**智谱 GLM-4-Flash（完全免费、高并发）**、**硅基流动 SiliconFlow（国内大模型广场）**、**DeepSeek**、**Moonshot Kimi**，以及 **Ollama 本地大模型**；
- **智能对话与交互直跳**：
  - AI 战术回答中包含的所有局数（如 `R2`）与时间点（如 `[02:15]`）均**支持点击直接下发游戏内跳转**；
  - 自动集成 OpenCC 与简体中文 Prompt 约束，转写与复盘文本纯正规范。

### 5. 窗口背景与透明度（Beta）

点击右上角的[背景按钮](docs/screenshots/v1.1.0-beta.1/backgrounds.png)，可以调节玻璃透明度，切换透明玻璃、纯色或本地图片。新配置默认显示双人组。双人组和棱镜随包提供，核子危机和办公室需要本机的 CS2 地图资源。

### 6. 平台生态智能兼容
- **自动探测平台目录**：一键智能识别并扫描 Steam 官方、完美世界对战平台、5E 对战平台等常用 Demo 存储路径；
- **武器名称规范化**：自动清洗平台枪皮与特权标识（如 `hkp2000_txz04` → `P2000`），支持 Zeus、CZ75 及各类官方名刀；
- **真实比赛时间提取**：自动从录像文件实体头与压缩元数据中解析对局真实时间，彻底告别被下载时间篡改。

---

## 数据与兼容性

- 录像在本地解析。使用云端转写或远程 AI 服务会向所选服务商发送音频或复盘内容。分享报告前请检查其中的玩家信息、语音和备注。
- 启用游戏内语音 HUD 后，回放会临时修改游戏资源配置。若异常退出，请在设置中执行 Steam 安全自检。本项目与 Valve 无隶属关系，无法保证每次游戏更新后的兼容性。

---

## 本地开发与构建

欢迎开发者共同完善 CS2 Demo Analyst！

```bash
# 1. 克隆代码仓库
git clone --branch v1.1.0-beta.1 https://github.com/B-LIPSTICK/cs2-demo-analyst.git
cd cs2-demo-analyst

# 2. 安装锁定的依赖（本版使用 Node.js 24 验证）
npm ci

# 3. 启动开发模式
npm run dev

# 4. 代码类型检查与单元测试
npm run typecheck
npm test

# 5. 打包生产资源与便携绿色版
npm run build
npm run dist:zip
```

- **技术栈**：Electron + React 19 + TypeScript + Vite + Valve Panorama Engine
- **解析引擎**：[deadem](https://github.com/Igor-Losev/deadem)、csgove、whisper.cpp、OpenCC

---

## 开源许可

本项目基于 [MIT License](LICENSE) 许可协议开源。

