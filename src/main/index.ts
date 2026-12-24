/// <reference types="electron-vite/node" />
/**
 * 主进程入口：窗口、IPC 装配、冒烟模式。
 */
import { app, BrowserWindow, dialog, ipcMain, net, protocol, shell } from 'electron'
import { readFileSync } from 'node:fs'
import { stat, writeFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { CLEAR_WINDOW_BACKGROUND, createAppearanceController, supportsWindowAlpha } from './services/appearance'
import type {
  BookmarkTag,
  ExportFileResult,
  HudMode,
  MuteHudMode,
  Settings,
  UpdateCheckResult
} from '@shared/types'
import { BRAND, releasePageUrl } from '@shared/brand'
import { hasStableUpdate } from '@shared/updateVersion'
import { bookmarkStore } from './services/bookmarks'
import { buildDiagnosticBundle, recordDiagnosticLog } from './services/diagnostics'
import { createLibraryService } from './services/library'
import { createMapPreviewReader } from './services/mapPreview'
import { createReplayService, runReplayWorker } from './services/replay'
import spawnReplay from './services/replayWorker?nodeWorker'
import { isSecretEncryptionActive } from './services/secretStore'
import { getSettings, updateSettings } from './services/settings'

// 固定应用名，保证开发与打包后 userData 一致（%APPDATA%\CS2 Demo Analyst）
app.setName('CS2 Demo Analyst')
protocol.registerSchemesAsPrivileged([{ scheme: 'cs2-map', privileges: { standard: true, secure: true } }])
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
const appearance = createAppearanceController(() => mainWindow)
const library = createLibraryService(() => mainWindow, getSettings)
import { computeVoiceMask } from '../shared/voiceMask'
import { LiveService } from './services/live'
const live = new LiveService({
  status: (s) => mainWindow?.webContents.send('live:status', { status: s }),
  consoleLine: (channel, text) =>
    mainWindow?.webContents.send('live:console', { channel, text })
})
const mapPreviews = createMapPreviewReader(() => live.locateInstall())
const replays = createReplayService(library, () => live.locateInstall(), job => runReplayWorker(spawnReplay, job))

// 仅提供本机客户端内置预览，参数不接受路径，也不重定向到网络。
async function serveMapPreview(request: Request): Promise<Response> {
  const image = request.method === 'GET' ? await mapPreviews.readUrl(request.url) : null
  if (!image) return new Response(null, { status: 404 })
  return new Response(image, {
    headers: { 'Content-Type': 'image/png', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
  })
}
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
    // Alpha 是窗口创建选项，切换内置或本地图不需要销毁窗口。
    transparent: supportsWindowAlpha,
    resizable: true,
    backgroundColor: supportsWindowAlpha ? CLEAR_WINDOW_BACKGROUND : '#0A0C0F',
    icon: join(app.getAppPath(), 'build', 'icon-256.png'),
    title: 'CS2 Demo Analyst',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })

  void appearance.refresh().catch((error) => console.warn('[appearance] initialization failed', error))
  mainWindow.on('ready-to-show', () => mainWindow?.show())

  // 事件载荷按 MainEvent 约定包装为 { maximized }，确保渲染层图标与最大化状态实时同步
  mainWindow.on('maximize', () => mainWindow?.webContents.send('window:maximized', { maximized: true }))
  mainWindow.on('unmaximize', () => mainWindow?.webContents.send('window:maximized', { maximized: false }))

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

  const currentWindow = mainWindow
  currentWindow.once('closed', () => {
    appearance.releaseWindow(currentWindow)
    if (mainWindow === currentWindow) mainWindow = null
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

  // 背景只属于主窗口；选图始终由原生对话框返回用户明确授权的路径。
  const assertAppearanceRenderer = (event: Electron.IpcMainInvokeEvent) => {
    if (event.sender !== mainWindow?.webContents || event.senderFrame !== event.sender.mainFrame) {
      throw new Error('Appearance is only available to the main window')
    }
  }
  ipcMain.handle('appearance:getBackdrop', (event) => {
    assertAppearanceRenderer(event)
    return appearance.refresh()
  })
  ipcMain.handle('appearance:setBackdrop', (event, mode: unknown) => {
    assertAppearanceRenderer(event)
    return appearance.setBackdrop(mode)
  })
  ipcMain.handle('appearance:pickWallpaper', (event) => {
    assertAppearanceRenderer(event)
    return appearance.pickWallpaper()
  })

  // 设置
  ipcMain.handle('settings:get', () => getSettings())
  ipcMain.handle('settings:encryptionStatus', async () => ({
    active: await isSecretEncryptionActive()
  }))
  ipcMain.handle('settings:set', async (_e, patch: Partial<Settings>) => {
    const seq = ++settingsSetSeq
    try {
      // 设置页可能回传整组旧 ui。背景选择只由 appearance 通道写入，以免被主题/引导操作覆盖。
      const settings = await updateSettings(patch.ui ? {
        ...patch,
        ui: { theme: patch.ui.theme, onboardingDone: patch.ui.onboardingDone }
      } : patch)
      if (patch.ui?.theme !== undefined) {
        void appearance.refresh().catch((error) => console.warn('[appearance] theme sync failed', error))
      }
      if (patch.libraryRoots) {
        await library.setRoots(patch.libraryRoots)
      }
      if (patch.cs2?.installPath !== undefined) {
        live.setInstallPath(patch.cs2.installPath)
        mapPreviews.reset()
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
    library.remove(id, opts).finally(() => {
      void bookmarkStore.removeForDemo(id).catch(() => {})
    })
  )
  ipcMain.handle('library:parse', (_e, id: string, force?: boolean) => library.parse(id, force))
  ipcMain.handle('library:parseAll', () => library.parseAll())
  ipcMain.handle('library:detectPlatformRoots', () => library.detectPlatformRoots())
  ipcMain.handle('library:autoAddPlatformRoots', () => library.autoAddPlatformRoots())
  ipcMain.handle('library:importPaths', (_e, paths: string[]) => library.importPaths(paths))

  // 书签 / 待剪辑清单
  ipcMain.handle('bookmarks:list', (_e, demoId?: string) => bookmarkStore.list(demoId))
  ipcMain.handle(
    'bookmarks:add',
    (
      _e,
      item: {
        demoId: string
        tick: number
        timeSec: number
        roundNum?: number
        tag: BookmarkTag
        label: string
        note?: string
        playerName?: string
      }
    ) => bookmarkStore.add(item)
  )
  ipcMain.handle(
    'bookmarks:update',
    (_e, id: string, patch: { tag?: BookmarkTag; label?: string; note?: string }) =>
      bookmarkStore.update(id, patch)
  )
  ipcMain.handle('bookmarks:remove', (_e, id: string) => bookmarkStore.remove(id))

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
  ipcMain.handle('voice:revealSplitFolder', (_e, id: string) => library.revealSplitFolder(id))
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
  ipcMain.handle('live:replay', (_e, id: string) => replays.replay(id))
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
        demoId?: string
        playDemoPath?: string
        hudMode?: HudMode
        muteHudMode?: MuteHudMode
        startTick?: number
        tvVoiceIndices?: { low: number; high: number }
      }
    ) => {
      const s = await getSettings()
      let playDemoPath = opts?.playDemoPath
      let tvVoiceIndices = opts?.tvVoiceIndices
      let unknownMuteSlots: string[] | undefined

      if (opts?.demoId) {
        const detail = await library.detail(opts.demoId).catch(() => null)
        const meta =
          detail?.meta ??
          (await library.list().catch(() => [])).find((item) => item.id === opts.demoId) ??
          null
        if (!playDemoPath && meta?.path) {
          playDemoPath = meta.path
        }
        if (!tvVoiceIndices) {
          const computed = computeVoiceMask(
            meta?.players ?? [],
            s.overlay?.mutedPlayers ?? []
          )
          tvVoiceIndices = { low: computed.low, high: computed.high }
          if (computed.unknownSlots.length > 0) {
            unknownMuteSlots = computed.unknownSlots
          }
        }
      }

      const result = await live.launch(
        {
          playDemoPath,
          startTick: opts?.startTick,
          tvVoiceIndices,
          hudMode: opts?.hudMode ?? s.cs2.hudMode ?? 'inject',
          // 静态 per-launch：播放中修改设置，下次启动才生效
          muteHudMode: opts?.muteHudMode ?? s.overlay.muteHudMode ?? 'badge'
        },
        s.cs2.launchArgs ?? '',
        s.cs2.installPath
      )
      return unknownMuteSlots ? { ...result, unknownMuteSlots } : result
    }
  )
  ipcMain.handle('live:setVoiceMask', (_e, { low, high }: { low: number; high: number }) =>
    live.setVoiceMask(low, high)
  )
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
  ipcMain.handle(
    'app:saveTextFile',
    async (
      _e,
      opts: {
        defaultName: string
        content: string
        filters?: { name: string; extensions: string[] }[]
        openAfterSave?: boolean
      }
    ): Promise<ExportFileResult> => {
      if (!mainWindow) return { ok: false, error: 'Window unavailable' }
      try {
        const res = await dialog.showSaveDialog(mainWindow, {
          defaultPath: opts.defaultName,
          filters: opts.filters
        })
        if (res.canceled || !res.filePath) return { ok: false, canceled: true }
        await writeFile(res.filePath, opts.content, 'utf-8')
        if (opts.openAfterSave) {
          void shell.openPath(res.filePath).catch(() => {})
        }
        return { ok: true, path: res.filePath }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        recordDiagnosticLog('export', msg)
        return { ok: false, error: msg }
      }
    }
  )
  ipcMain.handle('app:exportDiagnostics', async (): Promise<ExportFileResult> => {
    if (!mainWindow) return { ok: false, error: 'Window unavailable' }
    try {
      const { engineStatus } = await import('./services/engines')
      const [settings, steamSafety, engines, demos, secretEncrypted] = await Promise.all([
        getSettings(),
        smokeTest ? Promise.resolve(null) : live.getSteamSafety().catch(() => null),
        engineStatus().catch(() => ({})),
        library.list().catch(() => []),
        isSecretEncryptionActive()
      ])
      const content = buildDiagnosticBundle({
        appVersion: getDisplayVersion(),
        settings,
        steamSafety,
        engines,
        demos,
        secretEncrypted
      })
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
      const res = await dialog.showSaveDialog(mainWindow, {
        defaultPath: `cs2-demo-analyst-diagnostics-${stamp}.json`,
        filters: [{ name: 'JSON', extensions: ['json'] }]
      })
      if (res.canceled || !res.filePath) return { ok: false, canceled: true }
      await writeFile(res.filePath, content, 'utf-8')
      shell.showItemInFolder(res.filePath)
      return { ok: true, path: res.filePath }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      recordDiagnosticLog('diagnostics', msg)
      return { ok: false, error: msg }
    }
  })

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

const UPDATE_REPO = BRAND.updateRepo
/** 内存缓存：6 小时内不重复请求 GitHub（手动强制检查除外） */
const UPDATE_CACHE_MS = 6 * 60 * 60 * 1000
let updateCache: { at: number; result: UpdateCheckResult } | null = null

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
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': BRAND.userAgent },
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
    const version = String(data.tag_name ?? '').trim().replace(/^v/, '')
    const hasUpdate = hasStableUpdate(version, currentVersion)
    if (hasUpdate === null) return fail('无法解析版本号')
    // 一键更新用便携 zip：优先匹配「win64-portable.zip」，退而取第一个 .zip 资产。
    const assets = Array.isArray(data.assets) ? data.assets : []
    const zipAsset =
      assets.find((a) => typeof a.name === 'string' && /win64-portable\.zip$/i.test(a.name)) ??
      assets.find((a) => typeof a.name === 'string' && /\.zip$/i.test(a.name))
    const result: UpdateCheckResult = {
      ok: true,
      hasUpdate,
      currentVersion,
      version,
      url: data.html_url ?? releasePageUrl(),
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
    protocol.handle('cs2-map', serveMapPreview)
    registerIpc()
    app.once('will-quit', appearance.observeSystem())
    createWindow()
    // Smoke testing verifies the desktop window without touching a real game or library.
    if (!smokeTest) {
      setTimeout(() => void autoCheckForUpdate(), 8000)
      void pruneOldUpdateDirs()
      void library.init()
    }
    void getSettings().then((s) => {
      live.setInstallPath(s.cs2.installPath)
      // live.start() 内部已串行执行一次启动期残留检查与暂存回收，避免并发竞争读写 gameinfo.gi
      if (!smokeTest) live.start()
      // 开发模式: --ai-mock 本地生成 AI 回答（无需 Key/网络）
      if (process.argv.includes('--ai-mock')) {
        ai.setMock(true)
        console.log('[ai-mock] AI mock mode on')
      }
    })

    // 开发模式: --overlay-demo=<demoId|文件名片段> 等待解析完成后在悬浮层启动演示
    const overlayDemoArg = !smokeTest && process.argv.find((a) => a.startsWith('--overlay-demo='))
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
    const fullDemoArg = !smokeTest && process.argv.find((a) => a.startsWith('--fullpanel-demo='))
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
    const transcribeArg = !smokeTest && process.argv.find((a) => a.startsWith('--transcribe='))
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

    const shotIdx = process.argv.indexOf('--screenshot')
    const shotPath = shotIdx >= 0 ? process.argv[shotIdx + 1] : undefined
    const evalArg = process.argv.find((a) => a.startsWith('--eval-js='))
    const isolatedProbe = smokeTest && !app.isPackaged && !!(shotPath || evalArg)
    const runRendererProbe = async (): Promise<boolean> => {
      if (!evalArg) return true
      try {
        const code = evalArg.slice('--eval-js='.length)
        const result = await mainWindow?.webContents.executeJavaScript(code, true)
        console.log(`[eval-js] result=${JSON.stringify(result) ?? 'undefined'}`)
        return true
      } catch (error) {
        console.error('[eval-js] failed', error)
        return false
      }
    }

    // 冒烟模式默认加载即退。开发构建可以等待探针或截图完成，仍不启动游戏服务或扫描录像。
    if (smokeTest) {
      mainWindow?.webContents.once('did-finish-load', () => {
        console.log(`[smoke] renderer loaded OK; version=${getDisplayVersion()}`)
        if (!isolatedProbe) setTimeout(() => app.exit(0), 500)
        else if (!shotPath) void runRendererProbe().then((ok) => app.exit(ok ? 0 : 1))
      })
      mainWindow?.webContents.once('did-fail-load', (_e, code, desc) => {
        console.error(`[smoke] load failed: ${code} ${desc}`)
        app.exit(1)
      })
    }

    // 截图模式：--screenshot <path> 渲染后直接捕获窗口内容（--shot-delay 毫秒可调）
    if (shotPath && (!smokeTest || isolatedProbe)) {
      const delayArg = process.argv.find((a) => a.startsWith('--shot-delay='))
      const delay = delayArg ? Number(delayArg.slice('--shot-delay='.length)) || 1600 : 1600
      const isOverlayShot = Boolean(overlayDemoArg || fullDemoArg)
      const target = () => {
        if (fullDemoArg) {
          return import('./overlay').then((m) => m.getFullWindow())
        }
        if (isOverlayShot) {
          return import('./overlay').then((m) => m.getOverlayWindow())
        }
        return Promise.resolve(mainWindow)
      }
      const onLoaded = async () => {
        // 测试钩子：截图前在渲染进程执行 JS（模拟改设置/切语言等交互，验证 UI 不黑屏）
        const evalOk = await runRendererProbe()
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
            app.exit(evalOk ? 0 : 1)
          } catch (e) {
            console.error('[shot] failed', e)
            app.exit(1)
          }
        }, delay)
      }
      if (isOverlayShot) {
        // 悬浮层窗口加载完成后再等演示推进
        setTimeout(onLoaded, delay)
      } else {
        mainWindow?.webContents.once('did-finish-load', onLoaded)
      }
    }
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
}
