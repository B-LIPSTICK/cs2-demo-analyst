/**
 * 全应用共享类型（main / preload / renderer 三端共用）
 * IPC 契约与数据模型以本文件为准。
 */

import type { ReplayData } from './replay'
import type { BackdropMode, BackdropState, WallpaperPickResult } from './appearance'

// ─── 资料库 ────────────────────────────────────────────────────────────────

export type DemoStatus = 'pending' | 'scanning' | 'parsing' | 'ready' | 'error'

export interface DemoMeta {
  /** 缓存键: path+size+mtime 的 hash */
  id: string
  path: string
  fileName: string
  sizeBytes: number
  mtimeMs: number
  addedAt: number
  status: DemoStatus
  error?: string
  /** 源压缩包（.zip 容器）路径：zip 内的 demo 由工具内部缓存到 userData，此字段记录容器 */
  containerPath?: string
  /** demo 日期（近似比赛时间）：默认取文件 mtime */
  dateMs?: number
  /** 解析结果 */
  mapName?: string
  tickRate?: number
  tickCount?: number
  durationSec?: number
  teamT?: string
  teamCT?: string
  scoreT?: number
  scoreCT?: number
  roundCount?: number
  players?: PlayerInfo[]
  /** 语音检测: null=未扫描 */
  hasVoice?: boolean | null
  voiceSec?: number
}

export interface DetectedPlatformRoot {
  platform: 'wmpvp' | '5eplay' | 'steam' | 'other'
  name: string
  path: string
  demoCount: number
}

export type TeamSide = 'T' | 'CT' | 'SPEC' | 'NONE'

export interface PlayerInfo {
  steamId: string
  name: string
  team: TeamSide
  /** CS2 底层槽位 (0~63)，用于 tv_listen_voice_indices 录像语音位掩码消音 */
  slot?: number
  kills: number
  deaths: number
  assists: number
  headshots: number
  score: number
  mvp: number
  hsp: number
  /** Steam 头像 data URI（demo 内嵌，可能缺失） */
  avatar?: string
  /** 场均伤害 (Average Damage per Round) */
  adr?: number
  /** 总有效伤害 (Total Damage Dealt) */
  totalDamage?: number
  /** KAST 达成百分比 (0 - 100) */
  kast?: number
  /** HLTV Rating 2.0 近似评分 */
  rating?: number
  /** 首杀次数 (First Kills / Opening Kills) */
  firstKills?: number
  /** 首死次数 (First Deaths / Opening Deaths) */
  firstDeaths?: number
  /** 投掷物总伤害 (Utility Damage) */
  utilityDamage?: number
  /** 场均投掷物伤害 (Utility Damage per Round) */
  utilityDamagePerRound?: number
  /** 闪光助攻 (Flash Assists) */
  flashAssists?: number
  /** 致盲敌方次数 (Enemies Blinded) */
  enemiesBlinded?: number
  /** 致盲敌方总时长 (秒) */
  enemyBlindDuration?: number
  /** 误闪队友次数 (Teammates Blinded) */
  teammatesBlinded?: number
  /** 误闪队友总时长 (秒) */
  teamBlindDuration?: number
}

export interface KillEvent {
  tick: number
  timeSec: number
  /** 原始 userid（5E 等平台实体补全时用于回填名字） */
  attackerUid?: number
  attackerSteamId?: string
  attackerName?: string
  attackerTeam: TeamSide
  victimUid?: number
  victimSteamId?: string
  victimName?: string
  victimTeam: TeamSide
  assisterUid?: number
  weapon: string
  headshot: boolean
  throughSmoke: boolean
  /** 穿透 / 穿墙击杀 (Wallbang) */
  penetrated?: boolean
  /** 盲狙击杀 (No-Scope) */
  noScope?: boolean
  /** 闪光助攻 (Flash Assist) */
  flashAssist?: boolean
  /** 击杀者致盲中 (Attacker Blind) */
  attackerBlind?: boolean
  roundNum: number
}

export type RoundWinner = 'T' | 'CT' | 'none'
export type RoundEndType =
  | 'bomb_exploded'
  | 'bomb_defused'
  | 'elimination'
  | 'timeout'
  | 'surrender'
  | 'unknown'

export type BuyType = 'full' | 'semi' | 'force' | 'eco'

export interface TeamRoundEconomy {
  /** 装备总价值 (Equipment Value) */
  equipValue: number
  /** 回合开始总剩余现金 (Start Cash) */
  startCash: number
  /** 本回合消费 (Cash Spent) */
  spentCash: number
  /** 买枪类型判定 */
  buyType: BuyType
  /** 连败补偿等级 (0 - 4，对应 $1400~$3400) */
  lossBonusLevel: number
  /** 本回合连败补偿金额 ($1400, $1900, $2400, $2900, $3400) */
  lossBonusAmount: number
}

export interface RoundEconomy {
  t: TeamRoundEconomy
  ct: TeamRoundEconomy
}

export interface RoundInfo {
  roundNum: number
  startTick: number
  endTick: number
  winner: RoundWinner
  endType: RoundEndType
  kills: KillEvent[]
  bombPlantedTick?: number
  bombDefusedTick?: number
  bombExplodedTick?: number
  economy?: RoundEconomy
  firstKill?: KillEvent
}

export type ChatChannel = 'ALL' | 'CT' | 'T' | 'DEAD' | 'SPEC' | 'ALLCHAT'

export interface ChatMessage {
  tick: number
  timeSec: number
  channel: ChatChannel
  playerName: string
  steamId?: string
  text: string
  roundNum: number
}

export type AsrEngine = 'local' | 'cloud'

export interface VoiceSegment {
  tick: number
  endTick: number
  timeSec: number
  endSec: number
  playerName: string
  steamId?: string
  team: TeamSide
  text: string
  roundNum?: number
  engine: AsrEngine
}

export interface DemoDetail {
  meta: DemoMeta
  rounds: RoundInfo[]
  chat: ChatMessage[]
  voice: VoiceSegment[]
  firstTick: number
  lastTick: number
  /** 解析器版本（library 写缓存时记录；读取时版本不匹配 → 强制重新解析） */
  parserVersion?: number
}

// ─── 收藏 ───────────────────────────────────────────────────────────────────

export interface Favorite {
  id: string
  name: string
  sourcePath: string
  copyPath: string
  addedAt: number
}

export type BookmarkTag = 'highlight' | 'clutch' | 'voice' | 'mistake' | 'tactic' | 'note'

export interface DemoBookmark {
  id: string
  demoId: string
  tick: number
  timeSec: number
  roundNum?: number
  tag: BookmarkTag
  label: string
  note?: string
  playerName?: string
  createdAt: number
}

export interface ExportFileResult {
  ok: boolean
  path?: string
  canceled?: boolean
  error?: string
}

export interface ImportDropResult {
  addedRoots: string[]
  importedIds: string[]
  errors: string[]
}

export interface VoiceFolderResult {
  ok: boolean
  path?: string
  count: number
}

// ─── demo 压缩包（zip 直接解析，内部缓存） ──────────────────────────────────

// 见 DemoMeta.containerPath；zip 内的 .dem 由工具解出到 userData 缓存目录解析/播放

// ─── AI 对话会话（记忆） ────────────────────────────────────────────────────

export interface AiChatMessage {
  role: 'user' | 'assistant'
  text: string
}

export interface AiChatSession {
  id: string
  title: string
  demoId: string
  createdAt: number
  updatedAt: number
  messages: AiChatMessage[]
}

// ─── 实况 / 注入 ───────────────────────────────────────────────────────────

export type LiveState =
  | 'idle'          // 未检测到 cs2.exe
  | 'detected'      // cs2.exe 运行中，未连接控制台
  | 'connecting'
  | 'live'          // VConsole 已连接，可注入
  | 'error'

export interface LiveStatus {
  state: LiveState
  cs2Running: boolean
  vconsoleConnected?: boolean
  gsiActive?: boolean
  lastError?: string
  lastSeenAt?: number
}

export interface GsiGameState {
  map?: string
  phase?: string
  round?: number
  scoreT?: number
  scoreCT?: number
  bomb?: 'planted' | 'defused' | 'exploded' | 'carried' | 'dropped' | 'unknown' | null
  mode?: string
  timeRemaining?: number
  playersAliveT?: number
  playersAliveCT?: number
  moneyT?: number
  moneyCT?: number
}

export interface LaunchResult {
  ok: boolean
  url: string
  error?: string
  /** 已通过 VConsole 直接注入 playdemo 指令（CS2 运行中） */
  injected?: boolean
  /** 直接启动了 cs2.exe（而非 steam:// URL） */
  direct?: boolean
  exe?: string
  /** 复制到 CS2 目录后的 demo 文件名（playdemo 注入用） */
  demoFile?: string
  /** 因语音槽位未知而未写入闭麦掩码的选手名（供所有入口统一提示） */
  unknownMuteSlots?: string[]
}

// ─── 设置 ──────────────────────────────────────────────────────────────────

export type LocalWhisperModel = 'base' | 'small' | 'medium'

/**
 * 游戏内语音 HUD 的加载方式。
 *
 * 只剩 inject：addon 路线在引擎层就走不通（2026-11-03 实测 CS2 build 判定）。
 * - panorama.dll 明写 `Addons can only add layouts in the panorama/layout/custom_game/
 *   subdirectory` 与 `Addons cannot add ui scripts`，官方 HUD 布局不允许被 addon 覆盖；
 * - `-addon <name>` 在 cs2.exe / engine2.dll / tier0.dll 里均无对应开关字符串，
 *   历史上从没有一次 `Mounting addon 'dsh_voice_hud'` 出现在 pwa_*.log。
 * inject（overrides VPK + gameinfo.gi SearchPath）是唯一真正生效的路径。
 */
export type HudMode = 'inject' | 'off'

/** 更新检查结果（手动检查与启动自动检查共用） */
export interface UpdateCheckResult {
  /** 检查请求本身是否成功（网络失败为 false） */
  ok: boolean
  /** 是否存在比当前版本更高的新版本 */
  hasUpdate: boolean
  currentVersion: string
  /** 新版本号（不含前导 v） */
  version?: string
  /** 发布页地址 */
  url?: string
  /** Release 说明（Markdown 原文，UI 以纯文本展示） */
  notes?: string
  publishedAt?: string
  /** 便携 zip 的下载地址（一键更新用；该 Release 没有 zip 资产时为空） */
  assetUrl?: string
  /** zip 的字节数，用于显示进度与下载后校验 */
  assetSize?: number
  /** 网络/解析失败原因（仅 ok=false 时有值） */
  error?: string
}

/** 一键更新的阶段与进度 */
export interface UpdateProgress {
  phase: 'download' | 'extract' | 'verify' | 'ready' | 'error'
  /** 已下载字节数 */
  received: number
  /** 总字节数（未知时为 0） */
  total: number
  /** 失败原因（phase='error' 时有值） */
  message?: string
}

/** 一键更新结果 */
export interface UpdateInstallResult {
  ok: boolean
  /** 失败原因（ok=false 时有值） */
  error?: string
}

/** 游戏内 HUD 中静音选手的显示方式：badge=显示禁言标志，hide=完全隐藏说话者。 */
export type MuteHudMode = 'hide' | 'badge'

/** Steam 安全自检结果（只读检查，不修改游戏文件）。 */
export interface SteamSafetyReport {
  /** 实际定位到的 CS2 安装根目录；未找到时为 null */
  installPath: string | null
  /** gameinfo.gi 是否存在 */
  gameinfoExists: boolean
  /** gameinfo.gi 是否含本项目或其他 dsh SearchPath 行 */
  gameinfoHasDsh: boolean
  /**
   * gameinfo.gi 实际换行风格。官方文件为 CRLF；历史上注入器硬编码 LF 会把它永久降级，
   * 导致 Steam 校验命中「1 个文件不匹配」。'unknown' 表示文件不存在或读取失败。
   */
  gameinfoNewline?: 'crlf' | 'lf' | 'unknown'
  /** gameinfo.gi 换行是否可疑（存在但为 LF）——为 true 时 officialClean 为 false */
  gameinfoNewlineSuspect?: boolean
  /** gameinfo.gi.dsh_inject.bak 是否残留 */
  backupExists: boolean
  /** overrides 下检测到的本项目 VPK 文件名 */
  projectVpks: string[]
  /** overrides 是否含本项目 VPK */
  overridesHasProjectVpk: boolean
  /** game/csgo_addons/dsh_voice_hud 是否存在（额外内容，不计入注入残留） */
  addonPresent: boolean
  addonDir?: string
  /** addon 关键文件检查（只读） */
  addonFiles?: { path: string; exists: boolean; size: number }[]
  /** addon 关键文件是否齐全 */
  addonComplete?: boolean
  /** 没有任何本项目注入残留（SearchPath/VPK/备份）；addon 额外目录不影响该判定 */
  officialClean: boolean
  /** 当前启动是否会实际加载注入内容（gameinfo 含 dsh 行或 overrides 含本项目 VPK） */
  activeInjection: boolean
  cs2Running: boolean
  error?: string
}

export interface Settings {
  language: 'zh' | 'en'
  libraryRoots: string[]
  /** 上一次在目录选择框里确认的目录：下次弹框直接定位到这里 */
  lastPickDir?: string
  ui: {
    theme: 'dark' | 'light'
    /** 用户选中的背景；缺失时使用 duet，已下架的内置壁纸迁移为纯色。 */
    backdrop?: BackdropMode
    /** 是否已完成或跳过首次上手引导 */
    onboardingDone?: boolean
  }
  asr: {
    engine: AsrEngine
    localModel: LocalWhisperModel
    cloudBaseUrl: string
    cloudApiKey: string
    cloudModel: string
    /** 转写语言（whisper ISO-639-1 代码；'auto'=自动检测）。中文语音建议 'zh'（简体输出） */
    language: string
  }
  ai: {
    baseUrl: string
    apiKey: string
    model: string
  }
  cs2: {
    installPath?: string
    vconsolePort?: number
    gsiPort?: number
    useToolsMode?: boolean
    /** 用户自定义启动项（空格分隔，如 "-novid"），软件启动 CS2 时自动带上 */
    launchArgs?: string
    /** 播放模式：已收敛为唯一官方原生回放（历史配置中的 'tools' 会在读取时迁移为 'native'） */
    playMode?: 'native'
    playResolution?: string
    /** 游戏内语音 HUD 模式（仅 inject / off；addon 已被引擎否决，见 HudMode 注释） */
    hudMode?: HudMode
  }
  overlay: {
    enabled: boolean
    position: OverlayPosition
    x?: number
    y?: number
    clickThrough: boolean
    scale: number
    /** 静音选手列表（steamId 或 选手名） */
    mutedPlayers?: string[]
    /** 悬浮层是否显示静音选手的闭麦头像（true: 显示闭麦图标头像; false: 完全不显示静音选手） */
    showMutedSpeakers?: boolean
    /** 游戏内 HUD 中静音选手的显示方式；静态 per-launch，播放中修改下次启动生效 */
    muteHudMode?: MuteHudMode
  }
  update: {
    /** 启动时自动检查更新 */
    checkOnStartup: boolean
    /** 用户点「稍后提醒」后，到这个时间点之前不再弹窗（ISO 时间字符串） */
    snoozeUntil?: string
    /** 用户勾了「不再提示这个版本」：该版本号永久跳过 */
    skipVersion?: string
  }
}

export type OverlayPosition =
  | 'bottom-left'
  | 'bottom-center'
  | 'bottom-right'
  | 'top-left'
  | 'custom'

export const DEFAULT_SETTINGS: Settings = {
  language: 'zh',
  libraryRoots: [],
  ui: {
    theme: 'dark',
    backdrop: 'duet',
    onboardingDone: false
  },
  asr: {
    engine: 'local',
    localModel: 'small',
    // 云端只保留「自定义 API」入口：之前推荐的 Groq 在国内被 Cloudflare 整段 403（连无 key 请求都 403），
    // 留着它只会让人以为功能坏了，所以默认不再指任何服务商，由用户自己填兼容 Whisper 的地址。
    cloudBaseUrl: '',
    cloudApiKey: '',
    cloudModel: 'whisper-1',
    language: 'auto'
  },
  ai: {
    baseUrl: 'https://api.siliconflow.cn/v1',
    apiKey: '',
    model: 'Qwen/Qwen2.5-7B-Instruct'
  },
  cs2: {
    launchArgs: '',
    playMode: 'native',
    hudMode: 'inject'
  },
  overlay: {
    enabled: false,
    position: 'bottom-left',
    clickThrough: false,
    scale: 1,
    mutedPlayers: [],
    showMutedSpeakers: true,
    muteHudMode: 'badge'
  },
  update: {
    checkOnStartup: true
  }
}

// ─── IPC 契约 ──────────────────────────────────────────────────────────────

/** renderer -> main 调用 */
export interface Api {
  window: {
    minimize: () => Promise<void>
    toggleMaximize: () => Promise<void>
    close: () => Promise<void>
    isMaximized: () => Promise<boolean>
  }
  appearance: {
    getBackdrop: () => Promise<BackdropState>
    setBackdrop: (mode: BackdropMode) => Promise<void>
    pickWallpaper: () => Promise<WallpaperPickResult>
  }
  settings: {
    get: () => Promise<Settings>
    set: (patch: Partial<Settings>) => Promise<Settings>
    /** 查询当前系统是否启用本地密钥加密（Windows DPAPI） */
    encryptionStatus: () => Promise<{ active: boolean }>
  }
  library: {
    list: () => Promise<DemoMeta[]>
    detail: (id: string) => Promise<DemoDetail | null>
    addRoot: () => Promise<string[]>
    removeRoot: (root: string) => Promise<void>
    rescan: () => Promise<void>
    remove: (id: string, opts?: { deleteFile?: boolean }) => Promise<void>
    parse: (id: string, force?: boolean) => Promise<void>
    parseAll: () => Promise<void>
    detectPlatformRoots: () => Promise<DetectedPlatformRoot[]>
    autoAddPlatformRoots: () => Promise<{ added: DetectedPlatformRoot[]; roots: string[] }>
    /** 拖拽导入 .dem / .zip 或文件夹 */
    importPaths: (paths: string[]) => Promise<ImportDropResult>
  }
  favorites: {
    list: () => Promise<Favorite[]>
    add: (id: string) => Promise<Favorite>
    remove: (id: string) => Promise<void>
    reveal: () => Promise<void>
  }
  bookmarks: {
    list: (demoId?: string) => Promise<DemoBookmark[]>
    add: (item: {
      demoId: string
      tick: number
      timeSec: number
      roundNum?: number
      tag: BookmarkTag
      label: string
      note?: string
      playerName?: string
    }) => Promise<DemoBookmark>
    update: (
      id: string,
      patch: Partial<Pick<DemoBookmark, 'tag' | 'label' | 'note'>>
    ) => Promise<DemoBookmark | null>
    remove: (id: string) => Promise<boolean>
  }
  voice: {
    detect: (id: string) => Promise<{ hasVoice: boolean; voiceSec: number }>
    extract: (id: string) => Promise<number>
    split: (id: string) => Promise<number>
    play: (
      demoId: string,
      seg: { steamId?: string; playerName: string; startSec: number; endSec: number }
    ) => Promise<string | null>
    /** 打开已提取的按选手分轨 WAV 目录（供剪辑软件直接拖入） */
    revealSplitFolder: (demoId: string) => Promise<VoiceFolderResult>
  }
  asr: {
    transcribe: (id: string, opts?: { players?: string[] }) => Promise<void>
    cancel: () => Promise<void>
  }
  ai: {
    ask: (
      id: string,
      question: string,
      history?: AiChatMessage[],
      /** 会话绑定：旧调用可省略；新调用由 AiPage 生成并回传 */
      sessionId?: string,
      /** 单次请求 id：用于过滤切换会话后到达的旧流式事件 */
      requestId?: string
    ) => Promise<{ started: boolean; error?: string }>
    cancel: () => Promise<void>
    listModels: () => Promise<string[]>
    listChats: () => Promise<AiChatSession[]>
    saveChat: (session: AiChatSession) => Promise<void>
    removeChat: (id: string) => Promise<void>
  }
  live: {
    replay: (demoId: string) => Promise<ReplayData>
    getStatus: () => Promise<LiveStatus>
    connect: () => Promise<LiveStatus>
    sendCommand: (cmd: string) => Promise<boolean>
    jumpTick: (tick: number) => Promise<boolean>
    pause: () => Promise<boolean>
    resume: () => Promise<boolean>
    setTimescale: (x: number) => Promise<boolean>
    specNext: () => Promise<boolean>
    specPrev: () => Promise<boolean>
    specGoto: (userid: number) => Promise<boolean>
    launch: (opts?: {
      demoId?: string
      playDemoPath?: string
      hudMode?: HudMode
      muteHudMode?: MuteHudMode
      startTick?: number
      tvVoiceIndices?: { low: number; high: number }
    }) => Promise<LaunchResult>
    setVoiceMask: (mask: { low: number; high: number }) => Promise<{ sent: boolean; cmd: string }>
    locateInstall: () => Promise<string | null>
    /** 只读 Steam 安全自检：gameinfo/备份/本项目 VPK/当前是否纯净 */
    steamSafety: () => Promise<SteamSafetyReport>
    restoreCleanFiles: () => Promise<{ ok: boolean; message: string }>
  }
  overlay: {
    setEnabled: (enabled: boolean, demoId?: string) => Promise<void>
    setPosition: (pos: OverlayPosition) => Promise<void>
    setClickThrough: (on: boolean) => Promise<void>
    getState: () => Promise<OverlayState | null>
    setFullPanel: (enabled: boolean, demoId?: string) => Promise<void>
    command: (cmd: string, arg?: number) => Promise<void>
  }
  engines: {
    status: () => Promise<Record<string, boolean>>
    ensure: (kind: EngineKind) => Promise<void>
    cancel: (kind: string) => Promise<boolean>
    openFolder: () => Promise<string>
  }
  app: {
    version: () => Promise<string>
    revealInFolder: (path: string) => Promise<void>
    /** 用资源管理器打开该目录；目录不存在或打开失败返回 false */
    openFolder: (path: string) => Promise<boolean>
    pickDirectory: () => Promise<string | null>
    /** 用系统浏览器打开外部链接（更新下载页等） */
    openUrl: (url: string) => Promise<void>
    /** 应用数据目录（userData，ErrorBoundary 打开数据目录用） */
    dataDir: () => Promise<string>
    /** 原生另存为导出文本/字幕/HTML 复盘报告 */
    saveTextFile: (opts: {
      defaultName: string
      content: string
      filters?: { name: string; extensions: string[] }[]
      openAfterSave?: boolean
    }) => Promise<ExportFileResult>
    /** 一键导出脱敏故障诊断包（自动隐藏全部 API Key） */
    exportDiagnostics: () => Promise<ExportFileResult>
    /** 从浏览器拖拽的 File 对象安全解析本地绝对路径（Electron 43 webUtils） */
    getPathForFile: (file: File) => string
  }
  update: {
    /** 手动/启动检查 GitHub 最新 Release（带 6 小时内存缓存） */
    check: (opts?: { force?: boolean }) => Promise<UpdateCheckResult>
    /** 用户选择「稍后提醒」：hours 小时后重新允许弹窗 */
    snooze: (hours: number) => Promise<void>
    /** 用户选择「不再提示这个版本」：该版本永久跳过；空字符串清除 */
    skip: (version: string) => Promise<void>
    /** 一键更新：下载 zip、解压到临时目录、写更新脚本，然后退出应用由脚本覆盖并重启 */
    install: (assetUrl: string, version: string) => Promise<UpdateInstallResult>
  }
}

export type EngineKind = 'csgove' | 'whisper' | 'model-base' | 'model-small' | 'model-medium'

/** main -> renderer 事件 */
export type MainEvent =
  | { type: 'window:maximized'; maximized: boolean }
  | { type: 'appearance:backdrop'; backdrop: BackdropState }
  | { type: 'library:updated'; demos: DemoMeta[] }
  | { type: 'library:item'; id: string; meta: DemoMeta }
  | { type: 'library:progress'; id: string; stage: string; progress: number }
  | { type: 'library:scan'; phase: 'walk' | 'zip' | 'done'; done: number; total: number }
  | { type: 'library:detail'; id: string; detail: DemoDetail | null }
  | { type: 'library:error'; message: string; backupPath?: string }
  | { type: 'asr:done'; demoId: string; segmentsCount: number }
  | { type: 'live:status'; status: LiveStatus }
  | { type: 'live:console'; channel: string; text: string }
  | { type: 'gsi:state'; state: GsiGameState }
  | { type: 'asr:progress'; demoId: string; stage: string; done: number; total: number; message?: string }
  | { type: 'asr:segment'; demoId: string; segment: VoiceSegment }
  | { type: 'ai:delta'; demoId: string; chunk: string; sessionId?: string; requestId: string }
  | { type: 'ai:done'; demoId: string; answer: string; sessionId?: string; requestId: string }
  | { type: 'ai:error'; demoId: string; error: string; sessionId?: string; requestId: string }
  | { type: 'engine:progress'; what: string; received: number; total: number }
  | { type: 'overlay:state'; state: OverlayState }
  | { type: 'voice:detected'; id: string; hasVoice: boolean; voiceSec: number }
  | { type: 'settings:changed'; settings: Settings }
  | { type: 'update:result'; result: UpdateCheckResult; auto?: boolean }
  | { type: 'update:progress'; progress: UpdateProgress }

export type MainEventType = MainEvent['type']

/** preload 暴露给 renderer 的事件订阅 */
export interface EventUnsubscribe {
  (): void
}

export interface ApiWithEvents extends Api {
  onEvent: <T extends MainEventType>(
    type: T,
    cb: (e: Extract<MainEvent, { type: T }>) => void
  ) => EventUnsubscribe
}

// ─── 通用 ──────────────────────────────────────────────────────────────────

export interface OverlaySpeaker {
  name: string
  team: TeamSide
  avatar?: string
  muted?: boolean
}

export interface OverlayLine {
  text: string
  playerName: string
  team: TeamSide
  tick: number
}

export interface OverlayState {
  mode: 'demo' | 'live' | 'idle'
  tick: number
  tickRate: number
  map?: string
  round?: number
  scoreT?: number
  scoreCT?: number
  speakers: OverlaySpeaker[]
  lines: OverlayLine[]
  /** 是否允许在 HUD 上渲染带闭麦标的静音选手头像（若为 false 则完全不渲染） */
  showMutedSpeakers?: boolean
  /** 全屏面板数据 */
  full?: boolean
  events?: {
    type: 'kill' | 'voice' | 'bomb'
    tick: number
    text: string
    sub?: string
    team?: TeamSide
  }[]
  players?: { name: string; team: TeamSide; kills: number; deaths: number; hs: number }[]
  rounds?: { num: number; startTick: number; endTick: number; winner: 'T' | 'CT' | 'none' }[]
}

export interface JobProgress {
  demoId: string
  stage: 'scan' | 'parse' | 'voice-extract' | 'asr-local' | 'asr-cloud'
  done: number
  total: number
  message?: string
}

