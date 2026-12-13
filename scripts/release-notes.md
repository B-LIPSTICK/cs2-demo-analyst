**Windows 10 / 11 · x64 · 公开测试版**

这次更新把找录像、标记片段和导出复盘串了起来。从录像库筛出有语音的对局，在回合、击杀或语音旁添加书签，最后把笔记和比赛数据一起导出为离线报告。

[下载便携版 ZIP](https://github.com/B-LIPSTICK/cs2-demo-analyst/releases/download/v1.1.0-beta.1/CS2-Demo-Analyst-1.1.0-beta.1-win64-portable.zip) · [下载安装版 EXE](https://github.com/B-LIPSTICK/cs2-demo-analyst/releases/download/v1.1.0-beta.1/CS2-Demo-Analyst-1.1.0-beta.1-setup.exe) · [SHA-256 校验文件](https://github.com/B-LIPSTICK/cs2-demo-analyst/releases/download/v1.1.0-beta.1/SHA256SUMS.txt) · [返回稳定版](https://github.com/B-LIPSTICK/cs2-demo-analyst/releases/latest)

> **升级前请备份。** 退出程序，备份 `%APPDATA%\CS2 Demo Analyst`。便携版和安装版共用配置目录。旧版的 API 密钥会迁移存储，回退后可能需要重新填写。请勿公开上传配置备份。

![玻璃录像库，使用示例对局](https://raw.githubusercontent.com/B-LIPSTICK/cs2-demo-analyst/v1.1.0-beta.1/docs/screenshots/v1.1.0-beta.1/library.png)

## 从 v1.0.7 升级后有哪些变化

- **录像库**支持网格和列表两种视图，可以按语音、收藏和目录筛选，也能搜索地图、队伍和文件名。导入录像后，卡片直接排在工具栏下方。只有整个库为空时，双人组背景上的导入提示才会收窄到左侧。
- **窗口背景**可以在右上角切换，玻璃透明度可调。新配置默认使用双人组，另有棱镜、核子危机和办公室。还可选择透明玻璃、纯色或本地图片。
- **书签与报告**支持给关键回合、击杀和语音加标签、写备注，复制跳转清单，或导出带书签的离线 HTML 报告。在 AI 页面导出时还能附上复盘结论。
- **语音转写**支持导出 SRT、VTT 字幕和 TXT 文本。首次使用本地转写时会按需下载引擎和模型。录像本身需要包含语音数据。
- **回放与更新**改进了录像副本的准备和复用。应用内更新继续只检查正式版。将来发布 v1.1.0 正式版时，本次 Beta 可以识别同号正式版升级。

<details>
<summary>查看窗口背景面板和空录像库</summary>

![壁纸、透明玻璃和透明度调节](https://raw.githubusercontent.com/B-LIPSTICK/cs2-demo-analyst/v1.1.0-beta.1/docs/screenshots/v1.1.0-beta.1/backgrounds.png)

![尚未导入录像时的界面](https://raw.githubusercontent.com/B-LIPSTICK/cs2-demo-analyst/v1.1.0-beta.1/docs/screenshots/v1.1.0-beta.1/empty.png)

</details>

## 安装、校验和回退

1. 两个 Windows 包任选一个。试用推荐下载 `win64-portable.zip`，完整解压到新文件夹后运行 `CS2 Demo Analyst.exe`。需要安装向导时选 `setup.exe`。GitHub 自动生成的 Source code 只包含源码。
2. 两个程序均未做代码签名。可在下载目录打开 PowerShell，运行 `Get-FileHash .\CS2-Demo-Analyst-1.1.0-beta.1* -Algorithm SHA256`，与 `SHA256SUMS.txt` 中对应文件的摘要核对。
3. 若需回退，请先退出 Beta，保留试用期间新增的书签和报告，再恢复备份并启动稳定版。

## 测试范围和反馈

- 双人组和棱镜随包提供。核子危机、办公室与地图封面依赖本机 CS2 资源。缺少资源时对应选项会不可用，已选地图壁纸加载失败时会显示双人组。
- 通过类型检查、26 项单元测试，以及 Windows x64 打包程序的隔离启动检查。使用示例对局验证了 1440×900 和 1080×720 下的布局、搜索、空库和背景切换。此次未进行 CS2 真机播放或游戏内语音 HUD 验证。启用 HUD 会临时修改游戏资源配置，可在设置中关闭。
- [提交问题或建议](https://github.com/B-LIPSTICK/cs2-demo-analyst/issues/new)时，请注明 `v1.1.0-beta.1`、Windows 版本、使用的安装包和复现步骤。界面问题请附缩放比例及截图，分享前请遮盖私人信息。

[查看完整代码变更](https://github.com/B-LIPSTICK/cs2-demo-analyst/compare/v1.0.7...v1.1.0-beta.1) · [English guide](https://github.com/B-LIPSTICK/cs2-demo-analyst/blob/v1.1.0-beta.1/README.en.md)
