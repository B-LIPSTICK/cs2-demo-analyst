import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtemp, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { makeRecorder, replayPoint } from '../src/main/services/replayExtract.ts'
import { createReplayService, runReplayWorker } from '../src/main/services/replay.ts'
import { c4BannerState } from '../src/renderer/src/components/replay/replayModel.ts'

const id = '1234567890abcdef'
const trace = { frames: [], scores: [], voice: [], tickRate: 64, firstTick: 0, lastTick: 64 }
const player = { steamId: '1', name: 'P1', slot: 7 }
const map = { image: 'test', posX: 4, posY: 10, scale: 4.4, source: 'fixture' }

async function fixture(t) {
  const folder = await mkdtemp(join(await realpath(tmpdir()), 'replay-test-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const path = join(folder, 'test.dem')
  await writeFile(path, 'demo')
  const { size: sizeBytes, mtimeMs } = await stat(path)
  const meta = { id, path, sizeBytes, mtimeMs, players: [player], mapName: 'de_dust2' }
  const detail = {
    meta: { ...meta }, firstTick: 0, lastTick: 64,
    rounds: [{ startTick: 1, endTick: 64, kills: [{ tick: 13 }], bombPlantedTick: 25 }],
    chat: ['not sent'], voice: ['not sent']
  }
  const library = {
    async list() { return [meta] },
    async waitDetail(key) { assert.equal(key, id); return detail }
  }
  return { library, detail, meta }
}

test('replay: IPC rejects paths, unindexed keys, malformed IDs and stale details before extraction', async t => {
  const { library, detail, meta } = await fixture(t)
  let started = 0
  const service = createReplayService(library, async () => null, async () => { started++; return trace })
  for (const bad of ['..', '__proto__', meta.path, '0123456789abcdef', null, { id }]) {
    await assert.rejects(service.replay(bad), /资料库/)
  }
  detail.meta.path += '.other.dem'
  await assert.rejects(service.replay(id), /资料库/)
  detail.meta.path = meta.path
  meta.path = meta.path.replace('.dem', '.txt')
  await assert.rejects(service.replay(id), /资料库/)
  assert.equal(started, 0)
})

test('replay: same-id jobs share a single worker, retry map lookup and isolate the replay payload', async t => {
  const { library, detail, meta } = await fixture(t)
  let started = 0, install = null
  const service = createReplayService(library, async () => install, async job => {
    started++
    assert.equal(job.path, meta.path)
    assert.deepEqual(job.roster, [player])
    assert.deepEqual(job.edges, [1, 64, 12, 13, 25])
    return trace
  }, async (dir, name) => {
    assert.equal(dir, install)
    assert.equal(name, meta.mapName)
    return map
  })
  const first = service.replay(id)
  const duplicate = service.replay(id)
  await assert.rejects(service.replay('1111111111111111'), /另一场/)
  const [a, b] = await Promise.all([first, duplicate])
  assert.equal(a, b)
  assert.deepEqual(a, { ...trace, map: null, mapName: meta.mapName, players: [player], rounds: detail.rounds })
  install = 'local-install'
  const hot = await service.replay(id)
  assert.equal(hot.map, map)
  assert.equal(started, 1)
  await writeFile(meta.path, 'different')
  await assert.rejects(service.replay(id), /变更/)
  assert.equal(started, 1)
})

test('replay: zip entry timestamps differ from the container; never trust a changed recording during extraction', async t => {
  const { library, meta } = await fixture(t)
  meta.containerPath = meta.path + '.zip'
  meta.mtimeMs = 0
  let started = 0
  const service = createReplayService(library, async () => null, async job => {
    started++
    await writeFile(job.path, 'altered while playing')
    return trace
  })
  await assert.rejects(service.replay(id), /变更/)
  assert.equal(started, 1)
})

test('replay: failed attempts do not poison cache and no Steam install is required for event data', async t => {
  const { library } = await fixture(t)
  let calls = 0
  const service = createReplayService(library, async () => { throw new Error('game unavailable') }, async () => {
    if (++calls === 1) throw new Error('retry')
    return trace
  })
  await assert.rejects(service.replay(id), /retry/)
  assert.equal((await service.replay(id)).map, null)
  assert.equal(calls, 2)
})

function entity(index, props) {
  return { _index: index, getField(k) { if (!(k in props)) throw new Error('field missing'); return props[k] } }
}
function pawn(extra = {}) {
  const origin = 'CBodyComponent.m_skeletonInstance.m_vecOrigin.'
  const coords = {}
  for (const [axis, cell, vec] of [['X', 31, 2], ['Y', 33, 5.25], ['Z', 32, 1]]) {
    coords[origin + 'm_cell' + axis] = cell
    coords[origin + 'm_vec' + axis] = vec
  }
  return entity(99, { ...coords, m_iTeamNum: 3, m_iHealth: 19, m_szLastPlaceName: 'ARamp', ...extra })
}

test('replay: world coordinates, team switch, life state and invalid pawn data', () => {
  assert.deepEqual(replayPoint(pawn()), [-510, 517.25, 1, 0, 19, 3, 1, 'ARamp'])
  assert.deepEqual(replayPoint(pawn({ m_iHealth: -5, m_iTeamNum: 2, m_szLastPlaceName: '<bad>' })),
    [-510, 517.25, 1, 0, 0, 2, 0, ''])
  assert.equal(replayPoint(pawn({ m_lifeState: 1 }))[6], 0)
  assert.equal(replayPoint(pawn({ m_iTeamNum: 1 })), null)
  assert.equal(replayPoint(pawn({ m_iHealth: NaN })), null)
  assert.equal(replayPoint(entity(1, {})), null)
})

test('replay: even at 8 Hz, exact death and pre-death ticks, scores and voice pulses stay aligned', () => {
  const { observer, finish } = makeRecorder({ roster: [player], edges: [12, 13], lastTick: 64 })
  const controller = entity(8, { m_steamID: 1n, m_hPlayerPawn: 4096 + 99 })
  for (let tick = 0; tick < 17; tick++) {
    const entities = {
      CCSPlayerController: [controller],
      CCSPlayerPawn: [pawn({ m_iHealth: tick < 13 ? 19 : 0 })],
      CCSTeam: [entity(1, { m_iTeamNum: 2, m_iScore: tick < 13 ? 12 : 13 }), entity(2, { m_iTeamNum: 3, m_iScore: 8 })]
    }
    observer.packet(tick, { getEntitiesByClassName: k => entities[k] }, 64)
  }
  observer.voice(4, 7, '')
  observer.voice(9, 7, '1')
  observer.voice(50, 7, '1')
  const { frames, scores, voice } = finish()
  assert.deepEqual(frames.map(([t, p]) => [t, p[0][6]]), [[0,1], [8,1], [12,1], [13,0], [16,0]])
  assert.deepEqual(scores, [[0,12,8], [13,13,8]])
  assert.deepEqual(voice, [{ player: 0, startTick: 4, endTick: 10 }, { player: 0, startTick: 50, endTick: 51 }])
})

test('replay: ambiguous slot or name after reconnect must not merge different speakers', () => {
  const roster = [player, { ...player, steamId: '2' }]
  const { observer, finish } = makeRecorder({ roster, edges: [], lastTick: 64 })
  const entities = {
    CCSPlayerController: [entity(8, { m_steamID: 0n, m_iszPlayerName: 'P1', m_hPlayerPawn: 99 })],
    CCSPlayerPawn: [pawn()], CCSTeam: []
  }
  observer.packet(0, { getEntitiesByClassName: k => entities[k] }, 64)
  observer.voice(1, 7, '')
  assert.throws(finish, /位置数据/)
  entities.CCSPlayerController = [entity(8, { m_steamID: 2n, m_hPlayerPawn: 99 })]
  observer.packet(8, { getEntitiesByClassName: k => entities[k] }, 64)
  observer.voice(10, 7, '2')
  const { frames, voice } = finish()
  assert.deepEqual(frames[0][1], [null, null])
  assert.equal(frames[1][1][0], null)
  assert.deepEqual(voice, [{ player: 1, startTick: 10, endTick: 11 }])
})

test('replay: worker failure, premature exit and deadline are handled without leaking raw paths', async () => {
  const worker = new EventEmitter()
  let stopped = 0
  worker.terminate = () => { stopped++ }
  const crash = runReplayWorker(() => worker, {})
  worker.emit('error', new Error('private path'))
  await assert.rejects(crash, /^Error: 位置数据解析失败，请确认录像完整$/)
  const early = runReplayWorker(() => worker, {})
  worker.emit('exit', 0)
  await assert.rejects(early, /位置数据/)
  await assert.rejects(runReplayWorker(() => worker, {}, 5), /超时/)
  assert.equal(stopped, 1)
})

test('replay: grenades, inferno cells, blinds, HE damage, bomb plant/defuse/explode, equipment and shots extract cleanly', () => {
  const roster = [
    { steamId: '1', name: 'T1', slot: 0 },
    { steamId: '2', name: 'CT1', slot: 1 }
  ]
  const { observer, finish } = makeRecorder({ roster, edges: [12, 40], lastTick: 128 })
  const ctrlT = entity(1, { m_steamID: 1n, m_hPlayerPawn: 100, 'm_pInGameMoneyServices.m_iAccount': 2550 })
  const ctrlCT = entity(2, { m_steamID: 2n, m_hPlayerPawn: 101, 'm_pInGameMoneyServices.m_iAccount': 3200 })
  const wAk = Object.assign(entity(500, {}), { _class: { _name: 'CAK47' } })
  const wSmoke = Object.assign(entity(501, {}), { _class: { _name: 'CSmokeGrenade' } })
  const wC4 = Object.assign(entity(502, {}), { _class: { _name: 'CC4' } })
  const pawnT = pawn({
    m_iTeamNum: 2, m_iHealth: 100, m_ArmorValue: 98,
    'm_pItemServices.m_bHasHelmet': true, 'm_pItemServices.m_bHasDefuser': false,
    'm_pWeaponServices.m_hActiveWeapon': 500, 'm_pWeaponServices.m_hMyWeapons': [500, 501, 502]
  })
  pawnT._index = 100
  const pawnCT = pawn({
    m_iTeamNum: 3, m_iHealth: 100, m_ArmorValue: 100,
    'm_pItemServices.m_bHasHelmet': true, 'm_pItemServices.m_bHasDefuser': true,
    'm_pWeaponServices.m_hActiveWeapon': 0, 'm_pWeaponServices.m_hMyWeapons': []
  })
  pawnCT._index = 101
  const heProj = Object.assign(pawn({ m_hThrower: 101, m_nBounces: 0, m_iTeamNum: 3, m_vInitialPosition: [-500, 500, 10] }), { _index: 900, _serial: 1 })
  const heProjBounce = Object.assign(pawn({ m_hThrower: 101, m_nBounces: 1, m_iTeamNum: 3 }), { _index: 900, _serial: 1 })
  const infEnt = Object.assign(entity(910, {
    m_hOwnerEntity: 100, m_fireCount: 2,
    'm_bFireIsBurning.0000': true, 'm_firePositions.0000': [100, 200, 0],
    'm_bFireIsBurning.0001': true, 'm_firePositions.0001': [140, 210, 0]
  }), { _serial: 1 })
  const plantedC4 = entity(920, {
    ...Object.fromEntries(['X','Y','Z'].flatMap(a => [
      ['CBodyComponent.m_skeletonInstance.m_vecOrigin.m_cell' + a, 32],
      ['CBodyComponent.m_skeletonInstance.m_vecOrigin.m_vec' + a, 128]
    ])),
    m_nBombSite: 0, m_flTimerLength: 40, m_bBeingDefused: false
  })
  const handles = new Map([[100, pawnT], [101, pawnCT], [500, wAk], [501, wSmoke], [502, wC4]])
  const makeDemo = (tick) => ({
    getEntitiesByClassName(k) {
      if (k === 'CCSPlayerController') return [ctrlT, ctrlCT]
      if (k === 'CCSPlayerPawn') return [pawnT, pawnCT]
      if (k === 'CCSTeam') return []
      if (k === 'CHEGrenadeProjectile') return tick < 12 ? [heProj] : tick < 20 ? [heProjBounce] : []
      if (k === 'CInferno') return tick >= 24 && tick <= 36 ? [infEnt] : []
      if (k === 'CPlantedC4') return tick >= 30 ? [plantedC4] : []
      return []
    },
    getEntityByHandle(h) { return handles.get(h) }
  })
  observer.packet(0, makeDemo(0), 64)
  observer.packet(12, makeDemo(12), 64)
  observer.event('hegrenade_detonate', { entityid: 900, userid_pawn: 101, x: -490, y: 510, z: 5 }, 20, makeDemo(20))
  observer.event('player_hurt', { userid_pawn: 100, attacker_pawn: 101, dmg_health: 24, dmg_armor: 12, health: 76, hitgroup: 0, weapon: 'hegrenade' }, 20, makeDemo(20))
  observer.event('player_blind', { userid_pawn: 100, attacker_pawn: 101, entityid: 905, blind_duration: 2.5 }, 22, makeDemo(22))
  observer.event('inferno_startburn', { entityid: 910, x: 100, y: 200, z: 0 }, 24, makeDemo(24))
  observer.packet(24, makeDemo(24), 64)
  observer.event('weapon_fire', { userid_pawn: 100, weapon: 'weapon_ak47' }, 26, makeDemo(26))
  observer.event('weapon_fire', { userid_pawn: 100, weapon: 'weapon_knife' }, 27, makeDemo(27))
  observer.event('bomb_planted', { userid_pawn: 100, site: 0 }, 30, makeDemo(30))
  observer.event('bomb_begindefuse', { userid_pawn: 101, haskit: true }, 34, makeDemo(34))
  observer.event('bomb_exploded', { userid_pawn: 100 }, 40, makeDemo(40))
  const res = finish()
  assert.equal(res.equip[0][0][0], 98)
  assert.equal(res.equip[0][0][2], 2550)
  assert.equal(res.equip[0][0][3], 'ak47')
  assert.deepEqual(res.equip[0][0][4], ['ak47', 'c4', 'smoke'])
  assert.equal(res.equip[0][1][1] & 2, 2)
  assert.equal(res.grenades.length, 1)
  assert.equal(res.grenades[0].kind, 'he')
  assert.equal(res.grenades[0].thrower, 1)
  assert.equal(res.grenades[0].bounces.length, 1)
  assert.equal(res.damages.length, 1)
  assert.deepEqual(res.damages[0], [20, 1, 0, 24, 12, 76, 0, 'he', 0])
  assert.equal(res.blinds.length, 1)
  assert.equal(res.blinds[0].victim, 0)
  assert.equal(res.blinds[0].duration, 2.5)
  assert.equal(res.infernos.length, 1)
  assert.equal(res.infernos[0].samples.at(-1)[1].length, 2)
  assert.equal(res.shots.length, 1)
  assert.deepEqual(res.shots[0], [26, 0, 'ak47'])
  assert.equal(res.bomb.plants.length, 1)
  assert.equal(res.bomb.plants[0].site, 'A')
  assert.equal(res.bomb.plants[0].outcome, 'exploded')
  assert.equal(res.bomb.plants[0].defuses[0].hasKit, true)
})

test('replay: C4 banner does not spoil defused or exploded outcome before endTick', () => {
  const defusedPlant = {
    plantTick: 1000,
    blowTick: 1000 + 40 * 64,
    timerLength: 40,
    endTick: 1000 + 25 * 64,
    outcome: 'defused',
    planter: 0,
    defuser: 1,
    site: 'A',
    x: 0,
    y: 0,
    z: 0,
    defuses: [{ tick: 1000 + 15 * 64, endTick: 1000 + 25 * 64, player: 1, hasKit: false, length: 10, completed: true }]
  }
  const beforeDefuse = c4BannerState(defusedPlant, 1000 + 10 * 64, 64)
  assert.equal(beforeDefuse.phase, 'active')
  assert.equal(beforeDefuse.defusing, false)
  assert.equal(beforeDefuse.remSec, 30)

  const midDefuse = c4BannerState(defusedPlant, 1000 + 20 * 64, 64)
  assert.equal(midDefuse.phase, 'active')
  assert.equal(midDefuse.defusing, true)
  assert.equal(midDefuse.remSec, 20)

  const atDefuse = c4BannerState(defusedPlant, defusedPlant.endTick, 64)
  assert.equal(atDefuse.phase, 'defused')
  assert.equal(atDefuse.defusing, false)

  const explodedPlant = { ...defusedPlant, outcome: 'exploded', endTick: defusedPlant.blowTick, defuses: [] }
  assert.equal(c4BannerState(explodedPlant, explodedPlant.blowTick - 64, 64).phase, 'active')
  assert.equal(c4BannerState(explodedPlant, explodedPlant.blowTick, 64).phase, 'exploded')
})
