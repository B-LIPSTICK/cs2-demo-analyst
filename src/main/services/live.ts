/**
 * 回放会话（Playback Session）协调模块：
 *  - 进程检测与被动 VConsole 实时控制台通道（保留看录像时实时静音与跳 tick）
 *  - 唯一原生回放入口（+exec dsh-play.cfg + 可选 Voice HUD 注入；已退场 -tools 模式，绝不触碰 steam_appid.txt）
 *  - 串行化会话退出与启动残留清理（守护 gameinfo.gi CRLF 原样还原与暂存副本回收）
 */
import { execFile, spawn } from 'node:child_process'
import { promises as fs } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import type { HudMode, LaunchResult, LiveStatus, MuteHudMode, SteamSafetyReport } from '@shared/types'
import { deriveMutedSlots, formatVoiceMaskCommand, type VoiceMask } from '../../shared/voiceMask'
import { DemoPlaybackDataError } from './demoSeal'
import { DemoStaging, demoStaging, STAGED_DEMO_MAX_AGE_MS } from './demoStaging'
import { DemoInjector, demoInjector } from './injector'
import { VConsoleClient, type VConsoleCallbacks } from './vconsole'

export { deriveMutedSlots }

export interface LiveEvents {
  status: (s: LiveStatus) => void
  consoleLine?: (channel: string, text: string) => void
}

export interface LiveConsoleConnection {
  connect(): void
  close(): void
  sendCommand(cmd: string): boolean
}

export interface LiveRuntimeAdapter {
  isCs2Running: () => Promise<boolean>
  locateCs2Install: (preferred?: string) => Promise<string | null>
  startProcess: (exe: string, args: string[]) => Promise<void>
  openExternal: (url: string) => Promise<void>
  createVConsole: (cb: VConsoleCallbacks, host: string, port: number) => LiveConsoleConnection
  injector: DemoInjector
  staging: DemoStaging
  pollIntervalMs: number
  cleanupInitialDelayMs: number
  cleanupPollIntervalMs: number
  cleanupMaxWaitAttempts: number
}

export interface LaunchPlaybackOptions {
  playDemoPath?: string
  hudMode?: HudMode
  muteHudMode?: MuteHudMode
  startTick?: number
  tvVoiceIndices?: VoiceMask
}

const DEFAULT_RUNTIME: LiveRuntimeAdapter = {
  isCs2Running,
  locateCs2Install,
  startProcess: startReplayProcess,
  openExternal: openExternalUrl,
  createVConsole: (cb, host, port) => new VConsoleClient(cb, host, port),
  injector: demoInjector,
  staging: demoStaging,
  pollIntervalMs: 4000,
  cleanupInitialDelayMs: 5000,
  cleanupPollIntervalMs: 3000,
  cleanupMaxWaitAttempts: 30
}

export class LiveService {
  private status: LiveStatus = {
    state: 'idle',
    cs2Running: false,
    vconsoleConnected: false,
    gsiActive: false
  }
  private vc: LiveConsoleConnection | null = null
  private vconsolePort = 29000
  private detectTimer: NodeJS.Timeout | null = null
  private sessionCleanupTimer: NodeJS.Timeout | null = null
  private sessionStagedDemos = new Set<string>()
  private cleanupLock: Promise<void> = Promise.resolve()
  private events: LiveEvents
  private runtime: LiveRuntimeAdapter
  private mockCs2 = false
  private installPath?: string

  constructor(events: LiveEvents, runtimeOverrides?: Partial<LiveRuntimeAdapter>) {
    this.events = events
    this.runtime = { ...DEFAULT_RUNTIME, ...runtimeOverrides }
  }

  /** 设置用户指定的 CS2 安装路径 */
  setInstallPath(p?: string): void {
    this.installPath = p
  }

  /** 开发模式：模拟 CS2 进程存在 */
  setMockCs2(on: boolean): void {
    this.mockCs2 = on
    if (on) {
      this.status.cs2Running = true
      this.status.state = 'live'
      this.emitStatus()
    }
  }

  /** 设置被动 VConsole 端口 */
  setPorts(vconsolePort?: number, _gsiPort?: number): void {
    if (vconsolePort && vconsolePort > 0) this.vconsolePort = vconsolePort
  }

  start(): void {
    if (this.detectTimer) clearInterval(this.detectTimer)
    this.detectTimer = setInterval(() => void this.poll(), this.runtime.pollIntervalMs)
    void this.poll()
    // 启动期唯一清理入口：串行清理异常退出遗留的注入与过期暂存副本
    void this.cleanupStaleInjection()
  }

  /** 串行化所有涉及游戏目录与 gameinfo.gi 的清理操作，杜绝并发读写竞态。 */
  private withCleanupLock<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.cleanupLock.then(fn, fn)
    this.cleanupLock = run.then(
      () => undefined,
      () => undefined
    )
    return run
  }

  /** 启动期残留清理：CS2 未运行时恢复注入残留、删掉孤立 dsh-play.cfg 并回收超期暂存。 */
  async cleanupStaleInjection(): Promise<void> {
    await this.withCleanupLock(async () => {
      try {
        const install = await this.runtime.locateCs2Install(this.installPath)
        if (!install) return
        const running = await this.runtime.isCs2Running()
        if (running) return

        const safety = await this.runtime.injector.inspect(install)
        if (!safety.officialClean) {
          const err = await this.runtime.injector.cleanAll(install)
          if (process.env['DEBUG_LIVE'] === '1') {
            console.log(
              err ? `[live] 清理残留失败：${err}` : '[live] 已清理残留的语音 HUD 注入/备份'
            )
          }
        }
        await fs.unlink(join(install, 'game', 'csgo', 'cfg', 'dsh-play.cfg')).catch(() => {})
        await this.runtime.staging.pruneExpired(install, STAGED_DEMO_MAX_AGE_MS)
      } catch {
        /* 清理失败不阻塞启动 */
      }
    })
  }

  stop(): void {
    if (this.detectTimer) {
      clearInterval(this.detectTimer)
      this.detectTimer = null
    }
    if (this.sessionCleanupTimer) {
      clearTimeout(this.sessionCleanupTimer)
      this.sessionCleanupTimer = null
    }
    this.vc?.close()
    this.vc = null
  }

  // ─── 进程检测与被动 VConsole 实时通道 ────────────────────────────────────

  private async poll(): Promise<void> {
    const running = this.mockCs2 || (await this.runtime.isCs2Running())
    const changed = running !== this.status.cs2Running
    this.status.cs2Running = running

    if (running) {
      if (!this.vc && !this.mockCs2) {
        void this.connect()
      }
    } else if (this.vc) {
      this.vc.close()
      this.vc = null
      this.status.vconsoleConnected = false
    }

    if (changed || (running && this.status.vconsoleConnected && this.status.state !== 'live')) {
      this.status.state = running ? (this.status.vconsoleConnected ? 'live' : 'detected') : 'idle'
      this.emitStatus()
    }
  }

  async connect(): Promise<LiveStatus> {
    if (this.vc && this.status.vconsoleConnected) return this.status
    if (this.vc) {
      this.vc.close()
      this.vc = null
    }
    this.status.state = 'connecting'
    this.emitStatus()

    this.vc = this.runtime.createVConsole(
      {
        onConnected: () => {
          this.status.vconsoleConnected = true
          this.status.state = 'live'
          this.emitStatus()
          if (process.env['DEBUG_LIVE'] === '1') console.log('[live] VConsole connected')
        },
        onReady: () => {
          if (process.env['DEBUG_LIVE'] === '1') console.log('[live] VConsole ready')
        },
        onDisconnected: () => {
          this.status.vconsoleConnected = false
          this.status.state = this.status.cs2Running ? 'detected' : 'idle'
          this.emitStatus()
          this.vc = null
        },
        onLine: (channel, text) => {
          this.events.consoleLine?.(channel, text)
        }
      },
      '127.0.0.1',
      this.vconsolePort
    )
    this.vc.connect()
    return this.status
  }

  sendCommand(cmd: string): boolean {
    return this.vc?.sendCommand(cmd) ?? false
  }

  jumpTick(tick: number): boolean {
    if (this.vc && this.status.vconsoleConnected) {
      return this.vc.sendCommand(`demo_gototick ${Math.round(tick)}`)
    }
    return false
  }

  pause(): boolean {
    return this.sendCommand('demo_pause')
  }

  resume(): boolean {
    return this.sendCommand('demo_resume')
  }

  setTimescale(x: number): boolean {
    return this.sendCommand(`demo_timescale ${x}`)
  }

  specNext(): boolean {
    return this.sendCommand('spec_next')
  }

  specPrev(): boolean {
    return this.sendCommand('spec_prev')
  }

  specGoto(userid: number): boolean {
    return this.sendCommand(`spec_goto ${userid}`)
  }

  /**
   * 实时下发 CS2 录像回放语音位掩码（看录像时在应用外点静音，游戏内立即生效）：
   * - 若被动 VConsole 已连接，立即发送 tv_listen_voice_indices / _h；
   * - 未连接时返回 { sent: false, cmd } 交由调用方自动复制到剪贴板兜底。
   */
  setVoiceMask(low: number, high: number): { sent: boolean; cmd: string } {
    const cmd = formatVoiceMaskCommand({ low, high })
    let sent = false
    if (this.vc && this.status.vconsoleConnected) {
      const s1 = this.vc.sendCommand(`tv_listen_voice_indices ${low}`)
      const s2 = this.vc.sendCommand(`tv_listen_voice_indices_h ${high}`)
      sent = s1 && s2
    }
    return { sent, cmd }
  }

  // ─── 会话退出清理守护 ────────────────────────────────────────────────────

  /**
   * CS2 退出后自动清理会话残留（dsh-play.cfg + 注入恢复 + 本次会话暂存副本）。
   * 绝不触碰 steam_appid.txt、原始录像或第三方 VPK。
   */
  private scheduleSessionCleanup(
    install: string,
    stagedPaths: string[] = [],
    cleanupInjection = false
  ): void {
    if (this.sessionCleanupTimer) clearTimeout(this.sessionCleanupTimer)
    for (const stagedPath of stagedPaths) {
      if (stagedPath) this.sessionStagedDemos.add(resolve(stagedPath))
    }
    let seenRunning = false
    let attempts = 0
    const maxWaitAttempts = this.runtime.cleanupMaxWaitAttempts

    const finish = () => {
      this.sessionCleanupTimer = null
      void this.withCleanupLock(async () => {
        if (cleanupInjection) {
          await this.runtime.injector.cleanAll(install).catch(() => {})
        } else {
          await fs.unlink(join(install, 'game', 'csgo', 'cfg', 'dsh-play.cfg')).catch(() => {})
          await fs.unlink(join(install, 'game', 'csgo', 'dsh_hud.log')).catch(() => {})
        }
        const paths = [...this.sessionStagedDemos]
        this.sessionStagedDemos.clear()
        if (paths.length > 0) {
          await this.runtime.staging.cleanupSession(paths, install).catch(() => {})
        }
      })
    }

    const check = () => {
      attempts++
      void this.runtime.isCs2Running().then((running) => {
        if (running) {
          seenRunning = true
          this.sessionCleanupTimer = setTimeout(check, this.runtime.cleanupPollIntervalMs)
        } else if (seenRunning || attempts >= maxWaitAttempts) {
          finish()
        } else {
          this.sessionCleanupTimer = setTimeout(check, this.runtime.cleanupPollIntervalMs)
        }
      })
    }

    this.sessionCleanupTimer = setTimeout(check, this.runtime.cleanupInitialDelayMs)
  }

  // ─── 唯一原生回放启动入口 ────────────────────────────────────────────────

  async launch(
    opts?: LaunchPlaybackOptions,
    userArgs?: string,
    installPath?: string
  ): Promise<LaunchResult> {
    const demoPath = opts?.playDemoPath
    const hudMode: HudMode = opts?.hudMode ?? 'inject'
    const muteHudMode: MuteHudMode = opts?.muteHudMode === 'hide' ? 'hide' : 'badge'
    const startTick =
      typeof opts?.startTick === 'number' && opts.startTick > 0 ? Math.round(opts.startTick) : undefined
    const extra: string[] = (userArgs ?? '').match(/\S+/g) ?? []

    if (demoPath) {
      const running = await this.runtime.isCs2Running()
      // ① CS2 正在运行：仅当被动 VConsole 已连接时支持直接切换 demo
      if (running) {
        if (this.status.vconsoleConnected) {
          const install = await this.runtime.locateCs2Install(installPath ?? this.installPath)
          if (!install) {
            return {
              ok: false,
              url: '',
              error: '无法准备 demo 文件（未找到 CS2 安装目录）。请检查 CS2 安装路径设置。'
            }
          }
          let staged: { path: string; name: string }
          try {
            staged = await this.runtime.staging.stageForPlayback(demoPath, install, 'csgo-root')
          } catch (err) {
            return demoLaunchFailure('无法准备录像', err)
          }
          this.scheduleSessionCleanup(install, [staged.path], false)
          if (opts?.tvVoiceIndices) {
            this.sendCommand(`tv_listen_voice_indices ${opts.tvVoiceIndices.low}`)
            this.sendCommand(`tv_listen_voice_indices_h ${opts.tvVoiceIndices.high}`)
          }
          const sent = this.sendCommand(`playdemo ${staged.name}`)
          if (sent) {
            if (startTick) {
              setTimeout(() => this.sendCommand(`demo_gototick ${startTick}`), 600)
            }
            return { ok: true, url: '', injected: true, demoFile: staged.name }
          }
          return {
            ok: false,
            url: '',
            error: '向 CS2 控制台发送 playdemo 指令失败，请切回游戏手动输入。'
          }
        }
        return {
          ok: false,
          url: '',
          error: 'CS2 正在运行中（控制台未直连）。请先退出 CS2，再点击播放 Demo 录像。'
        }
      }

      // ② CS2 未运行：唯一官方原生回放入口（+exec dsh-play.cfg + 可选 Voice HUD 注入）
      const install = await this.runtime.locateCs2Install(installPath ?? this.installPath)
      if (!install) {
        return {
          ok: false,
          url: '',
          error: '未找到 CS2 安装，录像未启动。请在设置中确认 CS2 安装路径。'
        }
      }

      const exe = join(install, 'game', 'bin', 'win64', 'cs2.exe')
      let attemptedHud = false
      let writtenCfg: string | undefined
      let stagedPath: string | undefined
      let phase = '无法访问 CS2 程序'
      try {
        await fs.access(exe)

        phase = '无法准备录像'
        const staged = await this.runtime.staging.stageForPlayback(demoPath, install, 'no-space')
        stagedPath = staged.path

        // 启动前只读检查：纯原生模式（hudMode=off）拒绝带着注入残留静默启动，且不修改 gameinfo.gi
        const safety = await this.runtime.injector.inspect(install)
        if (hudMode !== 'inject' && safety.activeInjection) {
          return {
            ok: false,
            url: '',
            error:
              '检测到本项目注入残留（gameinfo.gi SearchPath 或 overrides VPK）。请先在 设置 → Steam 安全自检 执行“一键清理”，再启动。'
          }
        }

        if (hudMode === 'inject') {
          phase = '语音 HUD 准备失败'
          attemptedHud = true
          const err = await this.runtime.injector.prepareVoiceHudSession(install, {
            demoPath,
            tvVoiceIndices: opts?.tvVoiceIndices,
            muteMode: muteHudMode
          })
          if (err) throw new Error(err)
        }

        const cfgFile = join(install, 'game', 'csgo', 'cfg', 'dsh-play.cfg')
        const low = opts?.tvVoiceIndices?.low ?? -1
        const high = opts?.tvVoiceIndices?.high ?? -1
        const cfgLines = [
          'demo_ui_mode 2',
          'cl_demo_predict 0',
          `tv_listen_voice_indices ${low}`,
          `tv_listen_voice_indices_h ${high}`,
          `playdemo "${staged.path}"`
        ]
        if (startTick) {
          cfgLines.push(`demo_gototick ${startTick}`)
          cfgLines.push(`bind "F8" "demo_gototick ${startTick}"`)
        }
        phase = '无法写入播放配置'
        await fs.writeFile(cfgFile, cfgLines.join('\n') + '\n', 'utf-8')
        writtenCfg = cfgFile

        const tickArgs = startTick ? ['+demo_gototick', String(startTick)] : []
        // -insecure 仅作用于本次播放进程，不修改任何游戏文件。
        const hudArgs = hudMode === 'inject' ? ['-insecure', '-consolelog', 'dsh_hud.log'] : []
        const playArgs: string[] = [
          ...hudArgs,
          '+exec',
          'dsh-play.cfg',
          '+cl_demo_predict',
          '0',
          '-novid',
          ...tickArgs,
          ...extra
        ]

        phase = 'CS2 启动失败'
        await this.runtime.startProcess(exe, playArgs)
        this.scheduleSessionCleanup(install, [staged.path], hudMode === 'inject')
        return { ok: true, url: '', direct: true, exe, demoFile: staged.path }
      } catch (err) {
        if (writtenCfg) await fs.unlink(writtenCfg).catch(() => {})
        const failed = demoLaunchFailure(phase, err)
        // 启动失败且 CS2 未运行时立即事务化回滚注入与新暂存，避免残留等待 90 秒
        if (attemptedHud || stagedPath) {
          const cs2Up = await this.runtime.isCs2Running().catch(() => false)
          if (!cs2Up) {
            const cleanErr = await this.withCleanupLock(async () => {
              const errMsg = attemptedHud ? await this.runtime.injector.cleanAll(install) : null
              if (stagedPath) {
                await this.runtime.staging.cleanupSession([stagedPath], install).catch(() => {})
              }
              return errMsg
            })
            if (cleanErr) {
              failed.error += '。自动清理 HUD 残留未完全成功，请先在设置的 Steam 安全自检中检查。'
            }
          } else if (attemptedHud) {
            this.scheduleSessionCleanup(install, stagedPath ? [stagedPath] : [], true)
            failed.error += '。如有 HUD 残留，请先在设置的 Steam 安全自检中检查。'
          }
        }
        return failed
      }
    }

    // ③ 无 Demo 时直接启动 CS2（设置页测试启动）
    const install = await this.runtime.locateCs2Install(installPath ?? this.installPath)
    if (install) {
      const exe = join(install, 'game', 'bin', 'win64', 'cs2.exe')
      try {
        await fs.access(exe)
        const safety = await this.runtime.injector.inspect(install)
        if (safety.activeInjection) {
          return {
            ok: false,
            url: '',
            error:
              '检测到本项目注入残留（gameinfo.gi SearchPath 或 overrides VPK）。请先在 设置 → Steam 安全自检 执行“一键清理”，再启动。'
          }
        }
        const args: string[] = ['-novid', ...extra]
        await this.runtime.startProcess(exe, args)
        this.scheduleSessionCleanup(install, [], false)
        return { ok: true, url: '', direct: true, exe }
      } catch (err) {
        return demoLaunchFailure('CS2 启动失败', err)
      }
    }

    const url = `steam://run/730//-novid%20${encodeURIComponent(extra.join(' '))}`
    if (!url.startsWith('steam://run/730/')) {
      return { ok: false, url: '', error: '非法的 Steam 启动链接' }
    }
    try {
      await this.runtime.openExternal(url)
      return { ok: true, url }
    } catch (err) {
      return { ok: false, url, error: err instanceof Error ? err.message : String(err) }
    }
  }

  /** 定位 CS2 安装目录 */
  async locateInstall(): Promise<string | null> {
    return this.runtime.locateCs2Install(this.installPath)
  }

  /** Steam 安全自检（只读）：gameinfo dsh 行、换行状态、备份、本项目 VPK、官方纯净判定。 */
  async getSteamSafety(): Promise<SteamSafetyReport> {
    const running = await this.runtime.isCs2Running()
    const install = await this.runtime.locateCs2Install(this.installPath)
    if (!install) {
      return {
        installPath: null,
        gameinfoExists: false,
        gameinfoHasDsh: false,
        backupExists: false,
        projectVpks: [],
        overridesHasProjectVpk: false,
        addonPresent: false,
        officialClean: false,
        activeInjection: false,
        cs2Running: running,
        error: '未找到 CS2 安装目录，请在设置中指定有效路径。'
      }
    }
    try {
      const report = await this.runtime.injector.inspect(install)
      return { ...report, cs2Running: running }
    } catch (err) {
      return {
        installPath: install,
        gameinfoExists: false,
        gameinfoHasDsh: false,
        backupExists: false,
        projectVpks: [],
        overridesHasProjectVpk: false,
        addonPresent: false,
        officialClean: false,
        activeInjection: false,
        cs2Running: running,
        error: err instanceof Error ? err.message : String(err)
      }
    }
  }

  /**
   * 一键清理本项目注入残留（SearchPath 行/本项目 VPK/本项目备份）。
   * 不覆盖 gameinfo.gi、不删除第三方 VPK、不碰 steam_appid.txt/_toolsettings/pak01/bin。
   */
  async restoreCleanFiles(): Promise<{ ok: boolean; message: string }> {
    return this.withCleanupLock(async () => {
      const install = await this.runtime.locateCs2Install(this.installPath)
      if (!install) {
        return { ok: false, message: '未找到 CS2 安装目录，请在设置中指定有效路径。' }
      }
      const running = await this.runtime.isCs2Running()
      if (running) {
        return { ok: false, message: 'CS2 正在运行中，请先退出游戏后再执行清理。' }
      }
      const err = await this.runtime.injector.cleanAll(install)
      if (err) return { ok: false, message: err }
      const report = await this.runtime.injector.inspect(install)
      if (report.activeInjection) {
        return {
          ok: false,
          message:
            '已移除本工具的 SearchPath/VPK/备份，但仍检测到其他注入行；未改动第三方内容，请手动检查 gameinfo.gi。'
        }
      }
      const addonNote = report.addonPresent ? ' addon 目录作为额外内容保留，未改动官方文件。' : ''
      return {
        ok: true,
        message:
          (report.officialClean
            ? '已清理本项目注入残留，gameinfo.gi 未覆盖、未改动官方其他内容。'
            : '已清理本项目 SearchPath/VPK/备份；gameinfo.gi 缺失或其他残留未自动处理。') +
          addonNote
      }
    })
  }

  getStatus(): LiveStatus {
    return { ...this.status }
  }

  private emitStatus(): void {
    this.events.status({ ...this.status })
  }
}

// ─── 默认 OS / Steam 运行时工具 ────────────────────────────────────────────

function demoLaunchFailure(phase: string, error: unknown): LaunchResult {
  const detail = error instanceof Error ? error.message : String(error)
  return {
    ok: false,
    url: '',
    error: error instanceof DemoPlaybackDataError ? detail : `${phase}：${detail}`
  }
}

async function startReplayProcess(exe: string, args: string[]): Promise<void> {
  const child = spawn(exe, args, {
    cwd: dirname(exe),
    detached: true,
    stdio: 'ignore',
    windowsHide: false
  })
  await new Promise<void>((done, fail) => {
    child.once('spawn', done)
    child.on('error', fail)
  })
  child.unref()
}

async function openExternalUrl(url: string): Promise<void> {
  const { shell } = await import('electron')
  await shell.openExternal(url)
}

function runCmd(cmd: string, args: string[]): Promise<string> {
  return new Promise((resolveCmd) => {
    execFile(cmd, args, { windowsHide: true, timeout: 8000 }, (_err, stdout) => {
      resolveCmd(stdout || '')
    })
  })
}

export async function isCs2Running(): Promise<boolean> {
  const out = await runCmd('tasklist', ['/FI', 'IMAGENAME eq cs2.exe', '/FO', 'CSV', '/NH'])
  return out.includes('cs2.exe')
}

/**
 * 定位 CS2 安装目录：
 * 优先使用用户指定路径（验证 game/bin/win64/cs2.exe 存在），否则查询 Steam 注册表与 libraryfolders.vdf。
 */
export async function locateCs2Install(preferred?: string): Promise<string | null> {
  if (preferred) {
    const candidates = [preferred, join(preferred, 'game'), join(preferred, '..')]
    for (const c of candidates) {
      try {
        const st = await fs.stat(join(c, 'game', 'bin', 'win64', 'cs2.exe'))
        if (st.isFile()) return join(c)
      } catch {
        /* 下一个候选 */
      }
    }
  }
  try {
    const reg = await runCmd('reg', ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'SteamPath'])
    const m = reg.match(/SteamPath\s+REG_SZ\s+(.+)/i)
    if (!m) return null
    const steamPath = m[1].trim()
    const vdf = join(steamPath, 'steamapps', 'libraryfolders.vdf')
    const vdfText = await fs.readFile(vdf, 'utf-8').catch(() => '')
    const libs: string[] = [join(steamPath, 'steamapps')]
    const re = /"path"\s+"([^"]+)"/g
    let mm: RegExpExecArray | null
    while ((mm = re.exec(vdfText))) {
      libs.push(join(mm[1].trim(), 'steamapps'))
    }
    for (const lib of libs) {
      const candidate = join(lib, 'common', 'Counter-Strike Global Offensive')
      try {
        const st = await fs.stat(join(candidate, 'game', 'bin', 'win64', 'cs2.exe'))
        if (st.isFile()) return candidate
      } catch {
        /* 下一个库 */
      }
    }
    return null
  } catch {
    return null
  }
}
