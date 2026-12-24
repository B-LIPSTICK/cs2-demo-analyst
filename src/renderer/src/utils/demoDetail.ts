/**
 * 比赛详情页与录像库共享的纯领域工具模块：
 * 1. 与录像库一致的过滤/排序序列与上一场/下一场导航边界解析；
 * 2. 比赛详情页键盘导航判定（屏蔽输入控件、弹窗与隐藏页签）；
 * 3. 更改 demo ID 时的内部临时状态基线工厂；
 * 4. 选手按明确 T / CT / UNKNOWN 阵营分组（保留组内原序、绝不猜测归边）；
 * 5. 基于真实解析数据的「本场关键瞬间」提取（多杀、特殊击杀、经济翻盘、语音最密回合）。
 */
import { inferMap, mapId, MAPS } from '@shared/maps'
import type {
  BookmarkTag,
  DemoDetail,
  DemoMeta,
  KillEvent,
  PlayerInfo,
  TeamSide
} from '@shared/types'

export type LibraryFilterMode = 'all' | 'voice' | 'starred'
export type LibrarySortMode = 'date' | 'added'

export interface LibrarySequenceOptions {
  query: string
  rootFilter: string
  sortMode: LibrarySortMode
  filter: LibraryFilterMode
  favIds: ReadonlySet<string>
}

function normalizePathPrefix(raw: string): string {
  return raw.replace(/\\/g, '/').toLowerCase().replace(/\/+$/, '')
}

export function matchesRootFilter(demo: Pick<DemoMeta, 'path' | 'containerPath'>, rootFilter: string): boolean {
  if (!rootFilter) return true
  const rf = normalizePathPrefix(rootFilter)
  if (!rf) return true
  const check = (value?: string) => {
    if (!value) return false
    const norm = value.replace(/\\/g, '/').toLowerCase()
    return norm === rf || norm.startsWith(`${rf}/`)
  }
  return check(demo.path) || check(demo.containerPath)
}

/**
 * 同步校验当前选中的目录筛选：当 settings:changed 删除当前 root 时自动回退到「全部目录」('')，
 * 其余搜索/范围/排序条件保持不变，避免列表变空和详情页导航链断开。
 */
export function reconcileRootFilter(
  currentRootFilter: string,
  availableRoots: readonly string[]
): string {
  if (!currentRootFilter) return ''
  if (availableRoots.includes(currentRootFilter)) return currentRootFilter
  const normCur = normalizePathPrefix(currentRootFilter)
  if (!normCur) return ''
  const matched = availableRoots.find((r) => normalizePathPrefix(r) === normCur)
  return matched ?? ''
}

/** 按当前目录、范围、排序与搜索条件生成录像库的有序序列（列表与详情页共用唯一真源）。 */
export function filterAndSortDemos(
  demos: readonly DemoMeta[],
  opts: LibrarySequenceOptions
): DemoMeta[] {
  let list: DemoMeta[] = [...demos]

  if (opts.rootFilter) {
    list = list.filter((d) => matchesRootFilter(d, opts.rootFilter))
  }
  if (opts.filter === 'voice') {
    list = list.filter((d) => d.hasVoice === true)
  } else if (opts.filter === 'starred') {
    list = list.filter((d) => opts.favIds.has(d.id))
  }

  list.sort((a, b) => {
    const keyA = opts.sortMode === 'date' ? (a.dateMs ?? a.mtimeMs ?? a.addedAt) : a.addedAt
    const keyB = opts.sortMode === 'date' ? (b.dateMs ?? b.mtimeMs ?? b.addedAt) : b.addedAt
    return keyB - keyA
  })

  const q = opts.query.trim().toLowerCase()
  if (!q) return list

  return list.filter((d) => {
    const raw = d.mapName?.trim() || inferMap(d.fileName)
    const id = mapId(raw)
    return (
      d.fileName.toLowerCase().includes(q) ||
      Boolean(raw?.toLowerCase().includes(q)) ||
      Boolean(id && (id.includes(q) || MAPS[id].some((alias) => alias.toLowerCase().includes(q)))) ||
      Boolean(d.teamT?.toLowerCase().includes(q)) ||
      Boolean(d.teamCT?.toLowerCase().includes(q))
    )
  })
}

export interface MatchNavigation {
  index: number
  total: number
  prev: DemoMeta | null
  next: DemoMeta | null
  canPrev: boolean
  canNext: boolean
}

/** 计算当前比赛在有序序列中的位置与上一场/下一场目标；开头/结尾及不在序列中时严格禁用。 */
export function resolveMatchNavigation(
  orderedDemos: readonly DemoMeta[],
  currentId: string
): MatchNavigation {
  const total = orderedDemos.length
  const index = orderedDemos.findIndex((d) => d.id === currentId)
  if (index < 0) {
    return { index: -1, total, prev: null, next: null, canPrev: false, canNext: false }
  }
  const prev = index > 0 ? orderedDemos[index - 1] : null
  const next = index < total - 1 ? orderedDemos[index + 1] : null
  return {
    index,
    total,
    prev,
    next,
    canPrev: prev !== null,
    canNext: next !== null
  }
}

export interface MatchNavKeyEventLike {
  key: string
  code?: string
  altKey?: boolean
  ctrlKey?: boolean
  metaKey?: boolean
  shiftKey?: boolean
  isComposing?: boolean
  defaultPrevented?: boolean
  repeat?: boolean
  targetTagName?: string
  targetIsContentEditable?: boolean
}

export interface MatchNavKeyContext {
  isVisible: boolean
  hasOpenModal: boolean
  canPrev: boolean
  canNext: boolean
}

export type MatchNavDirection = 'prev' | 'next' | null

/**
 * 解析比赛详情页的上一场/下一场快捷键：
 * - 支持 Alt+ArrowLeft / Alt+ArrowRight，以及非输入态下的 [ / ]（含 BracketLeft / BracketRight 物理键位）；
 * - 页面隐藏（App 常驻页签切走）、弹窗打开（二维复盘/选手详情）、输入法组字或焦点在输入框内时一律忽略；
 * - 到达序列开头/结尾时返回 null，与按钮禁用态完全一致。
 */
export function resolveMatchNavKeyAction(
  event: MatchNavKeyEventLike,
  ctx: MatchNavKeyContext
): MatchNavDirection {
  if (!ctx.isVisible || ctx.hasOpenModal) return null
  if (event.isComposing || event.defaultPrevented || event.repeat) return null

  const tag = (event.targetTagName ?? '').toUpperCase()
  if (event.targetIsContentEditable || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    return null
  }

  const altOnly = Boolean(event.altKey) && !event.ctrlKey && !event.metaKey && !event.shiftKey
  const noMods = !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey

  const wantsPrev =
    (altOnly && event.key === 'ArrowLeft') ||
    (noMods && (event.key === '[' || event.code === 'BracketLeft'))
  if (wantsPrev) return ctx.canPrev ? 'prev' : null

  const wantsNext =
    (altOnly && event.key === 'ArrowRight') ||
    (noMods && (event.key === ']' || event.code === 'BracketRight'))
  if (wantsNext) return ctx.canNext ? 'next' : null

  return null
}

/** 比赛详情页内部临时 UI 状态（切换 demo ID 时必须全部归零，避免跨场串态）。 */
export interface DetailTransientState {
  selectedRound: number | 'all'
  showReplay: boolean
  player: PlayerInfo | null
  bmTagFilter: BookmarkTag | 'all'
  bottomTab: 'voice' | 'chat'
  parseError: string | null
}

export function createInitialDetailViewState(): DetailTransientState {
  return {
    selectedRound: 'all',
    showReplay: false,
    player: null,
    bmTagFilter: 'all',
    bottomTab: 'voice',
    parseError: null
  }
}

// ─── 详情访问代数 + 按 demo 隔离的后台任务锁与进度跟踪 ─────────────────────────

export type DemoTaskKind = 'split' | 'transcribe' | 'parse' | 'export'
export type DemoTaskChannel = 'voice' | 'parse' | 'export'

export interface DemoProgressState {
  stage: string
  done: number
  total: number
  message?: string
}

export interface DemoTaskEntry {
  demoId: string
  kind: DemoTaskKind
  channel: DemoTaskChannel
  taskKey: number
  visitGen: number
}

export interface DemoTaskSnapshot {
  splitting: boolean
  transcribing: boolean
  parsing: boolean
  exporting: boolean
  progress: DemoProgressState | null
  voiceTask: DemoTaskEntry | null
  parseTask: DemoTaskEntry | null
  exportTask: DemoTaskEntry | null
}

export interface DetailVisitToken {
  demoId: string
  visitGen: number
}

export type TaskAcquireResult =
  | { acquired: true; entry: DemoTaskEntry }
  | { acquired: false; existing: DemoTaskEntry }

export interface DemoTaskTracker {
  beginVisit: (demoId: string) => DetailVisitToken
  endVisit: (visitGen: number) => void
  getActiveVisit: () => DetailVisitToken | null
  isCurrentVisit: (visitGen: number, demoId?: string) => boolean
  tryStartTask: (demoId: string, kind: DemoTaskKind, visitGen: number) => TaskAcquireResult
  finishTask: (demoId: string, channel: DemoTaskChannel, taskKey: number) => boolean
  clearTask: (demoId: string, channel: DemoTaskChannel) => void
  setProgress: (demoId: string, progress: DemoProgressState | null, taskKey?: number) => void
  clearProgressIfSame: (demoId: string, expected: DemoProgressState) => void
  getSnapshot: (demoId: string) => DemoTaskSnapshot
  subscribe: (listener: () => void) => () => void
}

const EMPTY_TASK_SNAPSHOT: DemoTaskSnapshot = Object.freeze({
  splitting: false,
  transcribing: false,
  parsing: false,
  exporting: false,
  progress: null,
  voiceTask: null,
  parseTask: null,
  exportTask: null
})

function channelOfTaskKind(kind: DemoTaskKind): DemoTaskChannel {
  if (kind === 'split' || kind === 'transcribe') return 'voice'
  return kind
}

interface DemoTaskRecord {
  voice: DemoTaskEntry | null
  parse: DemoTaskEntry | null
  export: DemoTaskEntry | null
  progress: DemoProgressState | null
  progressTaskKey?: number
}

/**
 * 详情页访问代数与每场后台任务锁管理器：
 * - 每次进入或切换 demo ID 都会推进单调递增的 visitGen，即使 A→B→A 快速切换，
 *   旧访问的异步回写与 toast 也会被严格拦截；
 * - 后台长任务（split/transcribe/parse/export）按 demoId 独立加锁跟踪，切场不取消后台任务，
 *   切回原场可继续展示进度并阻止重复触发；
 * - 旧任务 finally 仅在 taskKey 精确匹配时清理，绝不会抹掉新任务或另一场的 UI 状态。
 */
export function createDemoTaskTracker(): DemoTaskTracker {
  let visitSeq = 0
  let taskSeq = 0
  let activeVisit: DetailVisitToken | null = null
  const records = new Map<string, DemoTaskRecord>()
  const snapshotCache = new Map<string, DemoTaskSnapshot>()
  const listeners = new Set<() => void>()

  const notify = (demoId: string) => {
    snapshotCache.delete(demoId)
    for (const listener of listeners) listener()
  }

  const getOrCreate = (demoId: string): DemoTaskRecord => {
    let rec = records.get(demoId)
    if (!rec) {
      rec = { voice: null, parse: null, export: null, progress: null }
      records.set(demoId, rec)
    }
    return rec
  }

  const pruneIfEmpty = (demoId: string, rec: DemoTaskRecord) => {
    if (!rec.voice && !rec.parse && !rec.export && !rec.progress) {
      records.delete(demoId)
    }
  }

  return {
    beginVisit(demoId: string): DetailVisitToken {
      visitSeq += 1
      activeVisit = { demoId, visitGen: visitSeq }
      return activeVisit
    },

    endVisit(visitGen: number): void {
      if (activeVisit && activeVisit.visitGen === visitGen) {
        activeVisit = null
      }
    },

    getActiveVisit(): DetailVisitToken | null {
      return activeVisit
    },

    isCurrentVisit(visitGen: number, demoId?: string): boolean {
      if (!activeVisit || activeVisit.visitGen !== visitGen) return false
      return demoId === undefined || activeVisit.demoId === demoId
    },

    tryStartTask(demoId: string, kind: DemoTaskKind, visitGen: number): TaskAcquireResult {
      const channel = channelOfTaskKind(kind)
      const rec = getOrCreate(demoId)
      const existing = rec[channel]
      if (existing) {
        return { acquired: false, existing }
      }
      taskSeq += 1
      const entry: DemoTaskEntry = {
        demoId,
        kind,
        channel,
        taskKey: taskSeq,
        visitGen
      }
      rec[channel] = entry
      notify(demoId)
      return { acquired: true, entry }
    },

    finishTask(demoId: string, channel: DemoTaskChannel, taskKey: number): boolean {
      const rec = records.get(demoId)
      if (!rec) return false
      const cur = rec[channel]
      if (!cur || cur.taskKey !== taskKey) return false
      rec[channel] = null
      if (
        channel === 'voice' &&
        (rec.progressTaskKey === undefined || rec.progressTaskKey === taskKey)
      ) {
        rec.progress = null
        rec.progressTaskKey = undefined
      }
      pruneIfEmpty(demoId, rec)
      notify(demoId)
      return true
    },

    clearTask(demoId: string, channel: DemoTaskChannel): void {
      const rec = records.get(demoId)
      if (!rec || !rec[channel]) return
      const clearedKey = rec[channel]!.taskKey
      rec[channel] = null
      if (
        channel === 'voice' &&
        (rec.progressTaskKey === undefined || rec.progressTaskKey === clearedKey)
      ) {
        rec.progress = null
        rec.progressTaskKey = undefined
      }
      pruneIfEmpty(demoId, rec)
      notify(demoId)
    },

    setProgress(demoId: string, progress: DemoProgressState | null, taskKey?: number): void {
      if (progress === null) {
        const rec = records.get(demoId)
        if (!rec || rec.progress === null) return
        if (taskKey !== undefined && rec.voice && rec.voice.taskKey !== taskKey) return
        if (taskKey !== undefined && rec.progressTaskKey !== undefined && rec.progressTaskKey !== taskKey) {
          return
        }
        rec.progress = null
        rec.progressTaskKey = undefined
        pruneIfEmpty(demoId, rec)
        notify(demoId)
        return
      }
      const rec = getOrCreate(demoId)
      if (taskKey !== undefined && rec.voice?.taskKey !== taskKey) return
      rec.progress = progress
      rec.progressTaskKey = taskKey ?? rec.voice?.taskKey
      notify(demoId)
    },

    clearProgressIfSame(demoId: string, expected: DemoProgressState): void {
      const rec = records.get(demoId)
      if (!rec || rec.progress !== expected) return
      rec.progress = null
      rec.progressTaskKey = undefined
      pruneIfEmpty(demoId, rec)
      notify(demoId)
    },

    getSnapshot(demoId: string): DemoTaskSnapshot {
      const rec = records.get(demoId)
      if (!rec) return EMPTY_TASK_SNAPSHOT
      const cached = snapshotCache.get(demoId)
      if (cached) return cached
      const snap: DemoTaskSnapshot = Object.freeze({
        splitting: rec.voice?.kind === 'split',
        transcribing: rec.voice?.kind === 'transcribe',
        parsing: rec.parse !== null,
        exporting: rec.export !== null,
        progress: rec.progress,
        voiceTask: rec.voice,
        parseTask: rec.parse,
        exportTask: rec.export
      })
      snapshotCache.set(demoId, snap)
      return snap
    },

    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    }
  }
}

// ─── 阵营分组（明确 T / CT / UNKNOWN，不猜边） ───────────────────────────────

export type PlayerGroupSide = 'T' | 'CT' | 'UNKNOWN'

export interface PlayerSideGroup {
  side: PlayerGroupSide
  players: PlayerInfo[]
  totalKills: number
  totalDeaths: number
  avgAdr: number | null
  avgRating: number | null
}

/**
 * 核实后的边归属模型（见 src/main/services/parser.ts）：
 * - PlayerInfo.team 由 parser.ts 以开局阵营（R1 采样 firstHalfTeamByName，未命中再回退首次实体采样）写入；
 * - 比赛超过 12 回合时在 R13 换边（roundTeamByName 翻转用于回合击杀着色），选手表始终按开局归队保持同一队伍同组；
 * - 本函数严格按显式字段 p.team === 'T' / 'CT' 分组，组内保持原始顺序，其余（NONE / SPEC / 缺失 / 非法值）
 *   全部单独归入末尾 UNKNOWN 组，绝不猜测或将未知选手塞进 T/CT。
 */
export function groupPlayersBySide(players: readonly PlayerInfo[]): PlayerSideGroup[] {
  const buckets: Record<PlayerGroupSide, PlayerInfo[]> = {
    T: [],
    CT: [],
    UNKNOWN: []
  }

  for (const p of players) {
    if (p.team === 'T') buckets.T.push(p)
    else if (p.team === 'CT') buckets.CT.push(p)
    else buckets.UNKNOWN.push(p)
  }

  const order: PlayerGroupSide[] = ['T', 'CT', 'UNKNOWN']
  const groups: PlayerSideGroup[] = []

  for (const side of order) {
    const list = buckets[side]
    if (list.length === 0) continue

    let totalKills = 0
    let totalDeaths = 0
    let adrSum = 0
    let adrCount = 0
    let ratingSum = 0
    let ratingCount = 0

    for (const p of list) {
      totalKills += Number.isFinite(p.kills) ? p.kills : 0
      totalDeaths += Number.isFinite(p.deaths) ? p.deaths : 0
      if (typeof p.adr === 'number' && Number.isFinite(p.adr)) {
        adrSum += p.adr
        adrCount++
      }
      if (typeof p.rating === 'number' && Number.isFinite(p.rating)) {
        ratingSum += p.rating
        ratingCount++
      }
    }

    groups.push({
      side,
      players: list,
      totalKills,
      totalDeaths,
      avgAdr: adrCount > 0 ? Math.round((adrSum / adrCount) * 10) / 10 : null,
      avgRating: ratingCount > 0 ? Math.round((ratingSum / ratingCount) * 100) / 100 : null
    })
  }

  return groups
}

// ─── 真实数据驱动：本场关键瞬间提取 ─────────────────────────────────────────

export type KeyMomentKind = 'multikill' | 'econ-upset' | 'special-kill' | 'voice-peak'
export type SpecialKillTag = 'noScope' | 'attackerBlind' | 'throughSmoke' | 'penetrated'

export interface KeyMoment {
  key: string
  kind: KeyMomentKind
  roundNum: number
  tick: number
  jumpTick: number
  team: TeamSide
  playerName?: string
  killCount?: number
  headshots?: number
  weapon?: string
  specialTags?: SpecialKillTag[]
  buyType?: 'eco' | 'force'
  winnerSpent?: number
  loserSpent?: number
  voiceCount?: number
}

function computeKillLeadTick(killTick: number, tickRate: number, roundStartTick?: number): number {
  const offset = Math.round((tickRate > 0 ? tickRate : 64) * 4)
  const target = killTick - offset
  if (typeof roundStartTick === 'number' && roundStartTick > 0) {
    return Math.max(roundStartTick, target)
  }
  return Math.max(1, target)
}

function isValidCombatKill(kill: KillEvent): boolean {
  if (kill.attackerUid === 65535) return false
  if (
    kill.attackerUid !== undefined &&
    kill.victimUid !== undefined &&
    kill.attackerUid === kill.victimUid
  ) {
    return false
  }
  const attacker = kill.attackerName?.trim()
  if (!attacker) return false
  if (kill.victimName?.trim() && attacker === kill.victimName.trim() && kill.attackerUid === undefined) {
    return false
  }
  if (
    (kill.attackerTeam === 'T' || kill.attackerTeam === 'CT') &&
    (kill.victimTeam === 'T' || kill.victimTeam === 'CT') &&
    kill.attackerTeam === kill.victimTeam
  ) {
    return false
  }
  return true
}

function pickPrimaryWeapon(kills: readonly KillEvent[]): string | undefined {
  const counts = new Map<string, number>()
  for (const k of kills) {
    const w = k.weapon?.trim()
    if (!w || w === '—') continue
    counts.set(w, (counts.get(w) ?? 0) + 1)
  }
  let best: string | undefined
  let bestCount = 0
  for (const [w, n] of counts) {
    if (n > bestCount) {
      best = w
      bestCount = n
    }
  }
  return best
}

function collectSpecialTags(kill: KillEvent): SpecialKillTag[] {
  const tags: SpecialKillTag[] = []
  if (kill.noScope) tags.push('noScope')
  if (kill.attackerBlind) tags.push('attackerBlind')
  if (kill.throughSmoke) tags.push('throughSmoke')
  if (kill.penetrated) tags.push('penetrated')
  return tags
}

function specialTagPriority(tags: readonly SpecialKillTag[]): number {
  let score = tags.length * 10
  if (tags.includes('noScope')) score += 4
  if (tags.includes('attackerBlind')) score += 3
  if (tags.includes('throughSmoke')) score += 2
  if (tags.includes('penetrated')) score += 1
  return score
}

/**
 * 从真实 DemoDetail 中提炼最小、高价值、可直接定位跳转的关键瞬间：
 * 1. 单回合多杀（3K / 4K / ACE），严格排除环境击杀、自杀与友军误杀；
 * 2. 5v5 非手枪局的经济/强起翻盘（eco/force 击败 full 且双方均有真实消费数据）；
 * 3. 稀有特殊击杀（盲狙 / 致盲反杀 / 穿烟 / 穿墙）；
 * 4. 队内语音最密集的回合（仅当存在 >=3 条真实语音片段时出现）。
 * 无任何臆造或缺失数据猜补；没有任何命中项时返回空数组。
 */
export function extractKeyMoments(
  detail: Pick<DemoDetail, 'meta' | 'rounds' | 'voice'>,
  opts?: {
    hideFiveVFiveEconomy?: boolean
    limit?: number
  }
): KeyMoment[] {
  const rounds = detail.rounds ?? []
  const voice = detail.voice ?? []
  const tickRate = detail.meta.tickRate && detail.meta.tickRate > 0 ? detail.meta.tickRate : 64
  const limit = opts?.limit ?? 8

  const multiKills: KeyMoment[] = []
  const econUpsets: KeyMoment[] = []
  const specialCandidates: { moment: KeyMoment; priority: number }[] = []

  for (const r of rounds) {
    const validKills = [...(r.kills ?? [])]
      .filter(isValidCombatKill)
      .sort((a, b) => a.tick - b.tick)

    // 1. 多杀（3K+）
    const byAttacker = new Map<string, KillEvent[]>()
    for (const k of validKills) {
      const attackerKey = k.attackerSteamId?.trim() || k.attackerName!.trim()
      const list = byAttacker.get(attackerKey) ?? []
      list.push(k)
      byAttacker.set(attackerKey, list)
    }

    for (const [attackerKey, kills] of byAttacker) {
      if (kills.length < 3) continue
      const first = kills[0]
      const headshots = kills.filter((k) => k.headshot).length
      multiKills.push({
        key: `mk-${r.roundNum}-${attackerKey}`,
        kind: 'multikill',
        roundNum: r.roundNum,
        tick: first.tick,
        jumpTick: computeKillLeadTick(first.tick, tickRate, r.startTick),
        team: first.attackerTeam,
        playerName: first.attackerName?.trim(),
        killCount: kills.length,
        headshots,
        weapon: pickPrimaryWeapon(kills)
      })
    }

    // 2. 经济/强起翻盘（排除手枪局 R1/R13 与无真实消费数据的空壳经济对象）
    if (!opts?.hideFiveVFiveEconomy && r.economy && r.roundNum !== 1 && r.roundNum !== 13) {
      if (r.winner === 'T' || r.winner === 'CT') {
        const winnerEcon = r.winner === 'T' ? r.economy.t : r.economy.ct
        const loserEcon = r.winner === 'T' ? r.economy.ct : r.economy.t
        if (
          winnerEcon.spentCash > 0 &&
          loserEcon.spentCash > 0 &&
          (winnerEcon.buyType === 'eco' || winnerEcon.buyType === 'force') &&
          loserEcon.buyType === 'full'
        ) {
          econUpsets.push({
            key: `econ-${r.roundNum}-${r.winner}`,
            kind: 'econ-upset',
            roundNum: r.roundNum,
            tick: r.startTick,
            jumpTick: Math.max(1, r.startTick),
            team: r.winner,
            buyType: winnerEcon.buyType,
            winnerSpent: winnerEcon.spentCash,
            loserSpent: loserEcon.spentCash
          })
        }
      }
    }

    // 3. 特殊击杀（盲狙 / 致盲反杀 / 穿烟 / 穿墙）
    for (let i = 0; i < validKills.length; i++) {
      const k = validKills[i]
      const tags = collectSpecialTags(k)
      if (tags.length === 0) continue
      specialCandidates.push({
        priority: specialTagPriority(tags),
        moment: {
          key: `sk-${r.roundNum}-${k.tick}-${i}`,
          kind: 'special-kill',
          roundNum: r.roundNum,
          tick: k.tick,
          jumpTick: computeKillLeadTick(k.tick, tickRate, r.startTick),
          team: k.attackerTeam,
          playerName: k.attackerName?.trim(),
          weapon: k.weapon?.trim() || undefined,
          specialTags: tags
        }
      })
    }
  }

  // 4. 队内语音最密集回合（至少 3 条真实语音段才展示，避免 1 条语音充数）
  let voicePeak: KeyMoment | null = null
  if (voice.length >= 3 && rounds.length > 0) {
    const countsByRound = new Map<number, { count: number; firstTick: number }>()
    for (const v of voice) {
      let rNum = v.roundNum
      if (rNum === undefined) {
        const matched = rounds.find((r) => v.tick >= r.startTick && v.tick <= r.endTick)
        rNum = matched?.roundNum
      }
      if (rNum === undefined) continue
      const entry = countsByRound.get(rNum)
      if (!entry) {
        countsByRound.set(rNum, { count: 1, firstTick: v.tick })
      } else {
        entry.count++
        if (v.tick < entry.firstTick) entry.firstTick = v.tick
      }
    }
    let bestRound: number | null = null
    let bestCount = 2
    let bestTick = 0
    for (const [rNum, info] of countsByRound) {
      if (info.count > bestCount || (info.count === bestCount && bestRound !== null && rNum < bestRound)) {
        bestRound = rNum
        bestCount = info.count
        bestTick = info.firstTick
      }
    }
    if (bestRound !== null) {
      voicePeak = {
        key: `voice-peak-${bestRound}`,
        kind: 'voice-peak',
        roundNum: bestRound,
        tick: bestTick,
        jumpTick: Math.max(1, bestTick),
        team: 'NONE',
        voiceCount: bestCount
      }
    }
  }

  multiKills.sort((a, b) => (b.killCount ?? 0) - (a.killCount ?? 0) || a.roundNum - b.roundNum)
  econUpsets.sort((a, b) => a.roundNum - b.roundNum)
  specialCandidates.sort(
    (a, b) => b.priority - a.priority || a.moment.roundNum - b.moment.roundNum || a.moment.tick - b.moment.tick
  )

  // 按实用价值分配名额，避免单一类型淹没整条速览
  const result: KeyMoment[] = []
  const pushUnique = (item: KeyMoment) => {
    if (result.length >= limit) return
    if (!result.some((x) => x.key === item.key)) result.push(item)
  }

  for (const m of multiKills.slice(0, 4)) pushUnique(m)
  for (const m of econUpsets.slice(0, 2)) pushUnique(m)
  for (const c of specialCandidates.slice(0, 3)) pushUnique(c.moment)
  if (voicePeak) pushUnique(voicePeak)

  // 若仍有空位，按优先级补足剩余真实高光
  for (const m of multiKills.slice(4)) pushUnique(m)
  for (const m of econUpsets.slice(2)) pushUnique(m)
  for (const c of specialCandidates.slice(3)) pushUnique(c.moment)

  return result
}
