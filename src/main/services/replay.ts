import { stat } from 'node:fs/promises'
import { extname, isAbsolute } from 'node:path'
import type { Worker, WorkerOptions } from 'node:worker_threads'
import type { DemoMeta, RoundInfo } from '@shared/types'
import type { ReplayData } from '@shared/replay'
import type { LibraryService } from './library'
import { readRadarMap } from './radarMap'
import type { ReplayJob, ReplayTrace } from './replayExtract'

type ReplayLibrary = Pick<LibraryService, 'list' | 'waitDetail'>
type Spawn = (options: WorkerOptions) => Worker

const missing = '录像不在资料库中，请重新扫描目录'
const changed = '录像已变更或不可读，请重新扫描目录'

/** 主进程只接受资料库键。压缩包的 mtime 属于容器，不属于提取出的 .dem。 */
async function fingerprint(meta: DemoMeta) {
  const info = await stat(meta.path).catch(() => null)
  if (!info?.isFile() || info.size !== meta.sizeBytes ||
      (!meta.containerPath && info.mtimeMs !== meta.mtimeMs)) throw new Error(changed)
  return [info.size, info.mtimeMs, info.ino].join(':')
}

function replayEdges(rounds: RoundInfo[]) {
  return rounds.flatMap(r => [
    r.startTick, r.endTick,
    ...r.kills.flatMap(k => [k.tick - 1, k.tick]),
    ...[r.bombPlantedTick, r.bombDefusedTick, r.bombExplodedTick].filter((t): t is number => t !== undefined)
  ])
}

/** 完整解码放在独立线程，失败或超时只结束当前任务；不要把含路径的底层异常发到界面。 */
export function runReplayWorker(spawn: Spawn, job: ReplayJob, timeoutMs = 180_000) {
  return new Promise<ReplayTrace>((resolve, reject) => {
    const worker = spawn({ workerData: job })
    const timer = setTimeout(() => {
      reject(new Error('复盘解析超时，请稍后重试'))
      void worker.terminate()
    }, timeoutMs)
    const fail = () => {
      clearTimeout(timer)
      reject(new Error('位置数据解析失败，请确认录像完整'))
    }
    worker.once('message', (result: ReplayTrace | null) => {
      clearTimeout(timer)
      if (result) resolve(result)
      else fail()
      void worker.terminate()
    })
    worker.once('error', fail)
    worker.once('exit', fail)
  })
}

export function createReplayService(
  library: ReplayLibrary,
  locateInstall: () => Promise<string | null>,
  extract: (job: ReplayJob) => Promise<ReplayTrace>,
  readMap = readRadarMap
) {
  // 一次只保留一场的位置索引，避免占用整个资料库体积；绝不缓存转写或游戏原图。
  let cache: { key: string; trace: ReplayTrace } | undefined
  let active: { id: string; result: Promise<ReplayData> } | undefined
  async function lookup(id: string) {
    const meta = (await library.list()).find(item => item.id === id)
    if (!meta || !isAbsolute(meta.path) || extname(meta.path).toLowerCase() !== '.dem') throw new Error(missing)
    return meta
  }
  async function load(id: string): Promise<ReplayData> {
    const { path } = await lookup(id)
    const detail = await library.waitDetail(id)
    if (!detail || detail.meta.id !== id || detail.meta.path !== path) throw new Error(missing)
    const meta = await lookup(id)
    if (meta.path !== path) throw new Error(changed)
    const { rounds, lastTick } = detail
    const { mapName = '', players = [] } = detail.meta
    if (!rounds.length || !players.length) throw new Error('没有可复盘的回合或选手')
    const stamp = await fingerprint(meta)
    const roster = players.map(({ steamId, slot, name }) => ({ steamId, slot, name }))
    const job = { path, roster, edges: replayEdges(rounds), lastTick }
    const key = JSON.stringify([id, stamp, job])
    const [trace, map] = await Promise.all([
      cache?.key === key ? cache.trace : extract(job),
      locateInstall().then(dir => dir ? readMap(dir, mapName) : null).catch(() => null)
    ])
    const current = await lookup(id)
    if (current.path !== path || stamp !== await fingerprint(current)) throw new Error(changed)
    cache = { key, trace }
    return { ...trace, mapName, map, players, rounds }
  }
  return {
    async replay(id: string) {
      if (typeof id !== 'string' || !/^[a-f0-9]{16}$/.test(id)) throw new Error(missing)
      if (active?.id === id) return active.result
      if (active) throw new Error('正在解析另一场录像，请稍后重试')
      active = { id, result: load(id) }
      try { return await active.result } finally { active = undefined }
    }
  }
}
