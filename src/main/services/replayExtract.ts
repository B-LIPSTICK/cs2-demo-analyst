import { StringTableType, type DemoLike } from '@deademx/cs2'
import type { PlayerInfo } from '@shared/types'
import {
  EQUIP_C4,
  EQUIP_DEFUSER,
  EQUIP_DEFUSING,
  EQUIP_HELMET,
  EQUIP_SCOPED,
  type GrenadeKind,
  type ReplayBlind,
  type ReplayBombDefuse,
  type ReplayBombPlant,
  type ReplayBombTrack,
  type ReplayDamage,
  type ReplayData,
  type ReplayEquip,
  type ReplayFrame,
  type ReplayGrenade,
  type ReplayInferno,
  type ReplayPoint,
  type ReplayShot,
  type ReplayVoice
} from '@shared/replay'
import { cleanPlayerName, parseDemo, type ReplayObserver } from './parser'

export interface ReplayJob {
  path: string
  /** Array positions match the sorted library roster including substitutes. */
  roster: Pick<PlayerInfo, 'name' | 'steamId' | 'slot'>[]
  edges: number[]
  lastTick: number
}
export type ReplayTrace = Pick<
  ReplayData,
  | 'frames' | 'scores' | 'voice' | 'tickRate' | 'firstTick' | 'lastTick'
  | 'equip' | 'grenades' | 'infernos' | 'blinds' | 'damages' | 'bomb' | 'shots'
>

type Entity = {
  _index: number
  _serial?: number
  _class?: { _name?: string }
  class?: { name?: string }
  getField(name: string): unknown
}
type DemoEx = DemoLike & {
  getEntityByHandle?: (handle: number) => Entity | undefined | null
  stringTableContainer?: { getByName?: (name: string) => { getEntries?: () => { value: unknown }[] } | undefined }
}

const INVALID_HANDLE = 16777215
const GRENADE_CLASSES: [string, GrenadeKind][] = [
  ['CSmokeGrenadeProjectile', 'smoke'],
  ['CFlashbangProjectile', 'flash'],
  ['CHEGrenadeProjectile', 'he'],
  ['CMolotovProjectile', 'molotov'],
  ['CDecoyProjectile', 'decoy']
]

const WEAPON_CLASS_MAP: Record<string, string> = {
  CAK47: 'ak47', CWeaponAK47: 'ak47',
  CWeaponM4A1: 'm4a4', CWeaponM4A1Silencer: 'm4a1s',
  CWeaponAWP: 'awp', CWeaponSSG08: 'ssg08',
  CWeaponGalilAR: 'galil', CWeaponFamas: 'famas',
  CWeaponSG556: 'sg553', CWeaponAug: 'aug',
  CWeaponSCAR20: 'scar20', CWeaponG3SG1: 'g3sg1',
  CWeaponGlock: 'glock', CWeaponHKP2000: 'p2000', CWeaponUSPSilencer: 'usps',
  CWeaponP250: 'p250', CWeaponFiveSeven: 'fiveseven', CWeaponTec9: 'tec9',
  CWeaponCZ75a: 'cz75', CWeaponElite: 'elite', CDEagle: 'deagle', CWeaponRevolver: 'revolver',
  CWeaponMAC10: 'mac10', CWeaponMP9: 'mp9', CWeaponMP7: 'mp7', CWeaponMP5SD: 'mp5sd',
  CWeaponP90: 'p90', CWeaponBizon: 'bizon', CWeaponUMP45: 'ump45',
  CWeaponXM1014: 'xm1014', CWeaponNOVA: 'nova', CWeaponSawedoff: 'sawedoff', CWeaponMag7: 'mag7',
  CWeaponM249: 'm249', CWeaponNegev: 'negev',
  CWeaponTaser: 'zeus', CKnife: 'knife', CC4: 'c4',
  CHEGrenade: 'he', CSmokeGrenade: 'smoke', CFlashbang: 'flash',
  CMolotovGrenade: 'molotov', CIncendiaryGrenade: 'inc', CDecoyGrenade: 'decoy'
}

export function normalizeWeaponKey(raw: unknown): string {
  const s = String(raw ?? '').trim()
  if (!s) return ''
  if (WEAPON_CLASS_MAP[s]) return WEAPON_CLASS_MAP[s]
  let low = s.toLowerCase()
  if (low.startsWith('weapon_')) low = low.slice(7)
  if (low.includes('knife') || low.includes('bayonet')) return 'knife'
  if (low === 'm4a1_silencer') return 'm4a1s'
  if (low === 'usp_silencer') return 'usps'
  if (low === 'm4a1') return 'm4a4'
  if (low === 'hegrenade') return 'hegrenade'
  if (low === 'incgrenade') return 'incgrenade'
  if (low === 'molotov') return 'molotov'
  if (low === 'inferno') return 'inferno'
  if (low === 'smokegrenade') return 'smokegrenade'
  if (low === 'flashbang') return 'flashbang'
  if (low === 'decoy') return 'decoy'
  if (low === 'taser') return 'zeus'
  return low.replace(/^5e_20\d{2}pass\d+_/, '').replace(/^5e_[a-z0-9]+_/, '').replace(/_(txz?\d*|vip|fm\d*|gold)$/, '')
}

function itemOrder(key: string): number {
  if (['ak47','m4a4','m4a1s','awp','ssg08','galil','famas','sg553','aug','scar20','g3sg1',
    'mac10','mp9','mp7','mp5sd','p90','bizon','ump45','xm1014','nova','sawedoff','mag7','m249','negev'].includes(key)) return 0
  if (['glock','p2000','usps','p250','fiveseven','tec9','cz75','elite','deagle','revolver'].includes(key)) return 1
  if (key === 'c4') return 2
  if (key === 'zeus') return 3
  if (key === 'smoke') return 4
  if (key === 'flash') return 5
  if (key === 'he') return 6
  if (key === 'molotov' || key === 'inc') return 7
  if (key === 'decoy') return 8
  return 9
}

// A field may be absent on older game builds or while a pawn is being replaced.
function field(entity: Entity | undefined | null, name: string): unknown {
  if (!entity) return undefined
  try { return entity.getField(name) } catch { return undefined }
}

function entClass(entity: Entity | undefined | null): string {
  return entity?._class?._name ?? entity?.class?.name ?? ''
}

const ORIGIN = 'CBodyComponent.m_skeletonInstance.m_vecOrigin.'
function coord(entity: Entity, axis: string): number {
  const cell = field(entity, ORIGIN + 'm_cell' + axis)
  const offset = field(entity, ORIGIN + 'm_vec' + axis)
  if (typeof cell !== 'number' || typeof offset !== 'number') return NaN
  return Math.round(((cell - 32) * 512 + offset) * 100) / 100
}

function xyz(entity: Entity): [number, number, number] | null {
  const x = coord(entity, 'X'), y = coord(entity, 'Y'), z = coord(entity, 'Z')
  return [x, y, z].every(Number.isFinite) ? [x, y, z] : null
}

function vec3(raw: unknown): [number, number, number] | null {
  if (!raw || typeof raw !== 'object') return null
  const v = raw as ArrayLike<number>
  const x = Number(v[0]), y = Number(v[1]), z = Number(v[2])
  return [x, y, z].every(Number.isFinite) ? [Math.round(x * 100) / 100, Math.round(y * 100) / 100, Math.round(z * 100) / 100] : null
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

const num = (v: unknown): number => typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'bigint' ? Number(v) : NaN
const intOr = (v: unknown, fallback = 0): number => {
  const n = num(v)
  return Number.isFinite(n) ? Math.trunc(n) : fallback
}

export function replayPoint(pawn: Entity): ReplayPoint | null {
  const pos = xyz(pawn)
  const team = field(pawn, 'm_iTeamNum')
  const hp = field(pawn, 'm_iHealth')
  const angles = field(pawn, 'm_angEyeAngles') as ArrayLike<number> | undefined
  const yaw = angles?.[1]
  if ((team !== 2 && team !== 3) || typeof hp !== 'number' || !pos || !Number.isFinite(hp)) return null
  const area = field(pawn, 'm_szLastPlaceName')
  const life = field(pawn, 'm_lifeState')
  return [
    pos[0], pos[1], pos[2],
    typeof yaw === 'number' && Number.isFinite(yaw) ? round2(yaw) : 0,
    Math.max(0, hp), team, hp > 0 && (life === undefined || life === 0) ? 1 : 0,
    typeof area === 'string' && /^[A-Za-z0-9 _-]{1,48}$/.test(area) ? area : ''
  ]
}

function entities(demo: DemoLike, name: string): Entity[] {
  try { return (demo.getEntitiesByClassName(name) as unknown as Entity[] | undefined) ?? [] } catch { return [] }
}

/** Never identify two players by the same slot or display name after a reconnect. */
function indexRoster<T>(items: ReplayJob['roster'], key: (item: ReplayJob['roster'][number]) => T | undefined) {
  const map = new Map<T, number | undefined>()
  items.forEach((item, index) => {
    const id = key(item)
    if (id !== undefined) map.set(id, map.has(id) ? undefined : index)
  })
  return map
}

export function makeRecorder(job: ReplayJob) {
  const { roster, lastTick } = job
  if (!roster.length || roster.length > 64) throw new Error('录像选手列表无效')
  const byId = indexRoster(roster, p => p.steamId && p.steamId !== '0' ? p.steamId : undefined)
  const bySlot = indexRoster(roster, p => p.slot)
  const byName = indexRoster(roster, p => cleanPlayerName(p.name) || undefined)
  const events = new Set(job.edges)
  const frames: ReplayFrame[] = []
  const equip: (ReplayEquip | null)[][] = []
  const scores: ReplayData['scores'] = []
  const voice: ReplayVoice[] = []
  const latest = new Map<number, ReplayVoice>()

  // Tactical streams
  const grenades: ReplayGrenade[] = []
  const activeGrenades = new Map<number, { data: ReplayGrenade; bounces: number; lastSample: number; serial: number }>()
  const infernos: ReplayInferno[] = []
  const activeInfernos = new Map<number, { data: ReplayInferno; lastSample: number; serial: number }>()
  const infernoByEnt = new Map<number, ReplayInferno>()
  const blinds: ReplayBlind[] = []
  const damages: ReplayDamage[] = []
  const shots: ReplayShot[] = []
  const bombStates: ReplayBombTrack['states'] = []
  const bombPlants: ReplayBombPlant[] = []
  const pendingPlants = new Map<number, ReplayBombPlant>()
  const activeDefuses = new Map<number, ReplayBombDefuse>()

  let nextGrenadeId = 1
  let nextInfernoId = 1
  let rate = 64
  let lastPacket = -1
  let populated = false
  let pendingEdge = false
  let lastBombKey = ''
  let lastBombPos: [number, number] = [NaN, NaN]
  let lastBombTick = -999
  let activePlanter = -1
  let activePlantBegin: number | undefined

  // Live mappings rebuilt from entities / userinfo so every grenade/hurt/blind/bomb resolves reliably
  const pawnToPlayer = new Map<number, number>()
  const pawnToTeam = new Map<number, 2 | 3>()
  const useridToPlayer = new Map<number, number>()
  const lastPawnPos = new Map<number, [number, number, number]>()
  const lastUserInfoRefresh = { tick: -999 }

  const playerFromController = (ctrl: Entity | undefined | null): number | undefined => {
    if (!ctrl) return undefined
    const steamId = String(field(ctrl, 'm_steamID') ?? '')
    return byId.get(steamId) ?? byName.get(cleanPlayerName(field(ctrl, 'm_iszPlayerName')))
  }

  const refreshUserInfo = (demo: DemoEx, tick: number) => {
    if (tick - lastUserInfoRefresh.tick < 64 && useridToPlayer.size > 0) return
    lastUserInfoRefresh.tick = tick
    const table = demo.stringTableContainer?.getByName?.(StringTableType.USER_INFO.name)
    if (!table?.getEntries) return
    for (const entry of table.getEntries()) {
      const value = entry.value as { userid?: number; name?: string; steamid?: unknown } | undefined
      if (!value || !Number.isInteger(value.userid)) continue
      const steamId = value.steamid ? String(value.steamid) : ''
      const idx = byId.get(steamId) ?? byName.get(cleanPlayerName(value.name))
      if (idx !== undefined) useridToPlayer.set(value.userid as number, idx)
    }
  }

  const playerFromHandle = (demo: DemoEx, handle: unknown): number => {
    if (typeof handle !== 'number' || handle <= 0 || handle === INVALID_HANDLE) return -1
    const pawnIdx = handle & 4095
    const cached = pawnToPlayer.get(pawnIdx)
    if (cached !== undefined) return cached
    const ent = demo.getEntityByHandle?.(handle)
    if (!ent) return -1
    const cls = entClass(ent)
    if (cls.includes('Controller')) return playerFromController(ent) ?? -1
    const ctrlH = field(ent, 'm_hController')
    if (typeof ctrlH === 'number' && ctrlH > 0 && ctrlH !== INVALID_HANDLE) {
      const ctrl = demo.getEntityByHandle?.(ctrlH)
      const resolved = playerFromController(ctrl)
      if (resolved !== undefined) {
        pawnToPlayer.set(ent._index, resolved)
        return resolved
      }
    }
    return -1
  }

  const playerFromEvent = (demo: DemoEx, ev: Record<string, unknown>, uidKey: string, pawnKey: string): number => {
    const pawnH = ev[pawnKey]
    if (typeof pawnH === 'number' && pawnH !== -1 && pawnH !== 0) {
      const byPawn = pawnToPlayer.get(pawnH & 4095)
      if (byPawn !== undefined) return byPawn
      const entH = playerFromHandle(demo, pawnH)
      if (entH >= 0) return entH
    }
    const uid = intOr(ev[uidKey], -1)
    if (uid >= 0 && uid !== 65535) {
      const byUid = useridToPlayer.get(uid)
      if (byUid !== undefined) return byUid
    }
    return -1
  }

  const teamOfPlayer = (player: number, pawnTeam?: number): 2 | 3 => {
    if (pawnTeam === 2 || pawnTeam === 3) return pawnTeam
    for (const [pIdx, pId] of pawnToPlayer) {
      if (pId === player) {
        const t = pawnToTeam.get(pIdx)
        if (t === 2 || t === 3) return t
      }
    }
    return 2
  }

  const readEquip = (demo: DemoEx, pawn: Entity, ctrl: Entity): ReplayEquip => {
    const armor = Math.max(0, intOr(field(pawn, 'm_ArmorValue'), 0))
    const helmet = Boolean(field(pawn, 'm_pItemServices.m_bHasHelmet'))
    const defuser = Boolean(field(pawn, 'm_pItemServices.m_bHasDefuser'))
    const defusing = Boolean(field(pawn, 'm_bIsDefusing'))
    const scoped = Boolean(field(pawn, 'm_bIsScoped'))
    const money = Math.max(0, intOr(field(ctrl, 'm_pInGameMoneyServices.m_iAccount'), 0))
    const activeH = field(pawn, 'm_pWeaponServices.m_hActiveWeapon')
    const rawWeapons = field(pawn, 'm_pWeaponServices.m_hMyWeapons')
    const handles = Array.isArray(rawWeapons) ? rawWeapons : []
    const items: string[] = []
    let active = ''
    let hasC4 = false
    for (const h of handles) {
      if (typeof h !== 'number' || h <= 0 || h === INVALID_HANDLE) continue
      const ent = demo.getEntityByHandle?.(h)
      if (!ent) continue
      const key = normalizeWeaponKey(entClass(ent))
      if (!key) continue
      if (key === 'c4') hasC4 = true
      if (key !== 'knife') items.push(key)
      if (h === activeH) active = key
    }
    if (!active && typeof activeH === 'number' && activeH > 0 && activeH !== INVALID_HANDLE) {
      const ent = demo.getEntityByHandle?.(activeH)
      active = normalizeWeaponKey(entClass(ent))
    }
    items.sort((a, b) => itemOrder(a) - itemOrder(b))
    const flags = (helmet ? EQUIP_HELMET : 0) | (defuser ? EQUIP_DEFUSER : 0) |
      (hasC4 ? EQUIP_C4 : 0) | (defusing ? EQUIP_DEFUSING : 0) | (scoped ? EQUIP_SCOPED : 0)
    return [armor, flags, money, active, items.slice(0, 10)]
  }

  const updateProjectiles = (demo: DemoEx, tick: number) => {
    const aliveEnts = new Set<number>()
    const sampleStep = Math.max(4, Math.round(rate / 16))
    for (const [cls, baseKind] of GRENADE_CLASSES) {
      for (const ent of entities(demo, cls)) {
        const idx = ent._index
        const serial = typeof ent._serial === 'number' ? ent._serial : 0
        aliveEnts.add(idx)
        const pos = xyz(ent)
        if (!pos) continue
        const bounces = Math.max(0, intOr(field(ent, 'm_nBounces'), 0))
        const kind: GrenadeKind = baseKind === 'molotov' && Boolean(field(ent, 'm_bIsIncGrenade')) ? 'inc' : baseKind
        let rec = activeGrenades.get(idx)
        // Reused entity slot after previous projectile ended.
        if (rec && rec.serial !== serial) {
          activeGrenades.delete(idx)
          rec = undefined
        }
        if (!rec) {
          const throwerH = field(ent, 'm_hThrower') ?? field(ent, 'm_hOwnerEntity')
          const thrower = playerFromHandle(demo, throwerH)
          const rawTeam = intOr(field(ent, 'm_iTeamNum'), 0)
          const team: 2 | 3 = rawTeam === 2 || rawTeam === 3 ? rawTeam : teamOfPlayer(thrower)
          const init = vec3(field(ent, 'm_vInitialPosition'))
          const points: ReplayGrenade['points'] = []
          if (init && Math.hypot(init[0] - pos[0], init[1] - pos[1]) < 900) {
            points.push([tick, init[0], init[1], init[2]])
          }
          points.push([tick, pos[0], pos[1], pos[2]])
          const defaultLife = kind === 'smoke' ? 20 : kind === 'decoy' ? 16 : kind === 'molotov' || kind === 'inc' ? 10 : 4
          const g: ReplayGrenade = {
            id: nextGrenadeId++,
            kind,
            thrower,
            team,
            entityId: idx,
            throwTick: tick,
            expireTick: tick + Math.round(rate * defaultLife),
            points,
            bounces: [],
            end: pos
          }
          grenades.push(g)
          rec = { data: g, bounces, lastSample: tick, serial }
          activeGrenades.set(idx, rec)
          continue
        }
        // Only record trail points while in flight (before detonation).
        const g = rec.data
        if (g.detonateTick === undefined) {
          g.end = pos
          if (bounces > rec.bounces) {
            rec.bounces = bounces
            g.bounces.push([tick, pos[0], pos[1], pos[2]])
            g.points.push([tick, pos[0], pos[1], pos[2]])
            rec.lastSample = tick
          } else if (tick - rec.lastSample >= sampleStep) {
            const prev = g.points.at(-1)
            if (!prev || Math.hypot(pos[0] - prev[1], pos[1] - prev[2], pos[2] - prev[3]) >= 4) {
              g.points.push([tick, pos[0], pos[1], pos[2]])
              rec.lastSample = tick
            }
          }
          if (g.kind === 'smoke' && Boolean(field(ent, 'm_bDidSmokeEffect'))) {
            g.detonateTick = tick
            g.expireTick = Math.max(g.expireTick, tick + Math.round(rate * 18))
            g.end = pos
          }
        }
      }
    }
    for (const [idx, rec] of activeGrenades) {
      if (!aliveEnts.has(idx)) {
        if (rec.data.detonateTick === undefined) {
          rec.data.expireTick = Math.min(rec.data.expireTick, tick)
        }
        activeGrenades.delete(idx)
      }
    }

    // Track real Source 2 CInferno spreading fire cells.
    const aliveInf = new Set<number>()
    const infSampleStep = Math.max(8, Math.round(rate / 4))
    for (const ent of entities(demo, 'CInferno')) {
      const idx = ent._index
      const serial = typeof ent._serial === 'number' ? ent._serial : 0
      aliveInf.add(idx)
      const fc = Math.min(64, Math.max(0, intOr(field(ent, 'm_fireCount'), 0)))
      const cells: [number, number][] = []
      let sumX = 0, sumY = 0, sumZ = 0
      for (let i = 0; i < fc; i++) {
        const pad = String(i).padStart(4, '0')
        if (!field(ent, 'm_bFireIsBurning.' + pad)) continue
        const p = vec3(field(ent, 'm_firePositions.' + pad))
        if (!p) continue
        cells.push([p[0], p[1]])
        sumX += p[0]; sumY += p[1]; sumZ += p[2]
      }
      let rec = activeInfernos.get(idx)
      if (rec && rec.serial !== serial) {
        activeInfernos.delete(idx)
        rec = undefined
      }
      if (!rec) {
        if (!cells.length) continue
        const origin: [number, number, number] = [
          round2(sumX / cells.length),
          round2(sumY / cells.length),
          round2(sumZ / cells.length)
        ]
        const ownerH = field(ent, 'm_hOwnerEntity')
        const thrower = playerFromHandle(demo, ownerH)
        const team: 2 | 3 | 0 = thrower >= 0 ? teamOfPlayer(thrower) : 0
        const matched = infernoByEnt.get(idx)
        if (matched && tick - matched.startTick < rate * 3) {
          matched.thrower = matched.thrower >= 0 ? matched.thrower : thrower
          matched.team = matched.team || team
          matched.samples.push([tick, cells])
          rec = { data: matched, lastSample: tick, serial }
        } else {
          const inf: ReplayInferno = {
            id: nextInfernoId++,
            entityId: idx,
            thrower,
            team,
            startTick: tick,
            endTick: tick + Math.round(rate * 7.2),
            origin,
            samples: [[tick, cells]]
          }
          infernos.push(inf)
          infernoByEnt.set(idx, inf)
          rec = { data: inf, lastSample: tick, serial }
        }
        activeInfernos.set(idx, rec)
      } else if (cells.length && tick - rec.lastSample >= infSampleStep) {
        rec.data.samples.push([tick, cells])
        rec.lastSample = tick
      } else if (!cells.length && rec.data.samples.length && tick > rec.data.startTick + Math.round(rate * 0.5)) {
        rec.data.endTick = Math.min(rec.data.endTick, tick)
      }
    }
    for (const [idx, rec] of activeInfernos) {
      if (!aliveInf.has(idx)) {
        rec.data.endTick = Math.min(rec.data.endTick, tick)
        activeInfernos.delete(idx)
      }
    }
  }

  const updateBomb = (demo: DemoEx, tick: number) => {
    const planted = entities(demo, 'CPlantedC4')[0]
    if (planted) {
      const pos = xyz(planted)
      const siteNum = intOr(field(planted, 'm_nBombSite'), -1)
      const lastPlant = pendingPlants.get(planted._index) ?? bombPlants.at(-1)
      if (lastPlant && pos && lastPlant.x === 0 && lastPlant.y === 0) {
        lastPlant.x = pos[0]; lastPlant.y = pos[1]; lastPlant.z = pos[2]
      }
      if (lastPlant && (siteNum === 0 || siteNum === 1)) {
        lastPlant.site = siteNum === 1 ? 'B' : 'A'
      }
      if (lastPlant && lastPlant.outcome === 'round_end' && tick >= lastPlant.plantTick - rate) {
        const timerLen = num(field(planted, 'm_flTimerLength'))
        if (Number.isFinite(timerLen) && timerLen > 10 && timerLen < 90) {
          lastPlant.timerLength = timerLen
          lastPlant.blowTick = lastPlant.plantTick + Math.round(timerLen * rate)
        }
        const defusing = Boolean(field(planted, 'm_bBeingDefused'))
        const defLen = num(field(planted, 'm_flDefuseLength'))
        const defuserH = field(planted, 'm_hBombDefuser')
        if (defusing && Number.isFinite(defLen) && defLen > 0) {
          const defuser = playerFromHandle(demo, defuserH)
          const cur = activeDefuses.get(lastPlant.plantTick)
          if (cur) {
            cur.length = defLen
            cur.hasKit = defLen <= 5.5
            cur.endTick = Math.max(cur.endTick, cur.tick + Math.round(defLen * rate))
            if (cur.player < 0 && defuser >= 0) cur.player = defuser
          }
        }
      }
      return
    }
    const c4 = entities(demo, 'CC4')[0]
    if (!c4) return
    const ownerH = field(c4, 'm_hOwnerEntity')
    const carrier = playerFromHandle(demo, ownerH)
    const c4Pos = carrier >= 0 ? lastPawnPos.get([...pawnToPlayer.entries()].find(([, p]) => p === carrier)?.[0] ?? -1) ?? xyz(c4) : xyz(c4)
    if (!c4Pos) return
    const state: 0 | 1 | 2 = carrier >= 0 ? (activePlanter === carrier ? 2 : 0) : 1
    const key = `${carrier}:${state}`
    const moved = !Number.isFinite(lastBombPos[0]) || Math.hypot(c4Pos[0] - lastBombPos[0], c4Pos[1] - lastBombPos[1]) > 36
    if (key !== lastBombKey || (moved && tick - lastBombTick >= Math.round(rate / 4))) {
      bombStates.push([tick, carrier, c4Pos[0], c4Pos[1], c4Pos[2], state])
      lastBombKey = key
      lastBombPos = [c4Pos[0], c4Pos[1]]
      lastBombTick = tick
    }
  }

  const findGrenade = (kind: GrenadeKind, entityId: number, x: number, y: number, tick: number): ReplayGrenade | undefined => {
    const active = activeGrenades.get(entityId)?.data
    if (active && active.kind === kind && active.detonateTick === undefined) return active
    for (let i = grenades.length - 1; i >= Math.max(0, grenades.length - 25); i--) {
      const g = grenades[i]
      if (g.kind !== kind && !(kind === 'molotov' && g.kind === 'inc')) continue
      if (g.detonateTick !== undefined) continue
      if (tick - g.throwTick > rate * 15) continue
      if (g.entityId === entityId || Math.hypot(g.end[0] - x, g.end[1] - y) < 220) return g
    }
    return undefined
  }

  const maxFrames = Math.floor(600_000 / roster.length)
  const minInterval = Math.ceil(Math.max(1, lastTick) / (maxFrames * 0.85))
  const observer: ReplayObserver = {
    packet(tick, demo, tickRate) {
      if (tick < 0 || tick <= lastPacket) return
      lastPacket = tick
      rate = tickRate
      const demoEx = demo as DemoEx
      refreshUserInfo(demoEx, tick)
      let t: number | undefined, ct: number | undefined
      for (const team of entities(demo, 'CCSTeam')) {
        const numTeam = field(team, 'm_iTeamNum'), score = field(team, 'm_iScore')
        if (typeof score !== 'number' || score < 0 || !Number.isInteger(score)) continue
        if (numTeam === 2) t = score
        if (numTeam === 3) ct = score
      }
      const prev = scores.at(-1)
      if (t !== undefined && ct !== undefined && (!prev || prev[1] !== t || prev[2] !== ct)) {
        scores.push([tick, t, ct])
      }
      // Track projectiles, infernos, and planted C4 at packet cadence before checking frame throttle.
      const controllers = entities(demo, 'CCSPlayerController')
      const pawns = new Map(entities(demo, 'CCSPlayerPawn').map(p => [p._index, p]))
      for (const controller of controllers) {
        const index = playerFromController(controller)
        if (index === undefined) continue
        const handle = field(controller, 'm_hPlayerPawn')
        if (typeof handle !== 'number' || handle <= 0) continue
        const pIdx = handle & 4095
        pawnToPlayer.set(pIdx, index)
        const pawn = pawns.get(pIdx)
        if (pawn) {
          const teamN = intOr(field(pawn, 'm_iTeamNum'), 0)
          if (teamN === 2 || teamN === 3) pawnToTeam.set(pIdx, teamN)
          const pos = xyz(pawn)
          if (pos) lastPawnPos.set(pIdx, pos)
        }
      }
      updateProjectiles(demoEx, tick)
      updateBomb(demoEx, tick)

      const shouldSample = tick % Math.max(minInterval, Math.round(rate / 8)) === 0 || events.has(tick) || pendingEdge
      if (!shouldSample) return
      pendingEdge = false
      if (frames.length >= maxFrames) throw new Error('录像超出复盘采样上限')
      const points: ReplayFrame[1] = Array(roster.length).fill(null)
      const eqRow: (ReplayEquip | null)[] = Array(roster.length).fill(null)
      for (const controller of controllers) {
        const index = playerFromController(controller)
        if (index === undefined) continue
        const handle = field(controller, 'm_hPlayerPawn')
        if (typeof handle !== 'number' || handle <= 0) continue
        const pawn = pawns.get(handle & 4095)
        if (!pawn) continue
        const point = replayPoint(pawn)
        if (point) {
          populated = true
          points[index] = point
          if (point[6]) eqRow[index] = readEquip(demoEx, pawn, controller)
        }
      }
      frames.push([tick, points])
      equip.push(eqRow)
    },
    voice(tick, slot, xuid) {
      if (tick < 0) return
      const player = byId.get(xuid) ?? bySlot.get(slot)
      if (player === undefined) return
      const prior = latest.get(player)
      if (prior && tick <= prior.endTick + Math.round(rate * .35)) {
        prior.endTick = Math.max(prior.endTick, tick + 1)
      } else {
        const v = { player, startTick: tick, endTick: tick + 1 }
        latest.set(player, v)
        voice.push(v)
      }
    },
    event(name, ev, tick, demo) {
      if (tick < 0) return
      const demoEx = demo as DemoEx
      refreshUserInfo(demoEx, tick)
      switch (name) {
        case 'round_prestart': {
          activePlanter = -1
          activePlantBegin = undefined
          activeDefuses.clear()
          pendingPlants.clear()
          break
        }
        case 'smokegrenade_detonate':
        case 'flashbang_detonate':
        case 'hegrenade_detonate':
        case 'decoy_started':
        case 'decoy_detonate': {
          const kind: GrenadeKind = name.startsWith('smoke') ? 'smoke'
            : name.startsWith('flash') ? 'flash'
              : name.startsWith('he') ? 'he' : 'decoy'
          const entId = intOr(ev.entityid, -1)
          const x = round2(num(ev.x) || 0), y = round2(num(ev.y) || 0), z = round2(num(ev.z) || 0)
          const thrower = playerFromEvent(demoEx, ev, 'userid', 'userid_pawn')
          if (name === 'decoy_detonate') {
            const g = grenades.findLast(item => item.kind === 'decoy' && (item.entityId === entId || Math.hypot(item.end[0] - x, item.end[1] - y) < 80))
            if (g) g.expireTick = Math.min(g.expireTick, tick)
            break
          }
          const existing = findGrenade(kind, entId, x, y, tick)
          const life = kind === 'smoke' ? 18 : kind === 'flash' ? 1.5 : kind === 'he' ? 2.2 : 15
          if (existing) {
            existing.detonateTick = tick
            existing.expireTick = tick + Math.round(rate * life)
            existing.end = [x, y, z]
            if (existing.thrower < 0 && thrower >= 0) existing.thrower = thrower
            existing.points.push([tick, x, y, z])
          } else {
            grenades.push({
              id: nextGrenadeId++,
              kind,
              thrower,
              team: teamOfPlayer(thrower),
              entityId: entId,
              throwTick: tick,
              detonateTick: tick,
              expireTick: tick + Math.round(rate * life),
              points: [[tick, x, y, z]],
              bounces: [],
              end: [x, y, z]
            })
          }
          if (kind === 'he' || kind === 'flash') pendingEdge = true
          break
        }
        case 'smokegrenade_expired': {
          const entId = intOr(ev.entityid, -1)
          const x = num(ev.x), y = num(ev.y)
          for (let i = grenades.length - 1; i >= Math.max(0, grenades.length - 40); i--) {
            const g = grenades[i]
            if (g.kind !== 'smoke') continue
            if (g.entityId === entId || (Number.isFinite(x) && Math.hypot(g.end[0] - x, g.end[1] - y) < 80)) {
              g.expireTick = tick
              break
            }
          }
          break
        }
        case 'inferno_startburn': {
          const entId = intOr(ev.entityid, -1)
          const x = round2(num(ev.x) || 0), y = round2(num(ev.y) || 0), z = round2(num(ev.z) || 0)
          const proj = findGrenade('molotov', -1, x, y, tick)
          let thrower = proj?.thrower ?? -1
          let team: 2 | 3 | 0 = proj?.team ?? 0
          if (proj) {
            proj.detonateTick = tick
            proj.expireTick = tick + Math.round(rate * 7.2)
            proj.end = [x, y, z]
            proj.points.push([tick, x, y, z])
          }
          const infEnt = entities(demo, 'CInferno').find(e => e._index === entId)
          if (infEnt && thrower < 0) {
            thrower = playerFromHandle(demoEx, field(infEnt, 'm_hOwnerEntity'))
            team = thrower >= 0 ? teamOfPlayer(thrower) : 0
          }
          const inf: ReplayInferno = {
            id: nextInfernoId++,
            entityId: entId,
            thrower,
            team,
            startTick: tick,
            endTick: tick + Math.round(rate * 7.2),
            origin: [x, y, z],
            samples: [[tick, [[x, y]]]]
          }
          infernos.push(inf)
          infernoByEnt.set(entId, inf)
          pendingEdge = true
          break
        }
        case 'inferno_expire':
        case 'inferno_extinguish': {
          const entId = intOr(ev.entityid, -1)
          const inf = infernoByEnt.get(entId)
          if (inf) inf.endTick = tick
          break
        }
        case 'player_blind': {
          const victim = playerFromEvent(demoEx, ev, 'userid', 'userid_pawn')
          const attacker = playerFromEvent(demoEx, ev, 'attacker', 'attacker_pawn')
          const duration = num(ev.blind_duration)
          if (victim < 0 || !Number.isFinite(duration) || duration <= 0.08) break
          const vTeam = teamOfPlayer(victim), aTeam = attacker >= 0 ? teamOfPlayer(attacker) : 0
          blinds.push({
            tick,
            endTick: tick + Math.round(duration * rate),
            victim,
            attacker,
            duration: round2(duration),
            entityId: intOr(ev.entityid, -1),
            teamAttack: aTeam !== 0 && aTeam === vTeam
          })
          break
        }
        case 'player_hurt': {
          const victim = playerFromEvent(demoEx, ev, 'userid', 'userid_pawn')
          if (victim < 0) break
          const attacker = playerFromEvent(demoEx, ev, 'attacker', 'attacker_pawn')
          const dmgHp = Math.max(0, intOr(ev.dmg_health, 0))
          const dmgArmor = Math.max(0, intOr(ev.dmg_armor, 0))
          const remainingHp = Math.max(0, intOr(ev.health, 0))
          if (dmgHp <= 0 && dmgArmor <= 0) break
          const hitgroup = intOr(ev.hitgroup, 0)
          const rawKey = normalizeWeaponKey(ev.weapon)
          const weapon = rawKey === 'hegrenade' ? 'he' : rawKey === 'smokegrenade' ? 'smoke'
            : rawKey === 'flashbang' ? 'flash' : rawKey === 'incgrenade' ? 'inc' : rawKey
          const vTeam = teamOfPlayer(victim), aTeam = attacker >= 0 ? teamOfPlayer(attacker) : 0
          const teamAttack: 0 | 1 = attacker >= 0 && attacker !== victim && aTeam === vTeam ? 1 : 0
          damages.push([tick, attacker, victim, dmgHp, dmgArmor, remainingHp, hitgroup, weapon, teamAttack])
          if (['he', 'inferno', 'molotov', 'inc', 'smoke', 'flash'].includes(weapon)) {
            pendingEdge = true
          }
          break
        }
        case 'weapon_fire': {
          const shooter = playerFromEvent(demoEx, ev, 'userid', 'userid_pawn')
          const weapon = normalizeWeaponKey(ev.weapon)
          if (shooter >= 0 && weapon && !['knife', 'c4', 'hegrenade', 'he', 'smokegrenade', 'smoke', 'flashbang', 'flash', 'molotov', 'incgrenade', 'inc', 'decoy'].includes(weapon)) {
            shots.push([tick, shooter, weapon])
          }
          break
        }
        case 'bomb_beginplant': {
          activePlanter = playerFromEvent(demoEx, ev, 'userid', 'userid_pawn')
          activePlantBegin = tick
          pendingEdge = true
          break
        }
        case 'bomb_abortplant': {
          activePlanter = -1
          activePlantBegin = undefined
          break
        }
        case 'bomb_planted': {
          const planter = playerFromEvent(demoEx, ev, 'userid', 'userid_pawn')
          const planted = entities(demo, 'CPlantedC4')[0]
          const pos = planted ? xyz(planted) : null
          const planterPawn = [...pawnToPlayer.entries()].find(([, p]) => p === planter)?.[0]
          const fallbackPos = planterPawn !== undefined ? lastPawnPos.get(planterPawn) : undefined
          const finalPos = pos ?? fallbackPos ?? [0, 0, 0]
          const siteNum = planted ? intOr(field(planted, 'm_nBombSite'), -1) : -1
          // Fallback to Dust2-style A/B only if entity is absent; real site comes from CPlantedC4.
          const site: 'A' | 'B' = siteNum === 1 ? 'B' : siteNum === 0 ? 'A' : (finalPos[0] < -400 ? 'B' : 'A')
          const timerLen = planted ? num(field(planted, 'm_flTimerLength')) : NaN
          const timerLength = Number.isFinite(timerLen) && timerLen > 10 && timerLen < 90 ? timerLen : 40
          const plant: ReplayBombPlant = {
            site,
            x: finalPos[0],
            y: finalPos[1],
            z: finalPos[2],
            planter,
            beginTick: activePlantBegin,
            plantTick: tick,
            timerLength,
            blowTick: tick + Math.round(timerLength * rate),
            endTick: tick + Math.round(timerLength * rate),
            outcome: 'round_end',
            defuses: []
          }
          bombPlants.push(plant)
          if (planted) pendingPlants.set(planted._index, plant)
          activePlanter = -1
          activePlantBegin = undefined
          pendingEdge = true
          break
        }
        case 'bomb_begindefuse': {
          const plant = bombPlants.at(-1)
          if (!plant || plant.outcome !== 'round_end') break
          const player = playerFromEvent(demoEx, ev, 'userid', 'userid_pawn')
          const hasKit = Boolean(ev.haskit)
          const length = hasKit ? 5 : 10
          const defuse: ReplayBombDefuse = {
            tick,
            endTick: tick + Math.round(length * rate),
            player,
            hasKit,
            length,
            completed: false
          }
          plant.defuses.push(defuse)
          activeDefuses.set(plant.plantTick, defuse)
          pendingEdge = true
          break
        }
        case 'bomb_abortdefuse': {
          const plant = bombPlants.at(-1)
          if (!plant) break
          const cur = activeDefuses.get(plant.plantTick)
          if (cur) {
            cur.endTick = tick
            activeDefuses.delete(plant.plantTick)
          }
          break
        }
        case 'bomb_defused': {
          const plant = bombPlants.at(-1)
          if (!plant) break
          const player = playerFromEvent(demoEx, ev, 'userid', 'userid_pawn')
          plant.outcome = 'defused'
          plant.defuser = player
          plant.endTick = tick
          const cur = activeDefuses.get(plant.plantTick)
          if (cur) {
            cur.endTick = tick
            cur.completed = true
            if (cur.player < 0) cur.player = player
            activeDefuses.delete(plant.plantTick)
          }
          pendingEdge = true
          break
        }
        case 'bomb_exploded': {
          const plant = bombPlants.at(-1)
          if (!plant) break
          plant.outcome = 'exploded'
          plant.endTick = tick
          plant.blowTick = tick
          const planted = entities(demo, 'CPlantedC4')[0]
          const pos = planted ? xyz(planted) : null
          if (pos) { plant.x = pos[0]; plant.y = pos[1]; plant.z = pos[2] }
          activeDefuses.clear()
          pendingEdge = true
          break
        }
        default:
          break
      }
    }
  }
  return {
    observer,
    finish() {
      if (!populated || !frames.length) throw new Error('录像没有可用的位置数据')
      return {
        frames,
        scores,
        voice,
        equip,
        grenades,
        infernos,
        blinds,
        damages,
        bomb: { states: bombStates, plants: bombPlants },
        shots
      }
    }
  }
}

export async function extractReplay(job: ReplayJob): Promise<ReplayTrace> {
  const rec = makeRecorder(job)
  const { firstTick, lastTick, tickRate } = await parseDemo(job.path, undefined, undefined, rec.observer)
  return { ...rec.finish(), firstTick, lastTick, tickRate }
}
