/**
 * 比赛详情页功能回归测试：
 * 1. 资料库过滤/排序序列与上一场/下一场导航边界（开头/结尾/单条/越界禁用）；
 * 2. 上一场/下一场键盘导航守卫（隐藏页签、弹窗打开、输入框聚焦、重复按键、组合键）；
 * 3. 切换比赛 ID 时的临时状态重置工厂；
 * 4. 选手按明确 T / CT / UNKNOWN 字段分组（保留组内顺序、绝不猜测归边、半场换边判定）；
 * 5. 真实数据驱动的「本场关键瞬间」提取（多杀、经济翻盘、特殊击杀、语音最密回合，无臆造）。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  createDemoTaskTracker,
  createInitialDetailViewState,
  extractKeyMoments,
  filterAndSortDemos,
  groupPlayersBySide,
  matchesRootFilter,
  reconcileRootFilter,
  resolveMatchNavigation,
  resolveMatchNavKeyAction
} from '@/utils/demoDetail'
import { zh } from '@/i18n/zh'
import { en } from '@/i18n/en'

function makeDemo(overrides) {
  return {
    id: 'd1',
    path: 'D:\\Demos\\Wmpvp\\match.dem',
    fileName: 'match.dem',
    sizeBytes: 100_000,
    mtimeMs: 1_700_000_000_000,
    addedAt: 1_700_000_000_000,
    dateMs: 1_700_000_000_000,
    status: 'ready',
    mapName: 'de_mirage',
    hasVoice: false,
    ...overrides
  }
}

test('library sequence + match navigation: 按当前排序/过滤连续浏览，开头/结尾与缺席时严格禁用', () => {
  const demos = [
    makeDemo({
      id: 'd-old',
      fileName: 'mirage_old.dem',
      path: 'D:\\Demos\\FolderA\\mirage_old.dem',
      dateMs: 1000,
      addedAt: 5000,
      hasVoice: true,
      mapName: 'de_mirage'
    }),
    makeDemo({
      id: 'd-mid',
      fileName: 'dust2_mid.dem',
      path: 'D:\\Demos\\FolderA\\dust2_mid.dem',
      dateMs: 2000,
      addedAt: 4000,
      hasVoice: true,
      mapName: 'de_dust2'
    }),
    makeDemo({
      id: 'd-new',
      fileName: 'inferno_new.dem',
      path: 'D:\\Demos\\FolderA\\inferno_new.dem',
      dateMs: 3000,
      addedAt: 3000,
      hasVoice: false,
      mapName: 'de_inferno'
    }),
    makeDemo({
      id: 'd-other-folder',
      fileName: 'nuke_other.dem',
      path: 'D:\\Demos\\FolderA2\\nuke_other.dem',
      dateMs: 4000,
      addedAt: 6000,
      hasVoice: true,
      mapName: 'de_nuke'
    }),
    makeDemo({
      id: 'd-zip',
      fileName: 'ancient_zip.dem',
      path: 'C:\\Users\\AppData\\cache\\zips\\abc\\ancient_zip.dem',
      containerPath: 'D:\\Demos\\FolderA\\bundle.zip',
      dateMs: 2500,
      addedAt: 2000,
      hasVoice: true,
      mapName: 'de_ancient'
    })
  ]

  // 目录边界匹配：FolderA 不能误匹配 FolderA2，且识别 zip containerPath
  assert.equal(matchesRootFilter(demos[0], 'D:\\Demos\\FolderA'), true)
  assert.equal(matchesRootFilter(demos[3], 'D:\\Demos\\FolderA'), false)
  assert.equal(matchesRootFilter(demos[4], 'D:\\Demos\\FolderA'), true)

  // 按日期降序 + FolderA + 有语音过滤 -> [d-zip(2500), d-mid(2000), d-old(1000)]
  const voiceSeq = filterAndSortDemos(demos, {
    query: '',
    rootFilter: 'D:\\Demos\\FolderA',
    sortMode: 'date',
    filter: 'voice',
    favIds: new Set(['d-mid'])
  })
  assert.deepEqual(
    voiceSeq.map((d) => d.id),
    ['d-zip', 'd-mid', 'd-old']
  )

  // 开头：上一场禁用，下一场指向第二场
  const atStart = resolveMatchNavigation(voiceSeq, 'd-zip')
  assert.equal(atStart.index, 0)
  assert.equal(atStart.total, 3)
  assert.equal(atStart.canPrev, false)
  assert.equal(atStart.prev, null)
  assert.equal(atStart.canNext, true)
  assert.equal(atStart.next?.id, 'd-mid')

  // 中间：上一场与下一场均可用
  const atMid = resolveMatchNavigation(voiceSeq, 'd-mid')
  assert.equal(atMid.index, 1)
  assert.equal(atMid.canPrev, true)
  assert.equal(atMid.prev?.id, 'd-zip')
  assert.equal(atMid.canNext, true)
  assert.equal(atMid.next?.id, 'd-old')

  // 结尾：上一场可用，下一场禁用
  const atEnd = resolveMatchNavigation(voiceSeq, 'd-old')
  assert.equal(atEnd.index, 2)
  assert.equal(atEnd.canPrev, true)
  assert.equal(atEnd.prev?.id, 'd-mid')
  assert.equal(atEnd.canNext, false)
  assert.equal(atEnd.next, null)

  // 不在当前过滤序列中的比赛：双向禁用
  const missing = resolveMatchNavigation(voiceSeq, 'd-new')
  assert.equal(missing.index, -1)
  assert.equal(missing.canPrev, false)
  assert.equal(missing.canNext, false)

  // 切换排序为按加入时间 + 收藏过滤：单条时双向禁用
  const starredSeq = filterAndSortDemos(demos, {
    query: '沙二',
    rootFilter: '',
    sortMode: 'added',
    filter: 'starred',
    favIds: new Set(['d-mid'])
  })
  assert.deepEqual(
    starredSeq.map((d) => d.id),
    ['d-mid']
  )
  const single = resolveMatchNavigation(starredSeq, 'd-mid')
  assert.equal(single.canPrev, false)
  assert.equal(single.canNext, false)
})

test('match keyboard navigation: 支持 Alt+方向键与 [/]，并屏蔽输入态、弹窗与隐藏页面', () => {
  const activeMid = { isVisible: true, hasOpenModal: false, canPrev: true, canNext: true }

  assert.equal(resolveMatchNavKeyAction({ key: 'ArrowLeft', altKey: true }, activeMid), 'prev')
  assert.equal(resolveMatchNavKeyAction({ key: 'ArrowRight', altKey: true }, activeMid), 'next')
  assert.equal(resolveMatchNavKeyAction({ key: '[' }, activeMid), 'prev')
  assert.equal(resolveMatchNavKeyAction({ key: ']' }, activeMid), 'next')
  // 中文输入法开启时，[ / ] 物理键位为 BracketLeft / BracketRight
  assert.equal(resolveMatchNavKeyAction({ key: '【', code: 'BracketLeft' }, activeMid), 'prev')
  assert.equal(resolveMatchNavKeyAction({ key: '】', code: 'BracketRight' }, activeMid), 'next')

  // 开头/结尾边界严格禁用
  assert.equal(
    resolveMatchNavKeyAction({ key: '[', code: 'BracketLeft' }, { ...activeMid, canPrev: false }),
    null
  )
  assert.equal(
    resolveMatchNavKeyAction({ key: 'ArrowRight', altKey: true }, { ...activeMid, canNext: false }),
    null
  )

  // 隐藏页签 / 打开二维复盘或选手弹窗 / 焦点在输入框 / 组字 / 长按重复 / 额外修饰键
  assert.equal(
    resolveMatchNavKeyAction({ key: ']' }, { ...activeMid, isVisible: false }),
    null
  )
  assert.equal(
    resolveMatchNavKeyAction({ key: ']' }, { ...activeMid, hasOpenModal: true }),
    null
  )
  assert.equal(
    resolveMatchNavKeyAction({ key: '[', targetTagName: 'INPUT' }, activeMid),
    null
  )
  assert.equal(
    resolveMatchNavKeyAction({ key: ']', targetTagName: 'TEXTAREA' }, activeMid),
    null
  )
  assert.equal(
    resolveMatchNavKeyAction({ key: ']', targetTagName: 'SELECT' }, activeMid),
    null
  )
  assert.equal(
    resolveMatchNavKeyAction({ key: ']', targetIsContentEditable: true }, activeMid),
    null
  )
  assert.equal(
    resolveMatchNavKeyAction({ key: ']', isComposing: true }, activeMid),
    null
  )
  assert.equal(
    resolveMatchNavKeyAction({ key: ']', repeat: true }, activeMid),
    null
  )
  assert.equal(
    resolveMatchNavKeyAction({ key: '[', ctrlKey: true }, activeMid),
    null
  )
  assert.equal(
    resolveMatchNavKeyAction({ key: 'ArrowLeft', altKey: true, shiftKey: true }, activeMid),
    null
  )
})

test('createInitialDetailViewState: 每次切场返回全新的干净初始状态', () => {
  const a = createInitialDetailViewState()
  const b = createInitialDetailViewState()
  assert.notEqual(a, b)
  assert.deepEqual(a, {
    selectedRound: 'all',
    showReplay: false,
    player: null,
    bmTagFilter: 'all',
    bottomTab: 'voice',
    parseError: null
  })
})

test('createDemoTaskTracker: A→B→A 访问代数防陈旧回写/toast，按每场加锁隔离进度且防旧 finally 误清', () => {
  const tracker = createDemoTaskTracker()

  // A(gen1) -> B(gen2) -> A(gen3)
  const v1 = tracker.beginVisit('A')
  assert.equal(tracker.isCurrentVisit(v1.visitGen, 'A'), true)

  // A 启动切分任务
  const lockA1 = tracker.tryStartTask('A', 'split', v1.visitGen)
  assert.equal(lockA1.acquired, true)
  const progA1 = { stage: 'voice-split', done: 1, total: 4, message: 'A' }
  tracker.setProgress('A', progA1, lockA1.entry.taskKey)

  // 切到 B：不取消 A 后台任务；B 自身页面干净且可独立启动转写
  const v2 = tracker.beginVisit('B')
  assert.equal(tracker.isCurrentVisit(v1.visitGen, 'A'), false)
  assert.equal(tracker.getSnapshot('B').splitting, false)
  assert.equal(tracker.getSnapshot('B').progress, null)
  const lockB = tracker.tryStartTask('B', 'transcribe', v2.visitGen)
  assert.equal(lockB.acquired, true)
  assert.equal(tracker.getSnapshot('B').transcribing, true)

  // 切回 A(gen3)：旧访问 gen1 依然失效（阻断旧请求回写与旧 toast），且 A 仍保持锁阻止重复长任务
  const v3 = tracker.beginVisit('A')
  assert.notEqual(v3.visitGen, v1.visitGen)
  assert.equal(tracker.isCurrentVisit(v1.visitGen, 'A'), false)
  assert.equal(tracker.isCurrentVisit(v3.visitGen, 'A'), true)
  assert.equal(tracker.getSnapshot('A').splitting, true)
  assert.deepEqual(tracker.getSnapshot('A').progress, progA1)
  assert.equal(tracker.tryStartTask('A', 'split', v3.visitGen).acquired, false)
  assert.equal(tracker.tryStartTask('A', 'transcribe', v3.visitGen).acquired, false)

  // 新进度到达后，旧进度定时器不得误清当前进度
  const progA2 = { stage: 'voice-split', done: 3, total: 4, message: 'A-2' }
  tracker.setProgress('A', progA2)
  tracker.clearProgressIfSame('A', progA1)
  assert.deepEqual(tracker.getSnapshot('A').progress, progA2)

  // 旧 taskKey 完成后释放 A 的锁与进度，且绝不影响 B
  assert.equal(tracker.finishTask('A', 'voice', lockA1.entry.taskKey), true)
  assert.equal(tracker.getSnapshot('A').splitting, false)
  assert.equal(tracker.getSnapshot('A').progress, null)
  assert.equal(tracker.getSnapshot('B').transcribing, true)

  // A 启动新任务后，重复触发旧 taskKey 的 finally 不得抹掉新任务状态
  const lockA2 = tracker.tryStartTask('A', 'transcribe', v3.visitGen)
  assert.equal(lockA2.acquired, true)
  tracker.setProgress('A', { stage: 'asr-local', done: 1, total: 2 }, lockA2.entry.taskKey)
  assert.equal(tracker.finishTask('A', 'voice', lockA1.entry.taskKey), false)
  assert.equal(tracker.getSnapshot('A').transcribing, true)
  assert.equal(tracker.getSnapshot('A').progress?.stage, 'asr-local')

  // parse 锁按场隔离，reject 清理后可重新发起
  const pLock = tracker.tryStartTask('A', 'parse', v3.visitGen)
  assert.equal(pLock.acquired, true)
  assert.equal(tracker.tryStartTask('A', 'parse', v3.visitGen).acquired, false)
  assert.equal(tracker.finishTask('A', 'parse', pLock.entry.taskKey), true)
  assert.equal(tracker.getSnapshot('A').parsing, false)

  // 退出详情页后当前访问立即失效，阻止遗留 toast
  tracker.endVisit(v3.visitGen)
  assert.equal(tracker.isCurrentVisit(v3.visitGen, 'A'), false)
})

test('reconcileRootFilter: 删除当前选中目录时回退全部目录，保持其余筛选排序与详情导航链完整', () => {
  const roots = ['D:\\Demos\\FolderA', 'D:\\Demos\\FolderB']
  // 目录仍在（含斜杠与大小写差异）时保持并归一化
  assert.equal(reconcileRootFilter('d:/demos/foldera/', roots), 'D:\\Demos\\FolderA')
  // 删除其他目录时保持当前目录筛选
  assert.equal(reconcileRootFilter('D:\\Demos\\FolderA', ['D:\\Demos\\FolderA']), 'D:\\Demos\\FolderA')
  // 当前目录被删除时回退「全部目录」('')
  const nextRoot = reconcileRootFilter('D:\\Demos\\FolderA', ['D:\\Demos\\FolderB'])
  assert.equal(nextRoot, '')

  const demos = [
    makeDemo({ id: 'b1', path: 'D:\\Demos\\FolderB\\b1.dem', dateMs: 2000, hasVoice: true }),
    makeDemo({ id: 'b2', path: 'D:\\Demos\\FolderB\\b2.dem', dateMs: 1000, hasVoice: true }),
    makeDemo({ id: 'b3', path: 'D:\\Demos\\FolderB\\b3.dem', dateMs: 3000, hasVoice: false })
  ]
  // 回退全部目录后仍保持原 voice 筛选与 date 排序，详情上下场导航恢复连通
  const seq = filterAndSortDemos(demos, {
    query: '',
    rootFilter: nextRoot,
    sortMode: 'date',
    filter: 'voice',
    favIds: new Set()
  })
  assert.deepEqual(seq.map((d) => d.id), ['b1', 'b2'])
  const nav = resolveMatchNavigation(seq, 'b1')
  assert.equal(nav.canPrev, false)
  assert.equal(nav.canNext, true)
  assert.equal(nav.next?.id, 'b2')
})

test('groupPlayersBySide: 严格按明确 T/CT 分组、组内保序、UNKNOWN 放最后且绝不猜边', () => {
  // 故意构造：T 只有 4 人、CT 有 5 人、还有 1 名 NONE 和 1 名 SPEC（以及缺失 team 的历史异常项）
  // 必须严格按显式字段分组，绝不能把 UNKNOWN 塞进只有 4 人的 T 组！
  const players = [
    { steamId: '1', name: 'CT-Top', team: 'CT', kills: 26, deaths: 12, assists: 4, headshots: 12, score: 82, mvp: 5, hsp: 46, adr: 98.2, rating: 1.42 },
    { steamId: '2', name: 'T-Top', team: 'T', kills: 24, deaths: 15, assists: 3, headshots: 14, score: 75, mvp: 4, hsp: 58, adr: 92.0, rating: 1.31 },
    { steamId: '3', name: 'Ghost-None', team: 'NONE', kills: 19, deaths: 14, assists: 2, headshots: 8, score: 59, mvp: 1, hsp: 42 },
    { steamId: '4', name: 'T-Second', team: 'T', kills: 18, deaths: 16, assists: 5, headshots: 9, score: 59, mvp: 2, hsp: 50, adr: 76.4, rating: 1.05 },
    { steamId: '5', name: 'CT-Second', team: 'CT', kills: 17, deaths: 14, assists: 6, headshots: 7, score: 57, mvp: 2, hsp: 41, adr: 81.8, rating: 1.12 },
    { steamId: '6', name: 'Coach-Spec', team: 'SPEC', kills: 0, deaths: 0, assists: 0, headshots: 0, score: 0, mvp: 0, hsp: 0 },
    { steamId: '7', name: 'T-Third', team: 'T', kills: 14, deaths: 17, assists: 4, headshots: 6, score: 46, mvp: 1, hsp: 43, adr: 68.0, rating: 0.91 },
    { steamId: '8', name: 'T-Fourth', team: 'T', kills: 10, deaths: 18, assists: 2, headshots: 4, score: 32, mvp: 0, hsp: 40, adr: 58.0, rating: 0.77 },
    { steamId: '9', name: 'Corrupt-Side', team: '', kills: 5, deaths: 9, assists: 1, headshots: 1, score: 16, mvp: 0, hsp: 20 }
  ]

  const groups = groupPlayersBySide(players)
  assert.deepEqual(
    groups.map((g) => g.side),
    ['T', 'CT', 'UNKNOWN']
  )

  // 组内严格保持原序
  assert.deepEqual(
    groups[0].players.map((p) => p.name),
    ['T-Top', 'T-Second', 'T-Third', 'T-Fourth']
  )
  assert.deepEqual(
    groups[1].players.map((p) => p.name),
    ['CT-Top', 'CT-Second']
  )
  assert.deepEqual(
    groups[2].players.map((p) => p.name),
    ['Ghost-None', 'Coach-Spec', 'Corrupt-Side']
  )

  // 汇总统计只基于真实字段
  assert.equal(groups[0].totalKills, 24 + 18 + 14 + 10)
  assert.equal(groups[0].totalDeaths, 15 + 16 + 17 + 18)
  assert.equal(groups[0].avgAdr, 73.6)
  assert.equal(groups[0].avgRating, 1.01)

  // UNKNOWN 组选手均无 adr/rating 时必须返回 null（不伪造 0）
  assert.equal(groups[2].avgAdr, null)
  assert.equal(groups[2].avgRating, null)

  // 无 UNKNOWN 选手时仅输出 T / CT
  const cleanGroups = groupPlayersBySide(players.filter((p) => p.team === 'T' || p.team === 'CT'))
  assert.deepEqual(
    cleanGroups.map((g) => g.side),
    ['T', 'CT']
  )

  // 非 10 人 demo（如 6 人 + 未知槽位/阵营）同样保留分组与每人槽位，绝不塞入 T/CT
  const nonTenPlayers = [
    { steamId: '11', name: 'P-T1', team: 'T', slot: 1, kills: 12, deaths: 5, assists: 2, headshots: 6, score: 38, mvp: 2, hsp: 50 },
    { steamId: '12', name: 'P-CT1', team: 'CT', slot: 2, kills: 10, deaths: 6, assists: 1, headshots: 4, score: 31, mvp: 1, hsp: 40 },
    { steamId: '13', name: 'P-Unknown', team: 'NONE', slot: 3, kills: 7, deaths: 8, assists: 0, headshots: 2, score: 21, mvp: 0, hsp: 29 }
  ]
  const nonTenGroups = groupPlayersBySide(nonTenPlayers)
  assert.deepEqual(nonTenGroups.map((g) => g.side), ['T', 'CT', 'UNKNOWN'])
  assert.equal(nonTenGroups[2].players[0].slot, 3)

  // 文案使用不臆造的「按开局阵营分组」，不硬编码 R13 换边
  assert.equal(zh['detail.groupStartingSide'], '按开局阵营分组')
  assert.equal(en['detail.groupStartingSide'], 'Grouped by starting side')
  assert.equal('detail.groupFirstHalfT' in zh, false)
  assert.equal('detail.groupFirstHalfCT' in zh, false)
})

test('extractKeyMoments: 仅基于真实解析数据提炼多杀/经济翻盘/特殊击杀/语音最密回合，绝不臆造', () => {
  const detail = {
    meta: makeDemo({ tickRate: 64 }),
    rounds: [
      {
        // R1 手枪局：即使 eco 赢也不算经济翻盘；含自杀/世界击杀/队友误杀不得计入多杀
        roundNum: 1,
        startTick: 1000,
        endTick: 5000,
        winner: 'T',
        endType: 'elimination',
        economy: {
          t: { equipValue: 3500, startCash: 4000, spentCash: 3500, buyType: 'eco', lossBonusLevel: 0, lossBonusAmount: 1400 },
          ct: { equipValue: 3500, startCash: 4000, spentCash: 3500, buyType: 'full', lossBonusLevel: 0, lossBonusAmount: 1400 }
        },
        kills: [
          { tick: 2000, timeSec: 31, attackerUid: 1, attackerName: 'Alpha', attackerTeam: 'T', victimUid: 6, victimName: 'C1', victimTeam: 'CT', weapon: 'Glock-18', headshot: true, throughSmoke: false, roundNum: 1 },
          { tick: 2100, timeSec: 32, attackerUid: 1, attackerName: 'Alpha', attackerTeam: 'T', victimUid: 1, victimName: 'Alpha', victimTeam: 'T', weapon: 'hegrenade', headshot: false, throughSmoke: false, roundNum: 1 },
          { tick: 2200, timeSec: 34, attackerUid: 1, attackerName: 'Alpha', attackerTeam: 'T', victimUid: 2, victimName: 'T2', victimTeam: 'T', weapon: 'Glock-18', headshot: false, throughSmoke: false, roundNum: 1 },
          { tick: 2300, timeSec: 35, attackerUid: 65535, attackerName: 'Alpha', attackerTeam: 'T', victimUid: 7, victimName: 'C2', victimTeam: 'CT', weapon: 'world', headshot: false, throughSmoke: false, roundNum: 1 }
        ]
      },
      {
        // R4: 真实 4K + 盲狙击杀
        roundNum: 4,
        startTick: 10000,
        endTick: 16000,
        winner: 'CT',
        endType: 'elimination',
        kills: [
          { tick: 10100, timeSec: 157, attackerUid: 6, attackerSteamId: 's6', attackerName: 'Sniper', attackerTeam: 'CT', victimUid: 1, victimName: 'T1', victimTeam: 'T', weapon: 'AWP', headshot: false, throughSmoke: false, noScope: true, roundNum: 4 },
          { tick: 10600, timeSec: 165, attackerUid: 6, attackerSteamId: 's6', attackerName: 'Sniper', attackerTeam: 'CT', victimUid: 2, victimName: 'T2', victimTeam: 'T', weapon: 'AWP', headshot: true, throughSmoke: false, roundNum: 4 },
          { tick: 11200, timeSec: 175, attackerUid: 6, attackerSteamId: 's6', attackerName: 'Sniper', attackerTeam: 'CT', victimUid: 3, victimName: 'T3', victimTeam: 'T', weapon: 'AWP', headshot: false, throughSmoke: false, roundNum: 4 },
          { tick: 11800, timeSec: 184, attackerUid: 6, attackerSteamId: 's6', attackerName: 'Sniper', attackerTeam: 'CT', victimUid: 4, victimName: 'T4', victimTeam: 'T', weapon: 'Desert Eagle', headshot: true, throughSmoke: false, roundNum: 4 }
        ]
      },
      {
        // R7: 真实强起翻盘
        roundNum: 7,
        startTick: 20000,
        endTick: 26000,
        winner: 'T',
        endType: 'bomb_exploded',
        economy: {
          t: { equipValue: 9200, startCash: 10000, spentCash: 9200, buyType: 'force', lossBonusLevel: 2, lossBonusAmount: 2400 },
          ct: { equipValue: 23500, startCash: 28000, spentCash: 23500, buyType: 'full', lossBonusLevel: 0, lossBonusAmount: 1400 }
        },
        kills: []
      },
      {
        // R13 下半场手枪局：不计入经济翻盘
        roundNum: 13,
        startTick: 30000,
        endTick: 35000,
        winner: 'CT',
        endType: 'elimination',
        economy: {
          t: { equipValue: 22000, startCash: 22000, spentCash: 22000, buyType: 'full', lossBonusLevel: 0, lossBonusAmount: 1400 },
          ct: { equipValue: 3200, startCash: 4000, spentCash: 3200, buyType: 'eco', lossBonusLevel: 0, lossBonusAmount: 1400 }
        },
        kills: []
      }
    ],
    voice: [
      { tick: 20500, endTick: 20700, timeSec: 320, endSec: 323, playerName: 'Alpha', team: 'T', text: 'Go A', roundNum: 7, engine: 'local' },
      { tick: 21000, endTick: 21200, timeSec: 328, endSec: 331, playerName: 'Beta', team: 'T', text: 'Smoking CT', roundNum: 7, engine: 'local' },
      { tick: 21500, endTick: 21700, timeSec: 336, endSec: 339, playerName: 'Alpha', team: 'T', text: 'Planted!', roundNum: 7, engine: 'local' },
      { tick: 10500, endTick: 10600, timeSec: 164, endSec: 165, playerName: 'Sniper', team: 'CT', text: 'Nice', roundNum: 4, engine: 'local' }
    ]
  }

  const moments = extractKeyMoments(detail)
  // 应命中：R4 4K、R7 强起翻盘、R4 盲狙、R7 语音最密(3条)；不含 R1 假多杀/手枪翻盘，不含 R13 手枪翻盘
  const mk = moments.find((m) => m.kind === 'multikill')
  assert.ok(mk)
  assert.equal(mk.roundNum, 4)
  assert.equal(mk.playerName, 'Sniper')
  assert.equal(mk.killCount, 4)
  assert.equal(mk.headshots, 2)
  assert.equal(mk.weapon, 'AWP')
  // 首杀 10100 提前 256 ticks 会小于 startTick 10000，应安全钳位到 10000
  assert.equal(mk.jumpTick, 10000)

  const upsets = moments.filter((m) => m.kind === 'econ-upset')
  assert.equal(upsets.length, 1)
  assert.equal(upsets[0].roundNum, 7)
  assert.equal(upsets[0].buyType, 'force')
  assert.equal(upsets[0].winnerSpent, 9200)
  assert.equal(upsets[0].loserSpent, 23500)

  const special = moments.find((m) => m.kind === 'special-kill')
  assert.ok(special)
  assert.deepEqual(special.specialTags, ['noScope'])

  const voicePeak = moments.find((m) => m.kind === 'voice-peak')
  assert.ok(voicePeak)
  assert.equal(voicePeak.roundNum, 7)
  assert.equal(voicePeak.voiceCount, 3)

  // 非 5v5 模式关闭经济翻盘判定
  const non5v5 = extractKeyMoments(detail, { hideFiveVFiveEconomy: true })
  assert.equal(non5v5.some((m) => m.kind === 'econ-upset'), false)

  // 空对局绝不臆造任何瞬间
  const empty = extractKeyMoments({ meta: makeDemo({}), rounds: [], voice: [] })
  assert.deepEqual(empty, [])
})
