import type { PlayerInfo, RoundInfo } from './types'

/** Local-only map: original game radar plus its Valve overview transform, expressed at 1024 px. */
export interface ReplayMap {
  image: string
  posX: number
  posY: number
  scale: number
  source: string
}

/** Positions are world units, not heatmap samples. Pawn team changes at halftime. */
export type ReplayPoint = [
  x: number, y: number, z: number, yaw: number, hp: number,
  team: 2 | 3, alive: 0 | 1, area: string
]
export type ReplayFrame = [tick: number, players: (ReplayPoint | null)[]]

/** Compact live equipment snapshot aligned 1-to-1 with ReplayData.frames. */
export type ReplayEquip = [
  armor: number,
  /** bit 0=helmet, 1=defuser, 2=c4, 3=defusing, 4=scoped */
  flags: number,
  money: number,
  active: string,
  items: string[]
]

export const EQUIP_HELMET = 1
export const EQUIP_DEFUSER = 2
export const EQUIP_C4 = 4
export const EQUIP_DEFUSING = 8
export const EQUIP_SCOPED = 16

export type GrenadeKind = 'smoke' | 'flash' | 'he' | 'molotov' | 'inc' | 'decoy'

export interface ReplayGrenade {
  id: number
  kind: GrenadeKind
  /** Index into ReplayData.players, or -1 if thrower could not be resolved. */
  thrower: number
  team: 2 | 3
  entityId: number
  throwTick: number
  detonateTick?: number
  expireTick: number
  points: [tick: number, x: number, y: number, z: number][]
  bounces: [tick: number, x: number, y: number, z: number][]
  end: [x: number, y: number, z: number]
}

export interface ReplayInferno {
  id: number
  entityId: number
  thrower: number
  team: 2 | 3 | 0
  startTick: number
  endTick: number
  origin: [x: number, y: number, z: number]
  /** Real burning cell coordinates from Source 2 CInferno entities. */
  samples: [tick: number, cells: [x: number, y: number][]][]
}

export interface ReplayBlind {
  tick: number
  endTick: number
  victim: number
  attacker: number
  duration: number
  entityId: number
  teamAttack: boolean
}

/** [tick, attacker (-1 if unknown), victim, dmgHp, dmgArmor, remainingHp, hitgroup, weaponKey, teamAttack] */
export type ReplayDamage = [
  tick: number,
  attacker: number,
  victim: number,
  dmgHp: number,
  dmgArmor: number,
  remainingHp: number,
  hitgroup: number,
  weapon: string,
  teamAttack: 0 | 1
]

export interface ReplayBombDefuse {
  tick: number
  endTick: number
  player: number
  hasKit: boolean
  length: number
  completed: boolean
}

export interface ReplayBombPlant {
  site: 'A' | 'B'
  x: number
  y: number
  z: number
  planter: number
  beginTick?: number
  plantTick: number
  timerLength: number
  blowTick: number
  endTick: number
  outcome: 'exploded' | 'defused' | 'round_end'
  defuser?: number
  defuses: ReplayBombDefuse[]
}

export interface ReplayBombTrack {
  /** [tick, carrierPlayerIndex (-1 if dropped/none), x, y, z, state (0=carried,1=dropped,2=planting)] */
  states: [tick: number, carrier: number, x: number, y: number, z: number, state: 0 | 1 | 2][]
  plants: ReplayBombPlant[]
}

/** [tick, shooter, weaponKey] */
export type ReplayShot = [tick: number, shooter: number, weapon: string]

export interface ReplayVoice {
  /** Index into ReplayData.players. No encoded voice data or transcript is embedded. */
  player: number
  startTick: number
  endTick: number
}

export interface ReplayData {
  mapName: string
  tickRate: number
  firstTick: number
  lastTick: number
  map: ReplayMap | null
  players: PlayerInfo[]
  rounds: RoundInfo[]
  frames: ReplayFrame[]
  voice: ReplayVoice[]
  /** Score changes, including side switches. */
  scores: [tick: number, t: number, ct: number][]
  /** Optional extended tactical streams populated by the replay worker. */
  equip?: (ReplayEquip | null)[][]
  grenades?: ReplayGrenade[]
  infernos?: ReplayInferno[]
  blinds?: ReplayBlind[]
  damages?: ReplayDamage[]
  bomb?: ReplayBombTrack
  shots?: ReplayShot[]
}
