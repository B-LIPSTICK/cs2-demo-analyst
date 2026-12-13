/**
 * 录像暂存（Demo Staging）深度模块：
 * 统一拥有暂存目录规则、截断封口发布、dsh-<10位sha1>.dem 命名、清单持久化、
 * 显式 reused 复用标记以及会话结束/过期安全清理。
 *
 * 安全不变式：
 *  - 只清理清单中登记、位于允许 staging 根目录下的直接子文件（dsh-<10位sha1>.dem 普通文件）；
 *  - 绝不修改或删除 sourceDemoPath 指向的原始录像；
 *  - 不跟随符号链接，不递归删除目录。
 */
import { createHash, randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import type { Stats } from 'node:fs'
import {
  basename,
  dirname,
  isAbsolute,
  join,
  parse,
  relative,
  resolve,
  sep
} from 'node:path'
import { copyDemoForPlay, DemoPlaybackDataError, looksTruncated } from './demoSeal'

export const STAGED_DEMOS_MANIFEST = 'staged-demos.json'
/** 启动清理默认保留 7 天 */
export const STAGED_DEMO_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000
/** 无论调用方传多小的阈值，都不删除最近 2 天的暂存文件 */
export const STAGED_DEMO_MIN_AGE_MS = 2 * 24 * 60 * 60 * 1000

export const STAGED_DEMO_NAME_RE = /^dsh-[0-9a-f]{10}\.dem$/i
const LOG_PREFIX = '[demo-staging]'

export type StagingTarget = 'no-space' | 'csgo-root'

export interface StagedDemoEntry {
  path: string
  sourceDemoPath: string
  createdAt: string
  /** 本次登记是否复用了已存在的暂存副本（避免用 birthtimeMs 启发式猜测） */
  reused?: boolean
}

export interface StageDemoResult {
  path: string
  name: string
  sealed: boolean
  reused: boolean
}

export interface StagedDemoCleanupResult {
  path: string
  deleted: boolean
  removedEntry: boolean
  reason?:
    | 'not-in-manifest'
    | 'source-demo'
    | 'invalid-name'
    | 'outside-allowed-root'
    | 'missing'
    | 'not-a-file'
    | 'recent-reused'
    | 'unlink-failed'
  error?: string
}

export interface StagedDemoPruneResult {
  deleted: string[]
  skipped: string[]
  kept: number
}

export interface DemoStagingOptions {
  /** 清单所在目录（默认延迟取 electron userData；测试时直接注入临时目录） */
  manifestDir?: string
  /** 自定义 no-space 暂存目录（默认取 CS2 安装盘根:\dsh-demo；测试时可隔离到临时目录） */
  noSpaceDirForInstall?: (installPath: string) => string
  now?: () => number
}

function pathKey(p: string): string {
  const resolved = resolve(p)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

function samePath(a: string, b: string): boolean {
  return pathKey(a) === pathKey(b)
}

export function isStagedDemoFileName(filePath: string): boolean {
  return STAGED_DEMO_NAME_RE.test(basename(filePath))
}

export function isDirectChildOfRoot(filePath: string, rootDir: string): boolean {
  const target = resolve(filePath)
  const root = resolve(rootDir)
  const rel = relative(root, target)
  if (!rel || rel === '.' || rel === '..' || isAbsolute(rel)) return false
  if (rel.startsWith(`..${sep}`) || rel.includes('/') || rel.includes('\\')) return false
  return samePath(dirname(target), root)
}

function isDirectChildOfAnyRoot(filePath: string, allowedRoots: string[]): boolean {
  return allowedRoots.some((root) => root && isDirectChildOfRoot(filePath, root))
}

function defaultNoSpaceDir(installPath: string): string {
  return join(parse(installPath).root, 'dsh-demo')
}

function normalizeEntry(raw: unknown): StagedDemoEntry | null {
  if (!raw || typeof raw !== 'object') return null
  const obj = raw as Record<string, unknown>
  if (typeof obj.path !== 'string' || !obj.path.trim()) return null
  if (typeof obj.sourceDemoPath !== 'string' || !obj.sourceDemoPath.trim()) return null
  if (typeof obj.createdAt !== 'string' || !Number.isFinite(Date.parse(obj.createdAt))) return null
  return {
    path: resolve(obj.path),
    sourceDemoPath: resolve(obj.sourceDemoPath),
    createdAt: obj.createdAt,
    reused: typeof obj.reused === 'boolean' ? obj.reused : undefined
  }
}

async function resolveDefaultManifestDir(): Promise<string> {
  const { app } = await import('electron')
  return app.getPath('userData')
}

export class DemoStaging {
  private manifestLock: Promise<void> = Promise.resolve()
  private readonly manifestDirOpt?: string
  private readonly noSpaceDirForInstall: (installPath: string) => string
  private readonly now: () => number

  constructor(opts?: DemoStagingOptions) {
    this.manifestDirOpt = opts?.manifestDir
    this.noSpaceDirForInstall = opts?.noSpaceDirForInstall ?? defaultNoSpaceDir
    this.now = opts?.now ?? (() => Date.now())
  }

  /** 返回某个 CS2 安装目录对应的全部合法暂存根目录。 */
  stagingRootsForInstall(installPath: string): string[] {
    const csgoDir = resolve(join(installPath, 'game', 'csgo'))
    const noSpaceDir = resolve(this.noSpaceDirForInstall(installPath))
    return samePath(csgoDir, noSpaceDir) ? [noSpaceDir] : [noSpaceDir, csgoDir]
  }

  /** 为指定播放目标准备暂存副本：必要时修复截断尾部，并自动登记到暂存清单。 */
  async stageForPlayback(
    sourceDemoPath: string,
    installPath: string,
    target: StagingTarget = 'no-space'
  ): Promise<StageDemoResult> {
    const dir =
      target === 'csgo-root'
        ? resolve(join(installPath, 'game', 'csgo'))
        : resolve(this.noSpaceDirForInstall(installPath))
    await fs.mkdir(dir, { recursive: true })

    const fingerprint = async () => {
      const stat = await fs.stat(sourceDemoPath)
      if (!stat.isFile()) throw new DemoPlaybackDataError('找不到可播放的录像文件。')
      return `${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`
    }

    const stamp = await fingerprint()
    const key = createHash('sha1').update(`${resolve(sourceDemoPath)}\0${stamp}`).digest('hex').slice(0, 10)
    const destination = join(dir, `dsh-${key}.dem`)
    if (samePath(sourceDemoPath, destination)) {
      throw new DemoPlaybackDataError('不能把原始录像用作播放暂存文件。')
    }

    const cached = await fs.lstat(destination).catch(() => null)
    if (cached && !cached.isFile()) {
      throw new DemoPlaybackDataError('播放暂存位置不是普通文件。')
    }

    let sealed = false
    let reused = false
    if (cached && !(await looksTruncated(destination).catch(() => true)) && (await fingerprint()) === stamp) {
      reused = true
    } else {
      const temp = `${destination}.${randomUUID()}.tmp`
      try {
        sealed = await copyDemoForPlay(sourceDemoPath, temp)
        if ((await fingerprint()) !== stamp) {
          throw new DemoPlaybackDataError('录像文件仍在写入，请等下载完成后再播放。')
        }
        await fs.rename(temp, destination)
      } finally {
        await fs.unlink(temp).catch(() => {})
      }
    }

    try {
      await this.registerEntry(
        {
          path: destination,
          sourceDemoPath,
          createdAt: new Date(this.now()).toISOString(),
          reused
        },
        this.stagingRootsForInstall(installPath)
      )
    } catch (err) {
      console.warn(`${LOG_PREFIX} 写入暂存清单失败`, err)
    }

    return { path: destination, name: basename(destination), sealed, reused }
  }

  /** 清理本次会话登记的多个暂存文件。 */
  async cleanupSession(
    stagedPaths: Iterable<string>,
    installPath: string
  ): Promise<StagedDemoCleanupResult[]> {
    const roots = this.stagingRootsForInstall(installPath)
    const results: StagedDemoCleanupResult[] = []
    for (const stagedPath of stagedPaths) {
      if (!stagedPath) continue
      results.push(await this.cleanupOne(stagedPath, roots))
    }
    return results
  }

  /** 清理单个清单内的暂存文件。 */
  async cleanupOne(filePath: string, allowedRoots: string[]): Promise<StagedDemoCleanupResult> {
    const stagedPath = resolve(filePath)
    try {
      return await this.withManifestLock(async () => {
        const entries = await this.readEntriesUnlocked()
        const key = pathKey(stagedPath)
        const index = entries.findIndex((item) => pathKey(item.path) === key)
        if (index < 0) {
          return { path: stagedPath, deleted: false, removedEntry: false, reason: 'not-in-manifest' }
        }
        const entry = entries[index]
        const result = await this.removeEntryFileUnlocked(entry, allowedRoots)
        if (result.removedEntry) {
          entries.splice(index, 1)
          await this.writeEntriesUnlocked(entries).catch((err) => {
            console.warn(`${LOG_PREFIX} 写回清单失败`, err)
          })
        }
        return result
      })
    } catch (err) {
      console.warn(`${LOG_PREFIX} 清理暂存 demo 失败：${stagedPath}`, err)
      return {
        path: stagedPath,
        deleted: false,
        removedEntry: false,
        reason: 'unlink-failed',
        error: err instanceof Error ? err.message : String(err)
      }
    }
  }

  /** 启动清理：删除清单中超过 olderThanMs 的过期暂存文件（保底不删最近 2 天）。 */
  async pruneExpired(
    installPath: string,
    olderThanMs: number = STAGED_DEMO_MAX_AGE_MS,
    nowMs: number = this.now()
  ): Promise<StagedDemoPruneResult> {
    const allowedRoots = this.stagingRootsForInstall(installPath)
    const requested = Number.isFinite(olderThanMs) ? olderThanMs : STAGED_DEMO_MAX_AGE_MS
    const effectiveAge = Math.max(requested, STAGED_DEMO_MIN_AGE_MS)

    try {
      return await this.withManifestLock(async () => {
        const entries = await this.readEntriesUnlocked()
        const kept: StagedDemoEntry[] = []
        const deleted: string[] = []
        const skipped: string[] = []
        let changed = false

        for (const entry of entries) {
          const stagedPath = resolve(entry.path)
          const createdMs = Date.parse(entry.createdAt)

          if (samePath(stagedPath, entry.sourceDemoPath)) {
            skipped.push(stagedPath)
            changed = true
            continue
          }
          if (!isStagedDemoFileName(stagedPath)) {
            skipped.push(stagedPath)
            changed = true
            continue
          }
          if (!isDirectChildOfAnyRoot(stagedPath, allowedRoots)) {
            skipped.push(stagedPath)
            kept.push(entry)
            continue
          }

          let stat: Stats
          try {
            stat = await fs.lstat(stagedPath)
          } catch (err) {
            const code = (err as NodeJS.ErrnoException).code
            if (code === 'ENOENT') {
              skipped.push(stagedPath)
              changed = true
              continue
            }
            skipped.push(stagedPath)
            kept.push(entry)
            continue
          }

          if (!stat.isFile()) {
            skipped.push(stagedPath)
            changed = true
            continue
          }

          const newestMs = Math.max(createdMs, stat.mtimeMs, stat.birthtimeMs)
          if (!Number.isFinite(newestMs) || nowMs - newestMs < effectiveAge) {
            kept.push(entry)
            continue
          }

          try {
            await fs.unlink(stagedPath)
            deleted.push(stagedPath)
            changed = true
          } catch (err) {
            const code = (err as NodeJS.ErrnoException).code
            if (code === 'ENOENT') {
              skipped.push(stagedPath)
              changed = true
              continue
            }
            skipped.push(stagedPath)
            kept.push(entry)
          }
        }

        if (changed) {
          await this.writeEntriesUnlocked(kept).catch((err) => {
            console.warn(`${LOG_PREFIX} 写回清单失败`, err)
          })
        }
        return { deleted, skipped, kept: kept.length }
      })
    } catch (err) {
      console.warn(`${LOG_PREFIX} 清理过期暂存 demo 失败`, err)
      return { deleted: [], skipped: [], kept: 0 }
    }
  }

  /** 读取当前清单（测试/诊断用）。 */
  async listEntries(): Promise<StagedDemoEntry[]> {
    try {
      return await this.withManifestLock(() => this.readEntriesUnlocked())
    } catch {
      return []
    }
  }

  private async manifestPath(): Promise<string> {
    const dir = this.manifestDirOpt ?? (await resolveDefaultManifestDir())
    return join(dir, STAGED_DEMOS_MANIFEST)
  }

  private withManifestLock<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.manifestLock.then(fn, fn)
    this.manifestLock = run.then(
      () => undefined,
      () => undefined
    )
    return run
  }

  private async readEntriesUnlocked(): Promise<StagedDemoEntry[]> {
    const file = await this.manifestPath()
    let raw: string
    try {
      raw = await fs.readFile(file, 'utf-8')
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw err
    }
    if (raw.charCodeAt(0) === 0xfeff) raw = raw.slice(1)
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      const bak = `${file}.corrupt-${this.now()}.bak`
      await fs.rename(file, bak).catch(() => {})
      return []
    }
    const list = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray((parsed as { entries?: unknown }).entries)
        ? (parsed as { entries: unknown[] }).entries
        : null
    if (!list) return []

    const dedup = new Map<string, StagedDemoEntry>()
    for (const item of list) {
      const entry = normalizeEntry(item)
      if (entry) dedup.set(pathKey(entry.path), entry)
    }
    return [...dedup.values()]
  }

  private async writeEntriesUnlocked(entries: StagedDemoEntry[]): Promise<void> {
    const file = await this.manifestPath()
    await fs.mkdir(dirname(file), { recursive: true })
    const tmp = `${file}.${randomUUID()}.tmp`
    const data = JSON.stringify({ version: 1, entries }, null, 2)
    await fs.writeFile(tmp, data, 'utf-8')
    try {
      await fs.rename(tmp, file)
    } catch {
      await fs.unlink(file).catch(() => {})
      await fs.rename(tmp, file)
    }
  }

  private async registerEntry(entry: StagedDemoEntry, allowedRoots: string[]): Promise<boolean> {
    const stagedPath = resolve(entry.path)
    const sourceDemoPath = resolve(entry.sourceDemoPath)
    if (samePath(stagedPath, sourceDemoPath)) return false
    if (!isStagedDemoFileName(stagedPath)) return false
    if (!isDirectChildOfAnyRoot(stagedPath, allowedRoots)) return false

    return this.withManifestLock(async () => {
      const entries = await this.readEntriesUnlocked()
      const key = pathKey(stagedPath)
      const nextEntry: StagedDemoEntry = {
        path: stagedPath,
        sourceDemoPath,
        createdAt: entry.createdAt,
        reused: entry.reused
      }
      const idx = entries.findIndex((item) => pathKey(item.path) === key)
      if (idx >= 0) {
        // 若本次是复用，保留更早的 createdAt 便于 7 天清理正常老化
        entries[idx] = {
          ...nextEntry,
          createdAt: entry.reused ? entries[idx].createdAt : entry.createdAt
        }
      } else {
        entries.push(nextEntry)
      }
      await this.writeEntriesUnlocked(entries)
      return true
    })
  }

  private async removeEntryFileUnlocked(
    entry: StagedDemoEntry,
    allowedRoots: string[]
  ): Promise<StagedDemoCleanupResult> {
    const stagedPath = resolve(entry.path)
    if (samePath(stagedPath, entry.sourceDemoPath)) {
      return { path: stagedPath, deleted: false, removedEntry: true, reason: 'source-demo' }
    }
    if (!isStagedDemoFileName(stagedPath)) {
      return { path: stagedPath, deleted: false, removedEntry: true, reason: 'invalid-name' }
    }
    if (!isDirectChildOfAnyRoot(stagedPath, allowedRoots)) {
      return { path: stagedPath, deleted: false, removedEntry: false, reason: 'outside-allowed-root' }
    }

    let stat: Stats
    try {
      stat = await fs.lstat(stagedPath)
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code
      if (code === 'ENOENT') {
        return { path: stagedPath, deleted: false, removedEntry: true, reason: 'missing' }
      }
      return {
        path: stagedPath,
        deleted: false,
        removedEntry: false,
        reason: 'unlink-failed',
        error: err instanceof Error ? err.message : String(err)
      }
    }

    if (!stat.isFile()) {
      return { path: stagedPath, deleted: false, removedEntry: true, reason: 'not-a-file' }
    }

    // 显式标记为复用且仍在 2 天保护期内的暂存副本不立刻删除，交由启动 7 天清理。
    if (entry.reused === true) {
      const ageAnchor = Math.max(Date.parse(entry.createdAt) || 0, stat.mtimeMs)
      if (this.now() - ageAnchor < STAGED_DEMO_MIN_AGE_MS) {
        return { path: stagedPath, deleted: false, removedEntry: false, reason: 'recent-reused' }
      }
    }

    try {
      await fs.unlink(stagedPath)
      return { path: stagedPath, deleted: true, removedEntry: true }
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code
      if (code === 'ENOENT') {
        return { path: stagedPath, deleted: false, removedEntry: true, reason: 'missing' }
      }
      return {
        path: stagedPath,
        deleted: false,
        removedEntry: false,
        reason: 'unlink-failed',
        error: err instanceof Error ? err.message : String(err)
      }
    }
  }
}

export const demoStaging = new DemoStaging()
