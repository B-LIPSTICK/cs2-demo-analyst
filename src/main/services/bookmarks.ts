/**
 * 精彩瞬间书签 / 待剪辑清单持久化服务（userData/bookmarks.json，原子写 + 串行锁）。
 */
import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import type { BookmarkTag, DemoBookmark } from '@shared/types'

const BOOKMARKS_FILE = 'bookmarks.json'

export interface BookmarkInput {
  demoId: string
  tick: number
  timeSec: number
  roundNum?: number
  tag: BookmarkTag
  label: string
  note?: string
  playerName?: string
}

async function resolveDefaultDir(): Promise<string> {
  const { app } = await import('electron')
  return app.getPath('userData')
}

export class BookmarkStore {
  private readonly dirOverride?: string
  private chain: Promise<void> = Promise.resolve()

  constructor(dirOverride?: string) {
    this.dirOverride = dirOverride
  }

  private async filePath(): Promise<string> {
    const dir = this.dirOverride ?? (await resolveDefaultDir())
    return join(dir, BOOKMARKS_FILE)
  }

  private withLock<T>(task: () => Promise<T>): Promise<T> {
    const run = this.chain.then(task, task)
    this.chain = run.then(
      () => undefined,
      () => undefined
    )
    return run
  }

  private async readAllUnlocked(): Promise<DemoBookmark[]> {
    const file = await this.filePath()
    try {
      const raw = await fs.readFile(file, 'utf-8')
      const parsed = JSON.parse(raw)
      if (!Array.isArray(parsed)) return []
      return parsed.filter(
        (x): x is DemoBookmark =>
          Boolean(x && typeof x.id === 'string' && typeof x.demoId === 'string' && typeof x.tick === 'number')
      )
    } catch {
      return []
    }
  }

  private async writeAllUnlocked(items: DemoBookmark[]): Promise<void> {
    const file = await this.filePath()
    const dir = this.dirOverride ?? (await resolveDefaultDir())
    await fs.mkdir(dir, { recursive: true })
    const tmp = `${file}.${process.pid}.${randomUUID()}.tmp`
    try {
      await fs.writeFile(tmp, JSON.stringify(items, null, 2), 'utf-8')
      await fs.rename(tmp, file)
    } catch (err) {
      await fs.unlink(tmp).catch(() => {})
      throw err
    }
  }

  async list(demoId?: string): Promise<DemoBookmark[]> {
    return this.withLock(async () => {
      const all = await this.readAllUnlocked()
      const filtered = demoId ? all.filter((b) => b.demoId === demoId) : all
      return filtered.sort((a, b) => a.tick - b.tick || a.createdAt - b.createdAt)
    })
  }

  async add(input: BookmarkInput): Promise<DemoBookmark> {
    return this.withLock(async () => {
      const all = await this.readAllUnlocked()
      const item: DemoBookmark = {
        id: randomUUID(),
        demoId: input.demoId,
        tick: Math.max(0, Math.round(input.tick)),
        timeSec: Math.max(0, Number.isFinite(input.timeSec) ? input.timeSec : 0),
        roundNum: input.roundNum,
        tag: input.tag,
        label: input.label.trim().slice(0, 140) || `Tick ${Math.round(input.tick)}`,
        note: input.note?.trim().slice(0, 400) || undefined,
        playerName: input.playerName?.trim() || undefined,
        createdAt: Date.now()
      }
      all.push(item)
      await this.writeAllUnlocked(all)
      return item
    })
  }

  async update(
    id: string,
    patch: Partial<Pick<DemoBookmark, 'tag' | 'label' | 'note'>>
  ): Promise<DemoBookmark | null> {
    return this.withLock(async () => {
      const all = await this.readAllUnlocked()
      const idx = all.findIndex((b) => b.id === id)
      if (idx < 0) return null
      const cur = all[idx]
      const updated: DemoBookmark = {
        ...cur,
        tag: patch.tag ?? cur.tag,
        label: patch.label !== undefined ? patch.label.trim().slice(0, 140) || cur.label : cur.label,
        note: patch.note !== undefined ? patch.note.trim().slice(0, 400) || undefined : cur.note
      }
      all[idx] = updated
      await this.writeAllUnlocked(all)
      return updated
    })
  }

  async remove(id: string): Promise<boolean> {
    return this.withLock(async () => {
      const all = await this.readAllUnlocked()
      const next = all.filter((b) => b.id !== id)
      if (next.length === all.length) return false
      await this.writeAllUnlocked(next)
      return true
    })
  }

  async removeForDemo(demoId: string): Promise<void> {
    return this.withLock(async () => {
      const all = await this.readAllUnlocked()
      const next = all.filter((b) => b.demoId !== demoId)
      if (next.length !== all.length) {
        await this.writeAllUnlocked(next)
      }
    })
  }
}

export const bookmarkStore = new BookmarkStore()
