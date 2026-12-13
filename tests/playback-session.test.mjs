/**
 * 候选 #1 接口级自动化回归测试（零 CS2 进程、零真实游戏目录改动）：
 *  1. 纯内存 Voice Slot / Voice Mask 编解码互逆性与单人/阵营/全员静音归约；
 *  2. 真实临时目录 DemoStaging（截断封口、源改写失效、显式 reused 保护、安全防误删、超期清理）；
 *  3. 无 CS2 进程的 Steam 完整性全链路闭环（真实 gameinfo.gi CRLF 注入 → 退出还原 100% 字节一致、
 *     第三方 VPK 保留、steam_appid.txt 零触碰、启动失败立即回滚、被动 VConsole 实时静音/跳 tick）。
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import {
  computeVoiceMask,
  deriveMutedSlots,
  formatVoiceMaskCommand,
  hasUsableVoiceSlot,
  isTeamAllMuted,
  muteAllPlayersList,
  togglePlayerMuteList,
  toggleTeamMuteList
} from '../src/shared/voiceMask.ts'
import {
  DemoStaging,
  STAGED_DEMO_MAX_AGE_MS,
  STAGED_DEMO_MIN_AGE_MS
} from '../src/main/services/demoStaging.ts'
import { DemoInjector, INJECT_BACKUP, SESSION_VPK, STATIC_VPK } from '../src/main/services/injector.ts'
import { LiveService } from '../src/main/services/live.ts'
import { playOrJumpDemo, syncLiveVoiceMask } from '../src/renderer/src/utils/playback.ts'

const PACKET = [7, 63, 1, 170]

function buildSyntheticDemo(body, fileInfoOffset) {
  const header = Buffer.alloc(16)
  header.write('PBDEMS2\0', 'latin1')
  header.writeInt32LE(fileInfoOffset, 8)
  header.writeInt32LE(500, 12)
  return Buffer.concat([header, Buffer.from(body)])
}

function sha256(buf) {
  return createHash('sha256').update(buf).digest('hex')
}

async function makeFakeCs2Install(rootDir) {
  const install = path.join(rootDir, 'Steam', 'Counter-Strike Global Offensive')
  const binDir = path.join(install, 'game', 'bin', 'win64')
  const csgoDir = path.join(install, 'game', 'csgo')
  const cfgDir = path.join(csgoDir, 'cfg')
  const overridesDir = path.join(csgoDir, 'overrides')
  await fs.mkdir(binDir, { recursive: true })
  await fs.mkdir(cfgDir, { recursive: true })
  await fs.mkdir(overridesDir, { recursive: true })

  const exe = path.join(binDir, 'cs2.exe')
  await fs.writeFile(exe, 'fake-cs2-binary', 'utf8')

  // 官方 steam_appid.txt 哨兵：任何流程都绝不允许触碰或删除
  const steamAppId = path.join(binDir, 'steam_appid.txt')
  const steamAppIdBytes = Buffer.from('730\r\n', 'utf8')
  await fs.writeFile(steamAppId, steamAppIdBytes)

  // 第三方 VPK 哨兵：清理本项目残留时必须完好保留
  const thirdPartyVpk = path.join(overridesDir, 'third_party_hud.vpk')
  const thirdPartyBytes = Buffer.from('third-party-vpk-content', 'utf8')
  await fs.writeFile(thirdPartyVpk, thirdPartyBytes)

  // 严格模拟官方 CRLF 换行的 gameinfo.gi
  const gameinfo = path.join(csgoDir, 'gameinfo.gi')
  const officialLines = [
    '"GameInfo"',
    '{',
    '\tFileSystem',
    '\t{',
    '\t\tSearchPaths',
    '\t\t{',
    '\t\t\tGame_LowViolence\tcsgo_lv',
    '\t\t\tGame\tcsgo',
    '\t\t\tGame\tcore',
    '\t\t}',
    '\t}',
    '}',
    ''
  ]
  const officialGameinfoBytes = Buffer.from(officialLines.join('\r\n'), 'utf8')
  await fs.writeFile(gameinfo, officialGameinfoBytes)

  return {
    install,
    exe,
    csgoDir,
    cfgDir,
    overridesDir,
    gameinfo,
    officialGameinfoBytes,
    steamAppId,
    steamAppIdBytes,
    thirdPartyVpk,
    thirdPartyBytes
  }
}

async function waitUntil(predicate, timeoutMs = 1500) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await predicate()) return
    await new Promise((r) => setTimeout(r, 15))
  }
  throw new Error('Condition did not become true within timeout')
}

test('voiceMask: 0~63 位掩码编解码互逆、未知槽位跳过与单人/阵营/全员静音归约', () => {
  const players = [
    { steamId: '76561198000000001', name: 'Alpha', slot: 0, team: 'T' },
    { steamId: '76561198000000002', name: 'Bravo', slot: 31, team: 'T' },
    { steamId: '76561198000000003', name: 'Charlie', slot: 32, team: 'CT' },
    { steamId: '76561198000000004', name: 'Delta', slot: 63, team: 'CT' },
    { steamId: '76561198000000005', name: 'UnknownSlot', team: 'T' }
  ]

  assert.equal(hasUsableVoiceSlot(players[0]), true)
  assert.equal(hasUsableVoiceSlot(players[3]), true)
  assert.equal(hasUsableVoiceSlot(players[4]), false)
  assert.equal(hasUsableVoiceSlot({ slot: -1 }), false)
  assert.equal(hasUsableVoiceSlot({ slot: 64 }), false)

  const muted = new Set(['76561198000000001', '76561198000000002', 'Charlie', 'Delta', 'UnknownSlot'])
  const mask = computeVoiceMask(players, muted)
  assert.deepEqual(mask.unknownSlots, ['UnknownSlot'])
  assert.equal(mask.low >>> 0, (0xffffffff & ~(1 << 0) & ~(1 << 31)) >>> 0)
  assert.equal(mask.high >>> 0, (0xffffffff & ~(1 << 0) & ~(1 << 31)) >>> 0)
  assert.equal(
    formatVoiceMaskCommand(mask),
    `tv_listen_voice_indices ${mask.low}; tv_listen_voice_indices_h ${mask.high}`
  )

  // 反向解码只返回 pulsesBySlot 中实际存在的静音槽位
  const pulsesBySlot = { '0': [100], '5': [120], '31': [140], '32': [160], '63': [180] }
  assert.deepEqual(deriveMutedSlots(pulsesBySlot, mask), [0, 31, 32, 63])

  // 未知槽位不允许新增静音，但允许解除历史残留
  const blocked = togglePlayerMuteList([], players[4])
  assert.equal(blocked.ok, false)
  const clearedLegacy = togglePlayerMuteList(['UnknownSlot'], players[4])
  assert.equal(clearedLegacy.ok, true)
  if (clearedLegacy.ok) {
    assert.equal(clearedLegacy.action, 'unmuted')
    assert.deepEqual(clearedLegacy.nextList, [])
  }

  // 全员静音跳过未知槽位；按阵营静音与恢复准确
  const all = muteAllPlayersList(players)
  assert.equal(all.ok, true)
  assert.equal(all.mutedCount, 4)
  assert.equal(all.skippedCount, 1)
  assert.equal(isTeamAllMuted(players, 'T', new Set(all.nextList)), true)

  const unmuteT = toggleTeamMuteList([...all.nextList, 'UnknownSlot'], players, 'T')
  assert.equal(unmuteT.ok, true)
  if (unmuteT.ok) {
    assert.equal(unmuteT.action, 'unmuted')
    assert.equal(unmuteT.nextList.includes('UnknownSlot'), false)
    assert.equal(unmuteT.nextList.includes('76561198000000003'), true)
  }
})

test('DemoStaging: 截断封口、不可修复拒绝、同路径新字节重暂存、显式 reused 保护与超期回收', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'cs2da-staging-'))
  try {
    const install = path.join(tmp, 'cs2')
    const noSpaceDir = path.join(tmp, 'dsh-demo')
    const manifestDir = path.join(tmp, 'userData')
    // 清理同时比较文件系统的 birthtime；模拟时钟必须与临时文件处在同一时间轴上。
    let currentNow = Date.now()
    const staging = new DemoStaging({
      manifestDir,
      noSpaceDirForInstall: () => noSpaceDir,
      now: () => currentNow
    })

    const srcDemo = path.join(tmp, 'match.dem')
    const truncatedBodies = [
      ['fileinfo_offset_beyond_eof', buildSyntheticDemo([...PACKET, 7, 64, 8, 187], 200)],
      ['fileinfo_offset_at_eof', buildSyntheticDemo([...PACKET, 7, 64, 1, 187], 24)],
      ['fileinfo_payload_cut', buildSyntheticDemo([...PACKET, 2, 63, 8, 13], 20)],
      ['fileinfo_wrong_frame_type', buildSyntheticDemo([...PACKET, 7, 64, 1, 187], 20)]
    ]

    let validDemoBytes = null
    for (const [label, bytes] of truncatedBodies) {
      await fs.writeFile(srcDemo, bytes)
      const staged = await staging.stageForPlayback(srcDemo, install, 'no-space')
      assert.equal(staged.sealed, true, label)
      assert.equal(staged.reused, false, label)
      // 原始文件字节纹丝不动
      assert.deepEqual(await fs.readFile(srcDemo), bytes, `${label} must not mutate source`)
      const stagedBytes = await fs.readFile(staged.path)
      assert.equal(stagedBytes[stagedBytes.readInt32LE(8)], 2, `${label} DEM_FileInfo`)
      assert.equal(stagedBytes[stagedBytes.readInt32LE(12)], 79, `${label} spawnGroups`)
      if (!validDemoBytes) validDemoBytes = stagedBytes
      const cleaned = await staging.cleanupSession([staged.path], install)
      assert.equal(cleaned[0].deleted, true, `${label} fresh staged copy should delete on exit`)
    }

    // 不可修复录像应拒绝且不留暂存副本
    const irrecoverable = buildSyntheticDemo([7, 63, 8, 170, 0, 0, 0, 0], 300)
    await fs.writeFile(srcDemo, irrecoverable)
    await assert.rejects(
      staging.stageForPlayback(srcDemo, install, 'no-space'),
      /没有可用的完整播放帧/
    )

    // 完整录像首次复制 -> 再次暂存命中显式 reused=true -> 会话清理保留最近复用的副本
    await fs.writeFile(srcDemo, validDemoBytes)
    const first = await staging.stageForPlayback(srcDemo, install, 'no-space')
    assert.equal(first.sealed, false)
    assert.equal(first.reused, false)
    const second = await staging.stageForPlayback(srcDemo, install, 'no-space')
    assert.equal(second.path, first.path)
    assert.equal(second.reused, true)

    const reuseCleanup = await staging.cleanupSession([second.path], install)
    assert.equal(reuseCleanup[0].deleted, false)
    assert.equal(reuseCleanup[0].reason, 'recent-reused')

    // 同一路径写入新字节 -> 必须生成新暂存副本而不复用旧内容
    const modifiedBytes = Buffer.from(validDemoBytes)
    modifiedBytes[19] ^= 1
    await new Promise((r) => setTimeout(r, 20))
    await fs.writeFile(srcDemo, modifiedBytes)
    const third = await staging.stageForPlayback(srcDemo, install, 'no-space')
    assert.notEqual(third.path, first.path)
    assert.deepEqual(await fs.readFile(third.path), modifiedBytes)

    // 推进时钟超过 7 天，并同步旧文件的 mtime/atime 后，过期清理删除旧暂存但绝不碰原始文件
    const oldDate = new Date(currentNow - STAGED_DEMO_MAX_AGE_MS - 3600_000)
    await fs.utimes(first.path, oldDate, oldDate)
    currentNow += STAGED_DEMO_MAX_AGE_MS + STAGED_DEMO_MIN_AGE_MS
    const pruned = await staging.pruneExpired(install, STAGED_DEMO_MAX_AGE_MS, currentNow)
    assert.ok(pruned.deleted.includes(first.path))
    assert.deepEqual(await fs.readFile(srcDemo), modifiedBytes)
  } finally {
    await fs.rm(tmp, { recursive: true, force: true })
  }
})

test('Headless Steam Integrity Harness: 注入→运行→退出清理后 gameinfo.gi SHA-256/CRLF 100% 还原、零残留且不动 steam_appid.txt', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'cs2da-steam-harness-'))
  try {
    const fake = await makeFakeCs2Install(tmp)
    const srcDemo = path.join(tmp, '5e-match.dem')
    await fs.writeFile(srcDemo, buildSyntheticDemo([...PACKET, 7, 64, 8, 187], 200))

    let cs2Running = false
    const launchedCalls = []
    const vconsoleCommands = []
    let vconsoleCallbacks = null

    const injector = new DemoInjector({
      readStaticVpk: async () => Buffer.from('synthetic-static-vpk'),
      extractVoiceIndex: async () => ({
        voicePacketCount: 12,
        malformedPacketCount: 0,
        pulsesBySlot: { '0': [100, 110], '2': [200] },
        slotByXuid: { '76561198000000001': 0, '76561198000000003': 2 }
      })
    })
    const staging = new DemoStaging({
      manifestDir: path.join(tmp, 'userData'),
      noSpaceDirForInstall: () => path.join(tmp, 'dsh-demo')
    })

    const live = new LiveService(
      { status() {} },
      {
        isCs2Running: async () => cs2Running,
        locateCs2Install: async () => fake.install,
        startProcess: async (exe, args) => {
          launchedCalls.push({ exe, args })
          cs2Running = true
        },
        openExternal: async () => {
          assert.fail('Demo playback must never fall back to steam://run')
        },
        createVConsole: (cb) => {
          vconsoleCallbacks = cb
          return {
            connect() {
              cb.onConnected()
            },
            close() {},
            sendCommand(cmd) {
              vconsoleCommands.push(cmd)
              return true
            }
          }
        },
        injector,
        staging,
        cleanupInitialDelayMs: 25,
        cleanupPollIntervalMs: 25,
        cleanupMaxWaitAttempts: 10
      }
    )

    const mask = computeVoiceMask(
      [
        { steamId: '76561198000000001', name: 'MutedPlayer', slot: 0 },
        { steamId: '76561198000000003', name: 'OpenPlayer', slot: 2 }
      ],
      ['76561198000000001']
    )

    // 1. 启动回放（inject 模式 + badge 静音 HUD）
    const launched = await live.launch(
      {
        playDemoPath: srcDemo,
        hudMode: 'inject',
        muteHudMode: 'badge',
        startTick: 12800,
        tvVoiceIndices: { low: mask.low, high: mask.high }
      },
      '-vconsole',
      fake.install
    )
    assert.equal(launched.ok, true)
    assert.equal(launched.direct, true)
    assert.equal(launchedCalls.length, 1)
    assert.equal(launchedCalls[0].args.includes('-tools'), false)
    assert.equal(launchedCalls[0].args.includes('-noassetbrowser'), false)
    assert.equal(launchedCalls[0].args.includes('+exec'), true)
    assert.equal(launchedCalls[0].args.includes('dsh-play.cfg'), true)

    // 注入期间：gameinfo.gi 必须保持 CRLF（无裸 LF），且会话 VPK 已写入
    const injectedGameinfo = await fs.readFile(fake.gameinfo, 'utf8')
    assert.ok(injectedGameinfo.includes(`Game\tcsgo/overrides/${SESSION_VPK}`))
    assert.ok(injectedGameinfo.includes(`Game\tcsgo/overrides/${STATIC_VPK}`))
    assert.equal(/(?<!\r)\n/.test(injectedGameinfo), false, 'gameinfo.gi must keep CRLF during inject')
    const cfgText = await fs.readFile(path.join(fake.cfgDir, 'dsh-play.cfg'), 'utf8')
    assert.ok(cfgText.includes(`tv_listen_voice_indices ${mask.low}`))
    assert.ok(cfgText.includes('demo_gototick 12800'))

    // 2. 验证被动 VConsole 实时静音与跳 tick 通道依然可用
    await live.connect()
    assert.ok(vconsoleCallbacks)
    const liveMute = live.setVoiceMask(mask.low, mask.high)
    assert.equal(liveMute.sent, true)
    assert.ok(vconsoleCommands.includes(`tv_listen_voice_indices ${mask.low}`))
    assert.ok(vconsoleCommands.includes(`tv_listen_voice_indices_h ${mask.high}`))
    assert.equal(live.jumpTick(25600), true)
    assert.ok(vconsoleCommands.includes('demo_gototick 25600'))

    // 3. 模拟 CS2 退出 → 等待自动会话清理完成
    await new Promise((r) => setTimeout(r, 40))
    cs2Running = false
    await waitUntil(async () => {
      const report = await live.getSteamSafety()
      return report.officialClean && !report.activeInjection
    })

    // 核心断言：gameinfo.gi 与官方原始字节 100% 一致（SHA-256 相等）
    const restoredBytes = await fs.readFile(fake.gameinfo)
    assert.equal(sha256(restoredBytes), sha256(fake.officialGameinfoBytes))
    // 本项目文件全部清理
    for (const removed of [
      path.join(fake.csgoDir, INJECT_BACKUP),
      path.join(fake.overridesDir, STATIC_VPK),
      path.join(fake.overridesDir, SESSION_VPK),
      path.join(fake.cfgDir, 'dsh-play.cfg'),
      launched.demoFile
    ]) {
      await assert.rejects(fs.access(removed), `${removed} should be cleaned up`)
    }
    // 第三方 VPK 与 steam_appid.txt 哨兵 100% 完好
    assert.equal(sha256(await fs.readFile(fake.thirdPartyVpk)), sha256(fake.thirdPartyBytes))
    assert.equal(sha256(await fs.readFile(fake.steamAppId)), sha256(fake.steamAppIdBytes))

    live.stop()
  } finally {
    await fs.rm(tmp, { recursive: true, force: true })
  }
})

test('LiveService 失败边界: 找不到 CS2 拒绝启动、spawn 失败立即回滚 HUD/cfg、无 VConsole 时返回剪贴板静音指令', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'cs2da-fail-'))
  try {
    const fake = await makeFakeCs2Install(tmp)
    const srcDemo = path.join(tmp, 'sample.dem')
    await fs.writeFile(srcDemo, buildSyntheticDemo([...PACKET, 7, 64, 8, 187], 200))

    const injector = new DemoInjector({
      readStaticVpk: async () => Buffer.from('synthetic-static-vpk'),
      extractVoiceIndex: async () => ({
        voicePacketCount: 1,
        malformedPacketCount: 0,
        pulsesBySlot: { '0': [64] },
        slotByXuid: {}
      })
    })
    const staging = new DemoStaging({
      manifestDir: path.join(tmp, 'userData'),
      noSpaceDirForInstall: () => path.join(tmp, 'dsh-demo')
    })

    // 1. 找不到 CS2：明确报错，不打开 steam://
    let openedExternal = false
    const missingLive = new LiveService(
      { status() {} },
      {
        isCs2Running: async () => false,
        locateCs2Install: async () => null,
        openExternal: async () => {
          openedExternal = true
        },
        injector,
        staging
      }
    )
    const missingRes = await missingLive.launch({ playDemoPath: srcDemo, hudMode: 'off' })
    assert.equal(missingRes.ok, false)
    assert.equal(openedExternal, false)
    assert.match(missingRes.error ?? '', /未找到 CS2 安装/)

    // 未连 VConsole 时，setVoiceMask 返回 sent=false 和可直接复制的命令
    const offlineMask = missingLive.setVoiceMask(-2, -1)
    assert.equal(offlineMask.sent, false)
    assert.equal(offlineMask.cmd, 'tv_listen_voice_indices -2; tv_listen_voice_indices_h -1')

    // 2. inject 后 spawn 失败：必须立即同步回滚 gameinfo.gi / VPK / cfg，不留 90 秒残留
    const spawnFailLive = new LiveService(
      { status() {} },
      {
        isCs2Running: async () => false,
        locateCs2Install: async () => fake.install,
        startProcess: async () => {
          throw new Error('mock spawn denied')
        },
        injector,
        staging
      }
    )
    const failRes = await spawnFailLive.launch({ playDemoPath: srcDemo, hudMode: 'inject' }, '', fake.install)
    assert.equal(failRes.ok, false)
    assert.match(failRes.error ?? '', /mock spawn denied/)
    assert.equal(sha256(await fs.readFile(fake.gameinfo)), sha256(fake.officialGameinfoBytes))
    await assert.rejects(fs.access(path.join(fake.cfgDir, 'dsh-play.cfg')))
    await assert.rejects(fs.access(path.join(fake.overridesDir, SESSION_VPK)))
    await assert.rejects(fs.access(path.join(fake.csgoDir, INJECT_BACKUP)))
    assert.equal((await spawnFailLive.getSteamSafety()).officialClean, true)

    // 3. 残留注入状态下尝试 hudMode=off 纯原生启动：拒绝并提示先一键清理，不私自改 gameinfo.gi
    const installErr = await injector.install(fake.install, {
      staticVpk: Buffer.from('s'),
      sessionVpk: Buffer.from('d')
    })
    assert.equal(installErr, null)
    const blockedRes = await spawnFailLive.launch({ playDemoPath: srcDemo, hudMode: 'off' }, '', fake.install)
    assert.equal(blockedRes.ok, false)
    assert.match(blockedRes.error ?? '', /一键清理/)

    // 4. 并发执行启动清理 + 手动一键清理：串行无竞态，最终官方纯净
    const [, restoreRes] = await Promise.all([
      spawnFailLive.cleanupStaleInjection(),
      spawnFailLive.restoreCleanFiles()
    ])
    assert.equal(restoreRes.ok, true)
    assert.equal(sha256(await fs.readFile(fake.gameinfo)), sha256(fake.officialGameinfoBytes))
    assert.equal((await spawnFailLive.getSteamSafety()).officialClean, true)
  } finally {
    await fs.rm(tmp, { recursive: true, force: true })
  }
})

test('renderer playback: 三页统一跳转策略与看录像时外面静音立即生效（含剪贴板兜底）', async () => {
  const prevWindow = globalThis.window
  const prevNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  try {
    const copied = []
    const toasts = []
    const launchArgs = []
    const voiceMasksSent = []
    let state = { cs2Running: false, jumpOk: false, maskSent: true, launchResp: { ok: true, url: '' } }

    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        clipboard: {
          async writeText(text) {
            copied.push(text)
          }
        }
      }
    })
    globalThis.window = {
      api: {
        settings: {
          async get() {
            return { cs2: { hudMode: 'inject' } }
          }
        },
        live: {
          async jumpTick() {
            return state.jumpOk
          },
          async getStatus() {
            return { cs2Running: state.cs2Running }
          },
          async launch(opts) {
            launchArgs.push(opts)
            return state.launchResp
          },
          async setVoiceMask(mask) {
            voiceMasksSent.push(mask)
            return {
              sent: state.maskSent,
              cmd: `tv_listen_voice_indices ${mask.low}; tv_listen_voice_indices_h ${mask.high}`
            }
          }
        }
      }
    }

    const toast = { push: (msg, tone) => toasts.push({ msg, tone }) }
    const t = (k) => k

    // 1. CS2 未运行：点击时间点直接拉起 CS2 并提示未知槽位
    state.launchResp = { ok: true, url: '', unknownMuteSlots: ['GhostPlayer'] }
    await playOrJumpDemo({ demoId: 'demo-1', demoPath: 'D:\\a.dem', tick: 9000, toast, t })
    assert.equal(launchArgs.length, 1)
    assert.deepEqual(launchArgs[0], { demoId: 'demo-1', playDemoPath: 'D:\\a.dem', startTick: 9000 })
    assert.ok(toasts.some((x) => x.msg.includes('GhostPlayer') && x.tone === 'warn'))
    assert.ok(toasts.some((x) => x.msg === 'common.jumpLaunched'))

    // 2. CS2 已运行（未直连控制台）：仅复制指令不重复拉起
    state.cs2Running = true
    state.jumpOk = false
    await playOrJumpDemo({ demoId: 'demo-1', demoPath: 'D:\\a.dem', tick: 12000, toast, t })
    assert.equal(launchArgs.length, 1)
    assert.equal(copied.at(-1), 'demo_gototick 12000')
    assert.equal(toasts.at(-1).msg, 'common.jumpCopiedRunning')

    // 3. 看录像时外面点静音：连上控制台立即发送；未连上自动复制消音指令
    const players = [{ steamId: '76561198000000001', name: 'P1', slot: 0 }]
    state.maskSent = true
    await syncLiveVoiceMask({ players, mutedKeys: ['76561198000000001'], toast })
    assert.equal(voiceMasksSent.length, 1)
    assert.equal(voiceMasksSent[0].low, -2)
    assert.ok(toasts.at(-1).msg.includes('已向 CS2 发送消音指令'))

    state.maskSent = false
    await syncLiveVoiceMask({ players, mutedKeys: ['76561198000000001'], toast })
    assert.equal(copied.at(-1), 'tv_listen_voice_indices -2; tv_listen_voice_indices_h -1')
    assert.ok(toasts.at(-1).msg.includes('已复制闭麦指令'))
  } finally {
    if (prevWindow === undefined) delete globalThis.window
    else globalThis.window = prevWindow
    if (prevNav) Object.defineProperty(globalThis, 'navigator', prevNav)
    else delete globalThis.navigator
  }
})
