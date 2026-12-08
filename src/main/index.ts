/**
 * 主进程入口：窗口、IPC 装配、冒烟模式。
 */
import { app, BrowserWindow, dialog, ipcMain, net, shell } from 'electron'
import { readFileSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import type { HudMode, MuteHudMode, Settings, UpdateCheckResult } from '@shared/types'
import { createLibraryService } from './services/library'
import { getSettings, updateSettings } from './services/settings'

// 固定应用名，保证开发与打包后 userData 一致（%APPDATA%\CS2 Demo Analyst）
app.setName('CS2 Demo Analyst')
const smokeTest = process.env['ELECTRON_SMOKE'] === '1'

/** 读取指定目录下 package.json 的版本号；失败返回 null */
function readPackageVersion(root: string): string | null {
  try {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
      version?: string
    }
    return pkg.version || null
  } catch {
    return null
  }
}

/** 开发模式标题栏显示 package.json 版本，打包后仍使用 Electron 注入的应用版本 */
function getDisplayVersion(): string {
  if (app.isPackaged) return app.getVersion()
  // electron-vite dev 下 app.getAppPath() 通常就是项目根目录；再兜底 process.cwd()
  return readPackageVersion(app.getAppPath()) ?? readPackageVersion(process.cwd()) ?? app.getVersion()
}

let mainWindow: BrowserWindow | null = null
let settingsSetSeq = 0
const library = createLibraryService(() => mainWindow, getSettings)
import { LiveService, isCs2Running } from './services/live'
const live = new LiveService({
  status: (s) => mainWindow?.webContents.send('live:status', { status: s }),
  consoleLine: (channel, text) =>
    mainWindow?.webContents.send('live:console', { channel, text })
})
import { AiService } from './services/ai'
import { prepareUpdate, pruneOldUpdateDirs } from './services/updater'
const ai = new AiService({
  delta: (demoId, chunk, sessionId, requestId) =>
    mainWindow?.webContents.send('ai:delta', { demoId, chunk, sessionId, requestId }),
  done: (demoId, answer, sessionId, requestId) =>
    mainWindow?.webContents.send('ai:done', { demoId, answer, sessionId, requestId }),
  error: (demoId, error, sessionId, requestId) =>
    mainWindow?.webContents.send('ai:error', { demoId, error, sessionId, requestId })
})

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1080,
    minHeight: 680,
    show: false,
    frame: false,
    backgroundColor: '#0A0C0F',
    icon: join(app.getAppPath(), 'build', 'icon-256.png'),
    title: 'CS2 Demo Analyst',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })

  mainWindow.on('ready-to-show', () => mainWindow?.show())

  mainWindow.on('maximize', () => mainWindow?.webContents.send('window:maximized', true))
  mainWindow.on('unmaximize', () => mainWindow?.webContents.send('window:maximized', false))

  // 外链统一交给系统浏览器；其他 window.open 一律拒绝，避免弹出不可控窗口。
  // 只拦截新窗口请求，不影响 loadURL/loadFile 的应用内导航。
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      void shell.openExternal(url).catch(() => {})
    }
    return { action: 'deny' }
  })

  // 开发辅助：--route=library/demoId 直接打开指定页面
  const routeArg = process.argv.find((a) => a.startsWith('--route='))
  const route = routeArg ? routeArg.slice('--route='.length) : ''

  if (process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(`${process.env['ELECTRON_RENDERER_URL']}#${route}`)
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'), { hash: route })
  }

  mainWindow.on('closed', () => {
    mainWindow = null
  })
}

// ─── IPC ───────────────────────────────────────────────────────────────────

function registerIpc(): void {
  // 窗口控制
  ipcMain.handle('window:minimize', () => mainWindow?.minimize())
  ipcMain.handle('window:toggleMaximize', () => {
    if (!mainWindow) return
    mainWindow.isMaximized() ? mainWindow.unmaximize() : mainWindow.maximize()
  })
  ipcMain.handle('window:close', () => mainWindow?.close())
  ipcMain.handle('window:isMaximized', () => mainWindow?.isMaximized() ?? false)

  // 设置
  ipcMain.handle('settings:get', () => getSettings())
  ipcMain.handle('settings:set', async (_e, patch: Partial<Settings>) => {
    const seq = ++settingsSetSeq
    try {
      const settings = await updateSettings(patch)
      if (patch.libraryRoots) {
        await library.setRoots(patch.libraryRoots)
      }
      if (patch.cs2?.installPath !== undefined) {
        live.setInstallPath(patch.cs2.installPath)
      }
      if (patch.cs2?.vconsolePort !== undefined) {
        live.setPorts(patch.cs2.vconsolePort)
      }
      // 连续 set 时只广播最后一次，避免中间态覆盖渲染层正在输入的内容。
      // 事件载荷必须带 { settings } 包装（renderer 按 e.settings 读取；
      // 之前发裸对象导致 e.settings=undefined → App setSettings(undefined) → 页面全黑）
      if (seq === settingsSetSeq) {
        mainWindow?.webContents.send('settings:changed', { settings })
      }
      return settings
    } catch (err) {
      // 最后一次写入失败时广播当前已落盘设置，避免 UI 停在旧的中间态。
      if (seq === settingsSetSeq) {
        const settings = await getSettings()
        mainWindow?.webContents.send('settings:changed', { settings })
      }
      throw err
    }
  })

  // 资料库
  ipcMain.handle('library:list', () => library.list())
  ipcMain.handle('library:detail', (_e, id: string) => library.detail(id))
  ipcMain.handle('library:addRoot', () => library.addRoot())
  ipcMain.handle('library:removeRoot', (_e, root: string) => library.removeRoot(root))
  ipcMain.handle('library:rescan', () => library.rescan())
  ipcMain.handle('library:remove', (_e, id: string, opts?: { deleteFile?: boolean }) =>
    library.remove(id, opts)
  )
  ipcMain.handle('library:parse', (_e, id: string, force?: boolean) => library.parse(id, force))
  ipcMain.handle('library:parseAll', () => library.parseAll())
  ipcMain.handle('library:detectPlatformRoots', () => library.detectPlatformRoots())
  ipcMain.handle('library:autoAddPlatformRoots', () => library.autoAddPlatformRoots())

  // 收藏
  ipcMain.handle('favorites:list', async () => {
    const { favoritesList } = await import('./services/favorites')
    return favoritesList()
  })
  ipcMain.handle('favorites:add', async (_e, id: string) => {
    const { favoriteAdd } = await import('./services/favorites')
    const meta = (await library.list()).find((m) => m.id === id)
    if (!meta) throw new Error('demo not found')
    return favoriteAdd(meta)
  })
  ipcMain.handle('favorites:remove', async (_e, id: string) => {
    const { favoriteRemove } = await import('./services/favorites')
    return favoriteRemove(id)
  })
  ipcMain.handle('favorites:reveal', async () => {
    const { favoriteReveal } = await import('./services/favorites')
    return favoriteReveal()
  })

  // 语音
  ipcMain.handle('voice:detect', (_e, id: string) => library.detectVoice(id))
  ipcMain.handle('voice:extract', (_e, id: string) => library.extractVoice(id))
  // 语音分割：提取 + VAD 切段（不转写，无需 API Key），返回分段数
  ipcMain.handle('voice:split', (_e, id: string) => library.splitVoice(id))
  // 语音切片播放：返回 base64 编码的小 WAV（字符串过 contextBridge 无损；
  // Buffer 会被序列化成普通对象，renderer 无法还原为可播放的 Blob）
  ipcMain.handle(
    'voice:play',
    async (
      _e,
      demoId: string,
      seg: { steamId?: string; playerName: string; startSec: number; endSec: number }
    ) => {
      const { sliceVoiceWav } = await import('./services/asr')
      const buf = await sliceVoiceWav(demoId, seg.steamId, seg.playerName, seg.startSec, seg.endSec)
      return buf ? buf.toString('base64') : null
    }
  )

  // 转写
  ipcMain.handle('asr:transcribe', (_e, id: string, opts?: { players?: string[] }) =>
    library.transcribe(id, opts)
  )
  ipcMain.handle('asr:cancel', () => library.cancelTranscribe())

  // AI 分析
  ipcMain.handle(
    'ai:ask',
    async (
      _e,
      id: string,
      question: string,
      history?: { role: 'user' | 'assistant'; text: string }[],
      sessionId?: string,
      requestId?: string
    ) => {
      // 等待详情就绪（demo 刚加入还在解析时自动等待/重解析，而不是直接报 demo not found）
      const detail = await library.waitDetail(id)
      if (!detail) return { started: false, error: 'demo 尚未解析完成，请稍候再试（或该 demo 解析失败）' }
      const s = await getSettings()
      return ai.ask(id, question, detail, s.ai, s.language, history, sessionId, requestId)
    }
  )
  ipcMain.handle('ai:cancel', () => ai.cancel())
  ipcMain.handle('ai:listModels', async () => {
    const s = await getSettings()
    return ai.listModels({ baseUrl: s.ai.baseUrl, apiKey: s.ai.apiKey })
  })
  ipcMain.handle('ai:listChats', () => ai.listChats())
  ipcMain.handle('ai:saveChat', (_e, session) => ai.saveChat(session))
  ipcMain.handle('ai:removeChat', (_e, id: string) => ai.removeChat(id))

  // 实况 / 注入
  ipcMain.handle('live:getStatus', () => live.getStatus())
  ipcMain.handle('live:connect', () => live.connect())
  ipcMain.handle('live:sendCommand', (_e, cmd: string) => live.sendCommand(cmd))
  ipcMain.handle('live:jumpTick', (_e, tick: number) => live.jumpTick(tick))
  ipcMain.handle('live:pause', () => live.pause())
  ipcMain.handle('live:resume', () => live.resume())
  ipcMain.handle('live:setTimescale', (_e, x: number) => live.setTimescale(x))
  ipcMain.handle('live:specNext', () => live.specNext())
  ipcMain.handle('live:specPrev', () => live.specPrev())
  ipcMain.handle('live:specGoto', (_e, userid: number) => live.specGoto(userid))
  ipcMain.handle(
    'live:launch',
    async (
      _e,
      opts?: {
        toolsMode?: boolean
        playDemoPath?: string
        hudMode?: HudMode
        muteHudMode?: MuteHudMode
        startTick?: number
        tvVoiceIndices?: { low: number; high: number }
      }
    ) => {
      const s = await getSettings()
      return live.launch(
        {
          ...opts,
          toolsMode: opts?.toolsMode ?? (s.cs2.playMode === 'tools'),
          hudMode: opts?.hudMode ?? s.cs2.hudMode ?? 'inject',
          // 静态 per-launch：播放中修改设置，下次启动才生效
          muteHudMode: opts?.muteHudMode ?? s.overlay.muteHudMode ?? 'badge'
        },
        s.cs2.launchArgs ?? '',
        s.cs2.installPath
      )
    }
  )
  ipcMain.handle('live:setVoiceMask', (_e, { low, high }: { low: number; high: number }) =>
    live.setVoiceMask(low, high)
  )
  ipcMain.handle('live:installGsi', () => Promise.resolve(null))
  ipcMain.handle('live:locateInstall', () => live.locateInstall())
  ipcMain.handle('live:steamSafety', () => smokeTest ? null : live.getSteamSafety())
  ipcMain.handle('live:restoreCleanFiles', () => live.restoreCleanFiles())

  // Overlay 悬浮层
  ipcMain.handle('overlay:setEnabled', async (_e, enabled: boolean, demoId?: string) => {
    const { setEnabled } = await import('./overlay')
    let detail = null
    if (enabled && demoId) detail = await library.detail(demoId)
    setEnabled(enabled, demoId, detail)
  })
  ipcMain.handle('overlay:setPosition', async (_e, pos: string) => {
    const { setPosition } = await import('./overlay')
    setPosition(pos as never)
  })
  ipcMain.handle('overlay:setClickThrough', async (_e, on: boolean) => {
    const { setClickThrough } = await import('./overlay')
    setClickThrough(on)
  })
  ipcMain.handle('overlay:getState', async () => {
    const { getState } = await import('./overlay')
    return getState()
  })
  ipcMain.handle('overlay:setFullPanel', async (_e, enabled: boolean, demoId?: string) => {
    const { setFullPanel } = await import('./overlay')
    let detail = null
    if (enabled && demoId) detail = await library.detail(demoId)
    setFullPanel(enabled, demoId, detail)
  })
  ipcMain.handle('overlay:command', async (_e, cmd: string, arg?: number) => {
    const { command } = await import('./overlay')
    command(cmd, arg)
  })

  // 引擎/模型管理
  ipcMain.handle('engines:status', async () => {
    const { engineStatus } = await import('./services/engines')
    return engineStatus()
  })
  ipcMain.handle('engines:ensure', async (_e, kind: string) => {
    const { ensureCsgove, ensureWhisperCli, ensureWhisperModel } = await import('./services/engines')
    const onProgress = (p: { what: string; received: number; total: number }) => {
      mainWindow?.webContents.send('engine:progress', p)
    }
    switch (kind) {
      case 'csgove':
        await ensureCsgove(onProgress)
        break
      case 'whisper':
        await ensureWhisperCli(onProgress)
        break
      case 'model-base':
        await ensureWhisperModel('base', onProgress)
        break
      case 'model-small':
        await ensureWhisperModel('small', onProgress)
        break
      case 'model-medium':
        await ensureWhisperModel('medium', onProgress)
        break
      default:
        throw new Error(`unknown engine kind ${kind}`)
    }
  })
  ipcMain.handle('engines:cancel', async (_e, kind: string) => {
    const { cancelEngine } = await import('./services/engines')
    return cancelEngine(kind)
  })
  ipcMain.handle('engines:openFolder', async () => {
    const { openEnginesFolder } = await import('./services/engines')
    return openEnginesFolder()
  })

  // 通用
  ipcMain.handle('app:version', () => getDisplayVersion())
  ipcMain.handle('app:revealInFolder', (_e, path: string) => {
    shell.showItemInFolder(path)
  })
  /** 直接打开某个目录的窗口（资料库目录行右侧的「打开文件夹」按钮） */
  ipcMain.handle('app:openFolder', async (_e, path: string) => {
    if (typeof path !== 'string' || !path) return false
    try {
      const st = await stat(path)
      if (!st.isDirectory()) return false
    } catch {
      return false
    }
    // 首选 Electron 的 shell.openPath；它在少数环境下会返回 "Failed to open path"
    // （例如父进程受作业对象管辖时 ShellExecute 启动的资源管理器被连带结束），
    // 这时退回到直接拉起 explorer.exe，用户看到的效果一样。
    const err = await shell.openPath(path)
    if (!err) return true
    try {
      const child = spawn('explorer.exe', [path], { detached: true, stdio: 'ignore' })
      child.unref()
      return true
    } catch {
      return false
    }
  })
  ipcMain.handle('app:openUrl', (_e, url: string) => {
    if (typeof url === 'string' && /^https?:\/\//.test(url)) return shell.openExternal(url)
  })
  ipcMain.handle('app:dataDir', () => app.getPath('userData'))

  // ─── 更新检测 IPC ───
  ipcMain.handle('update:check', (_e, opts?: { force?: boolean }) => checkForUpdate(opts))
  ipcMain.handle('update:snooze', async (_e, hours: number) => {
    const h = Number.isFinite(hours) && hours > 0 ? Math.min(hours, 24 * 365) : 24
    const cur = (await getSettings()).update
    await updateSettings({
      update: { ...cur, snoozeUntil: new Date(Date.now() + h * 3600_000).toISOString() }
    })
    updateCache = null
  })
  ipcMain.handle('update:skip', async (_e, version: string) => {
    const cur = (await getSettings()).update
    await updateSettings({
      update: { ...cur, skipVersion: String(version ?? '').replace(/^v/, '') }
    })
    updateCache = null
  })
  ipcMain.handle('update:install', async (_e, assetUrl: string, version: string) =>
    prepareUpdate({
      assetUrl: String(assetUrl ?? ''),
      version: String(version ?? ''),
      onProgress: (p) => mainWindow?.webContents.send('update:progress', { progress: p })
    })
  )
  // 目录选择（设置页选 CS2 安装路径等）
  ipcMain.handle('app:pickDirectory', async () => {
    if (!mainWindow) return null
    // 默认定位到上次确认过的目录，用户不必每次从默认位置重新找
    const remembered = (await getSettings()).lastPickDir
    let defaultPath: string | undefined
    if (remembered) {
      try {
        if ((await stat(remembered)).isDirectory()) defaultPath = remembered
      } catch {
        /* 目录已不存在 → 用系统默认位置 */
      }
    }
    const res = await dialog.showOpenDialog(mainWindow, {
      title: '选择目录',
      properties: ['openDirectory'],
      ...(defaultPath ? { defaultPath } : {})
    })
    if (res.canceled) return null
    const picked = res.filePaths[0] ?? null
    if (picked) await updateSettings({ lastPickDir: picked }).catch(() => {})
    return picked
  })
}

// ─── 更新检测（GitHub Releases）─────────────────────────────────────────────

const UPDATE_REPO = 'B-LIPSTICK/cs2-demo-analyst'
/** 内存缓存：6 小时内不重复请求 GitHub（手动强制检查除外） */
const UPDATE_CACHE_MS = 6 * 60 * 60 * 1000
let updateCache: { at: number; result: UpdateCheckResult } | null = null

/** 'v1.2.3' / '1.2.3' → [1,2,3]；解析失败返回 null */
function parseVer(v: string): number[] | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)/.exec(v.trim())
  if (!m) return null
  return [Number(m[1]), Number(m[2]), Number(m[3])]
}

function newerVer(a: number[], b: number[]): boolean {
  for (let i = 0; i < 3; i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0)
  }
  return false
}

/**
 * 拉取 GitHub 最新 Release 并比较版本。
 * - force=false 且内存缓存未过期 → 直接返回缓存，不发请求
 * - notes 取 Release body 原文（Markdown），由渲染层按纯文本展示
 * - 网络失败/被墙返回 ok:false（渲染层据此静默，不打扰用户）
 */
async function checkForUpdate(opts?: { force?: boolean }): Promise<UpdateCheckResult> {
  const currentVersion = getDisplayVersion()
  if (!opts?.force && updateCache && Date.now() - updateCache.at < UPDATE_CACHE_MS) {
    return updateCache.result
  }
  const fail = (error: string): UpdateCheckResult => ({ ok: false, hasUpdate: false, currentVersion, error })
  try {
    const res = await net.fetch(`https://api.github.com/repos/${UPDATE_REPO}/releases/latest`, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'cs2-demo-analyst' },
      signal: AbortSignal.timeout(8000)
    })
    if (!res.ok) return fail(`GitHub API ${res.status}`)
    const data = (await res.json()) as {
      tag_name?: string
      html_url?: string
      body?: string
      published_at?: string
      assets?: { name?: string; browser_download_url?: string; size?: number }[]
    }
    const latest = parseVer(data.tag_name ?? '')
    const cur = parseVer(currentVersion)
    if (!latest || !cur) return fail('无法解析版本号')
    const version = String(data.tag_name ?? '').replace(/^v/, '')
    // 一键更新用便携 zip：优先匹配「win64-portable.zip」，退而取第一个 .zip 资产。
    const assets = Array.isArray(data.assets) ? data.assets : []
    const zipAsset =
      assets.find((a) => typeof a.name === 'string' && /win64-portable\.zip$/i.test(a.name)) ??
      assets.find((a) => typeof a.name === 'string' && /\.zip$/i.test(a.name))
    const result: UpdateCheckResult = {
      ok: true,
      hasUpdate: newerVer(latest, cur),
      currentVersion,
      version,
      url: data.html_url ?? `https://github.com/${UPDATE_REPO}/releases`,
      notes: typeof data.body === 'string' ? data.body : '',
      publishedAt: data.published_at,
      assetUrl: zipAsset?.browser_download_url,
      assetSize: typeof zipAsset?.size === 'number' ? zipAsset.size : undefined
    }
    updateCache = { at: Date.now(), result }
    return result
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err))
  }
}

/**
 * 启动时自动检查：尊重设置里的 checkOnStartup / snoozeUntil / skipVersion。
 * 三个条件任一命中都不弹窗；用户手动检查（设置页按钮）绕过这些条件。
 */
async function autoCheckForUpdate(): Promise<void> {
  try {
    const s = await getSettings()
    if (!s.update.checkOnStartup) return
    const result = await checkForUpdate()
    if (!result.ok || !result.hasUpdate) return
    if (s.update.skipVersion && s.update.skipVersion === result.version) return
    if (s.update.snoozeUntil && Date.parse(s.update.snoozeUntil) > Date.now()) return
    mainWindow?.webContents.send('update:result', { result, auto: true })
  } catch {
    /* 静默 */
  }
}

// ─── 生命周期 ──────────────────────────────────────────────────────────────

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
  })

  app.whenReady().then(() => {
    registerIpc()
    createWindow()
    // Smoke testing verifies the desktop window without touching a real game or library.
    if (!smokeTest) {
      setTimeout(() => void autoCheckForUpdate(), 8000)
      void pruneOldUpdateDirs()
      void library.init()
    }
    void getSettings().then((s) => {
      live.setInstallPath(s.cs2.installPath)
      if (!smokeTest) live.start()
      // 启动时自动检查并清理历史遗留未签名文件（steam_appid.txt 等），确保 VAC 纯净
      if (!smokeTest && s.cs2.installPath) {
        void isCs2Running().then((running) => {
          if (!running) void live.restoreCleanFiles().catch(() => {})
        })
      }
      // 开发模式: --ai-mock 本地生成 AI 回答（无需 Key/网络）
      if (process.argv.includes('--ai-mock')) {
        ai.setMock(true)
        console.log('[ai-mock] AI mock mode on')
      }
    })

    // 开发模式: --overlay-demo=<demoId|文件名片段> 等待解析完成后在悬浮层启动演示
    const overlayDemoArg = process.argv.find((a) => a.startsWith('--overlay-demo='))
    if (overlayDemoArg) {
      const key = overlayDemoArg.slice('--overlay-demo='.length)
      ;(async () => {
        let meta: Awaited<ReturnType<typeof library.list>>[number] | null = null
        for (let i = 0; i < 120; i++) {
          const demos = await library.list()
          meta = demos.find((d) => d.id === key || d.fileName.includes(key)) ?? null
          if (meta && meta.status === 'ready') break
          await new Promise((r) => setTimeout(r, 1000))
        }
        if (!meta || meta.status !== 'ready') {
          console.error(`[overlay] demo not ready: ${key}`)
          app.exit(1)
          return
        }
        const detail = await library.detail(meta.id)
        const { setEnabled } = await import('./overlay')
        setEnabled(true, meta.id, detail)
        console.log(`[overlay] demo sim started: ${detail?.voice.length ?? 0} voice segments`)
      })()
    }
    // 开发模式: --fullpanel-demo=<demoId|文件名片段> 等待解析完成后启动全屏面板
    const fullDemoArg = process.argv.find((a) => a.startsWith('--fullpanel-demo='))
    if (fullDemoArg) {
      const key = fullDemoArg.slice('--fullpanel-demo='.length)
      ;(async () => {
        let meta: Awaited<ReturnType<typeof library.list>>[number] | null = null
        for (let i = 0; i < 120; i++) {
          const demos = await library.list()
          meta = demos.find((d) => d.id === key || d.fileName.includes(key)) ?? null
          if (meta && meta.status === 'ready') break
          await new Promise((r) => setTimeout(r, 1000))
        }
        if (!meta || meta.status !== 'ready') {
          console.error(`[fullpanel] demo not ready: ${key}`)
          app.exit(1)
          return
        }
        const detail = await library.detail(meta.id)
        const { setFullPanel } = await import('./overlay')
        setFullPanel(true, meta.id, detail)
        console.log(`[fullpanel] started: ${detail?.voice.length ?? 0} voice segments`)
      })()
    }
    // 开发模式: --transcribe=<demoId|文件名片段> 等待解析完成后执行转写并退出
    const transcribeArg = process.argv.find((a) => a.startsWith('--transcribe='))
    if (transcribeArg) {
      const key = transcribeArg.slice('--transcribe='.length)
      ;(async () => {
        let meta: Awaited<ReturnType<typeof library.list>>[number] | null = null
        for (let i = 0; i < 120; i++) {
          const demos = await library.list()
          meta = demos.find((d) => d.id === key || d.fileName.includes(key)) ?? null
          if (meta && meta.status === 'ready') break
          await new Promise((r) => setTimeout(r, 1000))
        }
        if (!meta || meta.status !== 'ready') {
          console.error(`[transcribe] demo not ready: ${key}`)
          app.exit(1)
          return
        }
        const t0 = Date.now()
        try {
          await library.transcribe(meta.id)
          const det = await library.detail(meta.id)
          const secs = ((Date.now() - t0) / 1000).toFixed(1)
          console.log(`[transcribe] done: ${det?.voice.length ?? 0} segments in ${secs}s`)
          if (det?.voice.length) {
            console.log('sample:', JSON.stringify(det.voice.slice(0, 3)))
          }
        } catch (err) {
          console.error('[transcribe] FAILED', err)
          app.exit(1)
          return
        }
        app.exit(0)
      })()
    }

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })

    // 冒烟模式：加载完成后退出（用于无头验证）
    if (smokeTest) {
      mainWindow?.webContents.on('did-finish-load', () => {
        console.log(`[smoke] renderer loaded OK; version=${getDisplayVersion()}`)
        setTimeout(() => app.exit(0), 500)
      })
      mainWindow?.webContents.on('did-fail-load', (_e, code, desc) => {
        console.error(`[smoke] load failed: ${code} ${desc}`)
        app.exit(1)
      })
    }

    // 截图模式：--screenshot <path> 渲染后直接捕获窗口内容（--shot-delay 毫秒可调）
    const shotIdx = process.argv.indexOf('--screenshot')
    if (shotIdx >= 0 && process.argv[shotIdx + 1]) {
      const shotPath = process.argv[shotIdx + 1]
      const delayArg = process.argv.find((a) => a.startsWith('--shot-delay='))
      const delay = delayArg ? Number(delayArg.slice('--shot-delay='.length)) || 1600 : 1600
      const isOverlayShot = Boolean(
        process.argv.find((a) => a.startsWith('--overlay-demo=')) ||
        process.argv.find((a) => a.startsWith('--fullpanel-demo='))
      )
      const target = () => {
        if (process.argv.find((a) => a.startsWith('--fullpanel-demo='))) {
          return import('./overlay').then((m) => m.getFullWindow())
        }
        if (isOverlayShot) {
          return import('./overlay').then((m) => m.getOverlayWindow())
        }
        return Promise.resolve(mainWindow)
      }
      const onLoaded = async () => {
        // 测试钩子：截图前在渲染进程执行 JS（模拟改设置/切语言等交互，验证 UI 不黑屏）
        const evalArg = process.argv.find((a) => a.startsWith('--eval-js='))
        if (evalArg) {
          try {
            const code = evalArg.slice('--eval-js='.length)
            const r = await mainWindow?.webContents.executeJavaScript(code, true)
            console.log(`[eval-js] result=${JSON.stringify(r) ?? 'undefined'}`)
          } catch (e) {
            console.error('[eval-js] failed', e)
          }
        }
        setTimeout(async () => {
          try {
            let win: BrowserWindow | null = null
            for (let i = 0; i < 8 && !win; i++) {
              win = await target()
              if (!win) await new Promise((r) => setTimeout(r, 500))
            }
            if (!win) throw new Error('target window not found')
            const image = await win.webContents.capturePage()
            const { promises: fs } = await import('node:fs')
            await fs.writeFile(shotPath, image.toPNG())
            console.log(`[shot] saved ${shotPath}`)
          } catch (e) {
            console.error('[shot] failed', e)
          }
          app.exit(0)
        }, delay)
      }
      if (isOverlayShot) {
        // 悬浮层窗口加载完成后再等演示推进
        setTimeout(onLoaded, delay)
      } else {
        mainWindow?.webContents.on('did-finish-load', onLoaded)
      }
    }
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
}
