/**
 * 商业级打磨功能自动化测试：
 *  1. SRT / WebVTT / TXT 字幕与书签跳转清单导出；
 *  2. 独立离线 HTML 复盘报告生成（含 XSS 注入防护、多杀高光、书签与 AI 总结、双语）；
 *  3. 书签 / 待剪辑清单磁盘持久化 CRUD；
 *  4. 本地密钥加密模块（DPAPI 加密往返、旧明文平滑兼容、无加密环境退化）；
 *  5. 脱敏故障诊断包（确保绝不泄露任何 API Key 明文）；
 *  6. 中英文 i18n 键 100% 对等校验（零漏翻、零空值）。
 */
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import {
  buildBookmarkPlaylist,
  buildSrtSubtitles,
  buildTxtTranscript,
  buildVttSubtitles,
  formatSrtTime,
  formatVttTime
} from '../src/shared/exportFormats.ts'
import { buildMatchReportHtml } from '../src/shared/matchReport.ts'
import { BookmarkStore } from '../src/main/services/bookmarks.ts'
import { buildDiagnosticBundle } from '../src/main/services/diagnostics.ts'
import {
  decryptSecret,
  encryptSecret,
  isEncryptedSecret,
  SECRET_PREFIX
} from '../src/main/services/secretStore.ts'
import { DEFAULT_SETTINGS } from '../src/shared/types.ts'
import { zh } from '../src/renderer/src/i18n/zh.ts'
import { en } from '../src/renderer/src/i18n/en.ts'

test('exportFormats: SRT / WebVTT / TXT 字幕时间码与书签跳转清单正确生成', () => {
  assert.equal(formatSrtTime(0), '00:00:00,000')
  assert.equal(formatSrtTime(3661.25), '01:01:01,250')
  assert.equal(formatVttTime(65.5), '00:01:05.500')

  const segs = [
    {
      tick: 6400,
      endTick: 6592,
      timeSec: 100,
      endSec: 103,
      playerName: 'Niko',
      team: 'CT',
      text: 'Two pushing B apps!',
      engine: 'local',
      roundNum: 4
    },
    {
      tick: 3200,
      endTick: 3200,
      timeSec: 50,
      endSec: 50,
      playerName: 'donk',
      team: 'T',
      text: 'Flash mid now',
      engine: 'local',
      roundNum: 2
    }
  ]

  const srt = buildSrtSubtitles(segs, { includeRound: true })
  assert.match(srt, /^1\r\n00:00:50,000 --> 00:00:51,200\r\n\[R2\] \[donk\] Flash mid now/)
  assert.match(srt, /2\r\n00:01:40,000 --> 00:01:43,000\r\n\[R4\] \[Niko\] Two pushing B apps!/)

  const vtt = buildVttSubtitles(segs, { includeRound: true })
  assert.ok(vtt.startsWith('WEBVTT\r\n\r\n'))
  assert.match(vtt, /00:01:40\.000 --> 00:01:43\.000\r\n<v Niko>\[R4\] Two pushing B apps!/)

  const txt = buildTxtTranscript(segs, [
    { tick: 4000, timeSec: 62.5, channel: 'ALL', playerName: 'ropz', text: 'gh', roundNum: 2 }
  ])
  assert.match(txt, /\[00:50 \| R2 Tick 3200\] donk: Flash mid now/)
  assert.match(txt, /ropz: gh/)

  const playlist = buildBookmarkPlaylist(
    [
      {
        id: 'b1',
        demoId: 'd1',
        tick: 10000,
        timeSec: 156.25,
        roundNum: 8,
        tag: 'clutch',
        label: '1v3 Mirage A site',
        note: 'Great trigger discipline',
        createdAt: 1
      }
    ],
    { mapName: 'Mirage', leadInTicks: 256 }
  )
  assert.match(playlist, /# Mirage — Clip Queue \(1\)/)
  assert.match(playlist, /demo_gototick 9744/)
  assert.match(playlist, /Great trigger discipline/)
})

test('matchReport: 离线 HTML 复盘报告包含高光/书签/AI 总结且严格防 XSS 注入', () => {
  const detail = {
    parserVersion: 9,
    meta: {
      id: 'demo-1',
      path: 'D:\\demos\\mirage.dem',
      fileName: 'mirage.dem',
      sizeBytes: 123456,
      mtimeMs: Date.now(),
      addedAt: Date.now(),
      dateMs: Date.UTC(2026, 11, 10, 12, 0, 0),
      status: 'ready',
      mapName: 'de_mirage',
      tickRate: 64,
      durationSec: 2100,
      scoreT: 13,
      scoreCT: 9,
      roundCount: 2,
      players: [
        {
          steamId: '1',
          name: '<script>alert(1)</script>Hero',
          team: 'T',
          kills: 24,
          deaths: 12,
          assists: 4,
          headshots: 14,
          score: 50,
          mvp: 5,
          hsp: 58,
          adr: 108.4,
          kast: 82,
          rating: 1.48,
          firstKills: 6
        }
      ]
    },
    rounds: [
      {
        roundNum: 1,
        startTick: 1000,
        endTick: 5000,
        winner: 'T',
        endType: 'bomb_exploded',
        kills: [
          { tick: 2000, timeSec: 31, attackerName: '<script>alert(1)</script>Hero', attackerTeam: 'T', victimName: 'A', victimTeam: 'CT', weapon: 'ak47', headshot: true, throughSmoke: false, roundNum: 1 },
          { tick: 2100, timeSec: 32, attackerName: '<script>alert(1)</script>Hero', attackerTeam: 'T', victimName: 'B', victimTeam: 'CT', weapon: 'ak47', headshot: true, throughSmoke: false, roundNum: 1 },
          { tick: 2200, timeSec: 34, attackerName: '<script>alert(1)</script>Hero', attackerTeam: 'T', victimName: 'C', victimTeam: 'CT', weapon: 'ak47', headshot: false, throughSmoke: false, roundNum: 1 }
        ]
      }
    ],
    voice: [
      { tick: 1900, endTick: 2050, timeSec: 29.6, endSec: 32, playerName: 'IGL', team: 'T', text: 'Execute A', engine: 'local', roundNum: 1 }
    ],
    chat: []
  }

  const html = buildMatchReportHtml({
    detail,
    bookmarks: [
      {
        id: 'bm1',
        demoId: 'demo-1',
        tick: 2000,
        timeSec: 31,
        roundNum: 1,
        tag: 'highlight',
        label: '3K Entry',
        createdAt: 1
      }
    ],
    aiSummary: 'Team spacing improved on A executes.\n<img src=x onerror=alert(2)>',
    lang: 'en'
  })

  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;Hero'))
  assert.ok(!html.includes('<script>alert(1)</script>'))
  assert.ok(!html.includes('<img src=x onerror=alert(2)>'))
  assert.ok(html.includes('3K Entry'))
  assert.ok(html.includes('3K (2 HS)'))
  assert.ok(html.includes('Team spacing improved on A executes.'))
  assert.ok(html.includes('Execute A'))
  assert.ok(html.includes('demo_gototick'))
})

test('BookmarkStore: 增删改查、按 Demo 隔离与持久化落盘', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'cs2da-bm-'))
  try {
    const store = new BookmarkStore(tmp)
    const b2 = await store.add({
      demoId: 'd1',
      tick: 9000,
      timeSec: 140,
      roundNum: 9,
      tag: 'clutch',
      label: '1v2 post-plant'
    })
    const b1 = await store.add({
      demoId: 'd1',
      tick: 3000,
      timeSec: 46,
      roundNum: 3,
      tag: 'voice',
      label: 'Funny callout'
    })
    await store.add({
      demoId: 'd2',
      tick: 5000,
      timeSec: 78,
      roundNum: 5,
      tag: 'mistake',
      label: 'Dry peek mid'
    })

    const d1List = await store.list('d1')
    assert.equal(d1List.length, 2)
    assert.equal(d1List[0].id, b1.id)
    assert.equal(d1List[1].id, b2.id)

    const updated = await store.update(b1.id, { tag: 'highlight', note: 'Keep for intro' })
    assert.equal(updated?.tag, 'highlight')
    assert.equal(updated?.note, 'Keep for intro')

    // 重新实例化验证真实磁盘持久化
    const reloaded = new BookmarkStore(tmp)
    const afterReload = await reloaded.list('d1')
    assert.equal(afterReload[0].note, 'Keep for intro')

    assert.equal(await reloaded.remove(b2.id), true)
    assert.equal((await reloaded.list('d1')).length, 1)
    await reloaded.removeForDemo('d1')
    assert.equal((await reloaded.list('d1')).length, 0)
    assert.equal((await reloaded.list('d2')).length, 1)
  } finally {
    await fs.rm(tmp, { recursive: true, force: true })
  }
})

test('secretStore & diagnostics: 密钥加密往返、旧明文兼容与诊断包零密钥泄露', async () => {
  const fakeCipher = {
    isAvailable: () => true,
    encrypt: (s) => Buffer.from(`ENC:${s}`, 'utf8'),
    decrypt: (b) => {
      const raw = b.toString('utf8')
      if (!raw.startsWith('ENC:')) throw new Error('corrupt')
      return raw.slice(4)
    }
  }

  const secret = 'sk-super-secret-live-key-998877'
  const encrypted = await encryptSecret(secret, fakeCipher)
  assert.ok(isEncryptedSecret(encrypted))
  assert.ok(encrypted.startsWith(SECRET_PREFIX))
  assert.ok(!encrypted.includes(secret))
  assert.equal(await decryptSecret(encrypted, fakeCipher), secret)

  // 旧版明文平滑兼容
  assert.equal(await decryptSecret(secret, fakeCipher), secret)

  // 无加密环境安全退化
  const noCipher = { isAvailable: () => false, encrypt: () => Buffer.alloc(0), decrypt: () => '' }
  assert.equal(await encryptSecret(secret, noCipher), secret)

  // 诊断包绝不能泄露任何 API Key 明文
  const settings = structuredClone(DEFAULT_SETTINGS)
  settings.ai.apiKey = secret
  settings.asr.cloudApiKey = 'sk-cloud-whisper-secret-112233'
  const bundle = buildDiagnosticBundle({
    appVersion: '1.0.8',
    settings,
    steamSafety: null,
    engines: { csgove: true, whisper: true },
    demos: [],
    secretEncrypted: true
  })
  assert.ok(!bundle.includes(secret))
  assert.ok(!bundle.includes('sk-cloud-whisper-secret-112233'))
  const parsed = JSON.parse(bundle)
  assert.equal(parsed.settings.ai.apiKeySet, true)
  assert.equal(parsed.settings.asr.cloudApiKeySet, true)
  assert.equal(parsed.app.secretEncryptionActive, true)
})

test('i18n: 中英文词典键 100% 对等，零漏翻、零空串', () => {
  const zhKeys = Object.keys(zh).sort()
  const enKeys = Object.keys(en).sort()
  const missingInEn = zhKeys.filter((k) => !(k in en))
  const extraInEn = enKeys.filter((k) => !(k in zh))
  assert.deepEqual(missingInEn, [], `en.ts 缺失键: ${missingInEn.join(', ')}`)
  assert.deepEqual(extraInEn, [], `zh.ts 缺失键: ${extraInEn.join(', ')}`)

  for (const k of zhKeys) {
    assert.ok(String(zh[k]).trim().length > 0, `zh[${k}] 为空`)
    assert.ok(String(en[k]).trim().length > 0, `en[${k}] 为空`)
  }
})
