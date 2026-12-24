<div align="center">

<img src="assets/logo/csicon-512.png" alt="CS2 Demo Analyst Logo" width="150" />

# CS2 Demo Analyst

**Esports-Grade CS2 Replay Analysis Workstation**  
*Voice Transcription · Panorama Voice HUD · Lead-In Live Jump · Official Dual-Track Round Timeline · AI Match Post-Mortem*

[![Platform](https://img.shields.io/badge/platform-Windows%2010%2B-blue?logo=windows)](https://github.com/B-LIPSTICK/cs2-demo-analyst/releases)
[![Stable](https://img.shields.io/badge/stable-v1.0.7-007aff)](https://github.com/B-LIPSTICK/cs2-demo-analyst/releases/latest)
[![Beta](https://img.shields.io/badge/beta-v1.1.0--beta.2-cc7400)](https://github.com/B-LIPSTICK/cs2-demo-analyst/releases/tag/v1.1.0-beta.2)
[![Electron](https://img.shields.io/badge/Electron-43.4-47848F?logo=electron)](https://www.electronjs.org/)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react)](https://react.dev/)
[![License](https://img.shields.io/badge/license-MIT-green)](LICENSE)

<p>
  <b>English</b> | <a href="README.md">简体中文</a>
</p>

</div>

---

## Quick Start

### Download & Run

For everyday use, download the [latest stable release](https://github.com/B-LIPSTICK/cs2-demo-analyst/releases/latest). To try the 2D tactical replay (utility, C4, synced voice), dynamic backdrops and detail navigation, download [v1.1.0 Beta 2](https://github.com/B-LIPSTICK/cs2-demo-analyst/releases/tag/v1.1.0-beta.2) manually. In-app updates only check for stable releases.

| Windows x64 beta | Getting started |
| --- | --- |
| [Portable ZIP](https://github.com/B-LIPSTICK/cs2-demo-analyst/releases/download/v1.1.0-beta.2/CS2-Demo-Analyst-1.1.0-beta.2-win64-portable.zip) | Extract the entire archive into a new folder and run `CS2 Demo Analyst.exe`. |
| [Installer EXE](https://github.com/B-LIPSTICK/cs2-demo-analyst/releases/download/v1.1.0-beta.2/CS2-Demo-Analyst-1.1.0-beta.2-setup.exe) | Follow the installer. You only need one of the two downloads. |

**Before testing**, close the app and back up `%APPDATA%\CS2 Demo Analyst`. Both versions use this directory. You may need to re-enter API keys after rolling back. The beta is unsigned. Verify your download against [SHA256SUMS.txt](https://github.com/B-LIPSTICK/cs2-demo-analyst/releases/download/v1.1.0-beta.2/SHA256SUMS.txt).

> **Prerequisite**: demos downloaded from Valve official matchmaking contain no voice data, so no tool can show who is speaking in them — the data simply is not in the file. Voice data ships with demos from third-party platforms such as FACEIT, 5E, and Wanmei.

### Basic Workflow

1. **Add Demo Directories**: Launch the app and click "Add Folder" or "Auto-Detect Platform Dirs" to discover your Wanmei, 5E, or Steam replay directories;
2. **Instant Demo Parsing**: Parsed scores, kill feeds, and timelines are cached locally. Click any card to enter the deep-dive detail view;
3. **Live Seek with Pre-Roll**: Click any kill row or timeline icon to jump directly inside CS2 with an automatic 4-second pre-fire buffer;
4. **Voice Comms & AI Post-Mortem**:
   - Transcribe team voice comms using offline local Whisper, filterable by player and round;
   - Run AI tactical diagnostics with one click and jump to referenced rounds and timestamps instantly in-game.

---

## Interface Showcase & Previews

### 1. Official Dual-Track Round Timeline & Match Workspace
![Demo Detail & Timeline](docs/screenshots/1.0-detail.png)
*Pixel-perfect recreation of the official CS:GO / CS2 dual-track timeline (survivor bars, 5 victory icons, half-time side swapping), linked to an interactive kill feed and comprehensive player statistics (Rating, ADR, KAST, Opening Duels).*

### 2. Demo Library & Smart Multi-Platform Management
![v1.1.0 Beta 1 library with sample matches](docs/screenshots/v1.1.0-beta.1/library.png)

Switch between grid and list views, filter by voice, favorites or folder, and search by map, team or file name. The [import prompt](docs/screenshots/v1.1.0-beta.1/empty.png) sits on the left only when your library is empty.

### 3. In-Game Voice Transcription & Instant Jump
![Voice Transcription](docs/screenshots/1.0-transcript.png)
*Offline local Whisper transcription of team communications. Filter by side, player, or round, and click any line of dialogue to jump immediately to the live replay.*

### 4. AI Match Post-Mortem & Tactical Diagnostics
![AI Match Post-Mortem](docs/screenshots/1.0-ai.png)
*Correlates entire-match kill events with player comms. Ask free or private AI models for round-by-round breakdown and click output timestamps to scrub in-game.*

---

## Key Features

### 1. Official CS:GO / CS2 Dual-Track Match Timeline Bar
- **Pixel-perfect recreation of the official esports scoreboard timeline**:
  - Dual-track split (Upper/Lower teams) with half-time side swapping (T Amber Gold / CT Frost Blue);
  - Dynamic **5-bar Survivor Indicator** to distinguish between 1vX clutch miracles and flawless 5-man retakes;
  - 5 official victory vector icons: Elimination, Bomb Exploded, Bomb Defused, Timeout, and Matchpoint Trophy;
  - Click any round or icon to filter the kill feed and highlight key duels.

### 2. 4-Second Lead-In Live Seek (Live Jump with Lead-In)
- **Firefight Pre-Roll Buffer**: Clicking any kill row, tactical event, or AI timestamp automatically seeks ~256 ticks (4 seconds) prior to the engagement, providing full context on crosshair placement, utility prep, and trades;
- **Dual-Mode Adaptive Response**:
  - **While CS2 is running**: issues `demo_gototick` via native engine console IPC for instant, seamless seeking;
  - **While CS2 is closed**: one-click launch directly boots the game and fast-forwards straight to the target tick;
  - Inspecting duels inside player popups keeps your current view uninterrupted.

### 3. In-Game Voice HUD Overlay (Valve Panorama)
- **Native Team Comm Indicators**:
  - Displays speaking teammates in the bottom-left corner of the game screen during demo playback;
  - Native rounded avatar square + team-colored handle (`color-T` / `color-CT`) + subtle glow;
  - The optional Panorama voice HUD is for demo playback only. You can disable it in Settings.

### 4. AI-Powered Tactical Post-Mortem
- **Zero-Barrier Provider Support**:
  - Native integration for domestic free & affordable providers (Zhipu GLM-4-Flash, SiliconFlow, DeepSeek, Moonshot Kimi) alongside OpenAI-compatible APIs and local **Ollama**;
- **Interactive Timestamp Seeking**:
  - Every round tag (e.g. `R2`) and timestamp (e.g. `[02:15]`) mentioned by the AI assistant is **instantly clickable to jump in-game**;
  - Built-in prompt enforcement and OpenCC normalization for clean, natural Chinese/English output.

### 5. Backgrounds and transparency (Beta)

Use the [background picker](docs/screenshots/v1.1.0-beta.1/backgrounds.png) in the top right to adjust transparency, show the desktop, select a solid color or choose your own image. New profiles start with Duet. Duet and Prism ship with the app. Nuke and Office require local CS2 assets.

### 6. Platform Compatibility & Smart Normalization
- **Auto-Discovery**: One-click detection for Steam, Wanmei (PW), and 5E platform demo storage folders;
- **Weapon Normalization**: Automatically strips platform skin suffixes and perk tags (e.g. `hkp2000_txz04` → `P2000`), fully supporting Zeus, CZ75, and knife models;
- **Match Date Extraction**: Reads real match timestamps from zip entry headers and file conventions, eliminating download mtime inaccuracies.

---

## Privacy and compatibility

- Demos are parsed locally. Cloud transcription and remote AI analysis send audio or match context to your chosen provider. Review player information, voice transcripts and notes before sharing a report.
- During playback, the voice HUD temporarily changes game resource configuration. After an unexpected exit, run the Steam safety check in Settings. This project is independent of Valve. Game updates can affect compatibility.

---

## Development & Build

```bash
# Clone the repository
git clone --branch v1.1.0-beta.1 https://github.com/B-LIPSTICK/cs2-demo-analyst.git
cd cs2-demo-analyst

# Install locked dependencies (tested with Node.js 24)
npm ci

# Start development mode
npm run dev

# TypeScript and unit tests
npm run typecheck
npm test

# Build and package Windows portable ZIP
npm run build
npm run dist:zip
```

- **Tech Stack**: Electron + React 19 + TypeScript + Vite + Valve Panorama Engine
- **Engines**: [deadem](https://github.com/Igor-Losev/deadem), csgove, whisper.cpp, OpenCC

---

## License

Distributed under the [MIT License](LICENSE).

