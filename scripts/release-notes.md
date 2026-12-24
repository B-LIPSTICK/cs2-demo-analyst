**Windows 10 / 11 · x64 · 公开测试版（Pre-release）**

`v1.1.0 Beta 2` 带来了完整的**二维战术复盘（含道具、C4、装备与同步原声回放）**、**29 套动态背景**，以及**详情页切场导航与 T/CT 阵营分组**，同时修复了 C4 拆包状态提前显示的时序问题。

[下载便携版 ZIP](https://github.com/B-LIPSTICK/cs2-demo-analyst/releases/download/v1.1.0-beta.2/CS2-Demo-Analyst-1.1.0-beta.2-win64-portable.zip) · [下载安装版 EXE](https://github.com/B-LIPSTICK/cs2-demo-analyst/releases/download/v1.1.0-beta.2/CS2-Demo-Analyst-1.1.0-beta.2-setup.exe) · [SHA-256 校验文件](https://github.com/B-LIPSTICK/cs2-demo-analyst/releases/download/v1.1.0-beta.2/SHA256SUMS.txt) · [返回稳定版](https://github.com/B-LIPSTICK/cs2-demo-analyst/releases/latest)

> **升级前请备份。** 退出程序，备份 `%APPDATA%\CS2 Demo Analyst`。便携版和安装版共用配置目录。应用内更新仅检查正式版，不会自动推送 Beta。

## 相比 v1.1.0 Beta 1 的新增与改进

- **二维战术复盘（无需启动 CS2 即可完整回看对局）**
  - 直接从本机 CS2 资源读取官方地图雷达与缩放校准，后台工作线程解析整场 8 Hz 轨迹、关键击杀/死亡精确 tick、枪线、道具与装备状态。
  - 完整可视化 **烟雾弹（含倒计时环）、燃烧瓶/燃烧弹多格真实火区、闪光弹致盲时间弧、高爆手雷波及示意与受击跳字、C4 安放/拆包进度环与爆炸冲击波**，并支持按图层（道具/伤害/枪线/轨迹）与事件类型（全部/击杀/道具/C4）筛选。
  - 左侧选手栏实时展示主副武器、护甲/头盔、拆弹钳、C4、道具与经济，点击选手即可镜头跟随并支持滚轮缩放与平移。
- **二维复盘同步原声回放**
  - 即使尚未执行语音转写，也可直接勾选「同步语音」按对局时间轴播放队内原声，或单独点听任意一条语音活动。
  - 支持多说话人同时混音、暂停/继续恢复、拖动定位、单人静音、0.25×–2× 倍速同步；首次自动分轨等待时支持点击「先看画面」静音先行，音轨就绪后可随时恢复有声。
- **动态背景画廊（29 套内置场景）**
  - 窗口背景面板新增「动态背景」模式，内置「海暮」「风眼」「极光」等 29 套动态抖动视觉场景，支持一键切换与暂停动画。
- **详情页切场导航与阵营分组**
  - 对局详情页顶部新增「上一场 / 下一场」切换按钮（支持 `[` / `]` 及 `Alt+←` / `Alt+→` 快捷键），自动沿用录像库当前的筛选与排序顺序。
  - 选手数据表按 **T / CT 阵营分组展示**，新增基于真实解析数据提炼的关键回合高光卡片。
- **修复与稳定性**
  - 修复二维复盘左下角 C4 状态条在拆包进行中或引爆前提前显示「C4 已拆除 / 已引爆」的问题，现严格按当前播放 tick 显示倒计时与拆包中指示，到达完成时刻才切换最终状态。
  - 同一对局并发分轨加锁防冲突，过滤紧凑转写临时文件，修复精确 SteamID 匹配。

## 安装、校验和回退

1. 两个 Windows 包任选一个：试用推荐下载 `CS2-Demo-Analyst-1.1.0-beta.2-win64-portable.zip`，完整解压到新目录后运行 `CS2 Demo Analyst.exe`；需要安装向导时选 `CS2-Demo-Analyst-1.1.0-beta.2-setup.exe`。
2. 两个程序均未做代码签名。可在下载目录打开 PowerShell，运行 `Get-FileHash .\CS2-Demo-Analyst-1.1.0-beta.2* -Algorithm SHA256`，与 `SHA256SUMS.txt` 核对一致后再运行。
3. 如需回退到稳定版，先退出程序，备份新产生的书签/报告，再恢复配置备份并启动稳定版。

## 测试范围说明

- 已通过 TypeScript 双工程类型检查、58 项自动化单元测试（覆盖二维复盘提取、C4 时序状态机、同步语音调度、动态背景、切场与阵营分组、雷达解析、Demo 暂存与 Steam 完整性防破坏测试）、生产构建与 Windows x64 安装包/便携包校验。
- 二维地图雷达与地图封面依赖本机 CS2 安装目录中的官方资源；未检测到 CS2 时仍可查看全部对局数据、书签与离线报告。
- 本次打包未启动 CS2 进行真机播放与游戏内 HUD 实测；如遇到问题欢迎在 [Issues](https://github.com/B-LIPSTICK/cs2-demo-analyst/issues/new) 附上 `v1.1.0-beta.2`、系统版本与复现步骤。

[查看完整代码变更](https://github.com/B-LIPSTICK/cs2-demo-analyst/compare/v1.1.0-beta.1...v1.1.0-beta.2) · [English guide](https://github.com/B-LIPSTICK/cs2-demo-analyst/blob/v1.1.0-beta.2/README.en.md)
