import type {
  GrenadeKind,
  ReplayBlind,
  ReplayBombPlant,
  ReplayDamage,
  ReplayData,
  ReplayEquip,
  ReplayFrame,
  ReplayGrenade,
  ReplayInferno,
  ReplayPoint,
  ReplayShot,
  ReplayVoice
} from '@shared/replay'
import type { KillEvent, RoundInfo, VoiceSegment } from '@shared/types'

export const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(value, low))

/** Real CS2 tactical radii in Source 2 world units. */
export const CS2_SMOKE_RADIUS = 144
export const CS2_HE_DAMAGE_RADIUS = 384
export const CS2_HE_HEAVY_RADIUS = 200
export const CS2_HE_LETHAL_RADIUS = 96
export const CS2_C4_BLAST_RADIUS = 1750
export const CS2_C4_LETHAL_RADIUS = 620
export const CS2_C4_HEAVY_RADIUS = 1120

/** The last sample at/before tick; kills have an exact sample of their own. */
export function atTick(rows: [number, ...unknown[]][], tick: number) {
  let a = 0, b = rows.length
  while (a < b) {
    const mid = (a + b) >>> 1
    if (rows[mid][0] <= tick) a = mid + 1
    else b = mid
  }
  return a - 1
}

/** Interpolate aim and position only, never HP, teams, respawns or long gaps. */
export function sample(frames: ReplayFrame[], tick: number, index: number, rate: number) {
  if (index < 0) return []
  const [time, players] = frames[index]
  const next = frames[index + 1]
  if (!next || time === tick || next[0] - time > rate / 2) return players
  const mix = (tick - time) / (next[0] - time)
  return players.map((p, i): ReplayPoint | null => {
    const q = next[1][i]
    if (!p || !q || !p[6] || q[5] !== p[5] || Math.hypot(q[0] - p[0], q[1] - p[1]) > 175) return p
    const yaw = ((q[3] - p[3] + 540) % 360) - 180
    return [
      p[0] + (q[0] - p[0]) * mix,
      p[1] + (q[1] - p[1]) * mix,
      p[2],
      p[3] + yaw * mix,
      p[4], p[5], p[6], p[7]
    ]
  })
}

export function sampleEquip(data: ReplayData, index: number): (ReplayEquip | null)[] {
  if (!data.equip || index < 0) return []
  return data.equip[index] ?? []
}

function identity(data: ReplayData, id: string | undefined, name: string | undefined) {
  if (id && id !== '0') {
    const i = data.players.findIndex(p => p.steamId === id)
    if (i >= 0) return i
  }
  if (!name) return -1
  const i = data.players.findIndex(p => p.name === name)
  return data.players.some((p, j) => j !== i && p.name === name) ? -1 : i
}

export type Shot = KillEvent & { from: number; to: number }
export type Speech = ReplayVoice & { segment?: VoiceSegment }

export type FeedItem =
  | { kind: 'kill'; tick: number; data: Shot }
  | { kind: 'grenade'; tick: number; data: ReplayGrenade; blindCount: number; blindSec: number; dmgHp: number; hitCount: number }
  | { kind: 'inferno'; tick: number; data: ReplayInferno; dmgHp: number; hitCount: number }
  | { kind: 'bomb'; tick: number; sub: 'plant' | 'defuse_start' | 'defused' | 'exploded'; plant: ReplayBombPlant; player: number }

export interface RoundEvents {
  kills: Shot[]
  speech: Speech[]
  grenades: ReplayGrenade[]
  infernos: ReplayInferno[]
  blinds: ReplayBlind[]
  damages: ReplayDamage[]
  shots: ReplayShot[]
  bombStates: [tick: number, carrier: number, x: number, y: number, z: number, state: 0 | 1 | 2][]
  plants: ReplayBombPlant[]
  feed: FeedItem[]
  marks: number[]
  summary: {
    smokes: number
    flashes: number
    blindCount: number
    blindSec: number
    hes: number
    heDmg: number
    fires: number
    fireDmg: number
    plants: number
  }
}

export function getEvents(data: ReplayData, round: RoundInfo, voice: VoiceSegment[]): RoundEvents {
  const { startTick, endTick } = round
  const kills: Shot[] = round.kills.map(k => ({
    ...k,
    from: identity(data, k.attackerSteamId, k.attackerName),
    to: identity(data, k.victimSteamId, k.victimName)
  })).filter(k => !(k.from >= 0 && k.from === k.to && (!k.weapon || k.weapon === '—')))
    .sort((a, b) => a.tick - b.tick)

  const segments: Speech[] = []
  for (const segment of voice) {
    if (segment.endTick <= startTick || segment.tick >= endTick) continue
    const player = identity(data, segment.steamId, segment.playerName)
    if (player >= 0) segments.push({ player, startTick: segment.tick, endTick: segment.endTick, segment })
  }
  const packets = data.voice.filter(v => v.endTick > startTick && v.startTick < endTick && data.players[v.player] &&
    !segments.some(s => s.player === v.player && s.startTick < v.endTick && s.endTick > v.startTick))
  const speech: Speech[] = [...segments, ...packets].sort((a, b) => a.startTick - b.startTick)

  const grenades = (data.grenades ?? []).filter(g => g.throwTick >= startTick - data.tickRate && g.throwTick <= endTick)
  const infernos = (data.infernos ?? []).filter(f => f.startTick >= startTick && f.startTick <= endTick)
  const blinds = (data.blinds ?? []).filter(b => b.tick >= startTick && b.tick <= endTick)
  const damages = (data.damages ?? []).filter(d => d[0] >= startTick && d[0] <= endTick)
  const shots = (data.shots ?? []).filter(s => s[0] >= startTick && s[0] <= endTick)
  const bombStates = (data.bomb?.states ?? []).filter(s => s[0] >= startTick && s[0] <= endTick)
  const plants = (data.bomb?.plants ?? []).filter(p => p.plantTick >= startTick && p.plantTick <= endTick)

  // Compute grenade effectiveness metrics once per round
  const feed: FeedItem[] = []
  for (const k of kills) feed.push({ kind: 'kill', tick: k.tick, data: k })
  let heDmgTotal = 0, blindSecTotal = 0, fireDmgTotal = 0
  for (const g of grenades) {
    const det = g.detonateTick ?? g.throwTick
    let blindCount = 0, blindSec = 0, dmgHp = 0, hitCount = 0
    if (g.kind === 'flash') {
      const matched = blinds.filter(b => b.entityId === g.entityId && Math.abs(b.tick - det) <= data.tickRate)
      blindCount = matched.filter(b => !b.teamAttack).length
      blindSec = Math.round(matched.filter(b => !b.teamAttack).reduce((s, b) => s + b.duration, 0) * 10) / 10
      blindSecTotal += blindSec
    } else if (g.kind === 'he') {
      const hits = damages.filter(d => d[7] === 'he' && Math.abs(d[0] - det) <= Math.round(data.tickRate * 0.4) && (g.thrower < 0 || d[1] === g.thrower))
      dmgHp = hits.reduce((s, d) => s + d[3], 0)
      hitCount = new Set(hits.map(d => d[2])).size
      heDmgTotal += dmgHp
    }
    feed.push({ kind: 'grenade', tick: det, data: g, blindCount, blindSec, dmgHp, hitCount })
  }
  for (const inf of infernos) {
    const hits = damages.filter(d => (d[7] === 'inferno' || d[7] === 'molotov' || d[7] === 'inc') &&
      d[0] >= inf.startTick && d[0] <= inf.endTick + Math.round(data.tickRate * 0.5) &&
      (inf.thrower < 0 || d[1] === inf.thrower))
    const dmgHp = hits.reduce((s, d) => s + d[3], 0)
    const hitCount = new Set(hits.map(d => d[2])).size
    fireDmgTotal += dmgHp
    feed.push({ kind: 'inferno', tick: inf.startTick, data: inf, dmgHp, hitCount })
  }
  for (const plant of plants) {
    feed.push({ kind: 'bomb', tick: plant.plantTick, sub: 'plant', plant, player: plant.planter })
    for (const def of plant.defuses) {
      if (!def.completed) feed.push({ kind: 'bomb', tick: def.tick, sub: 'defuse_start', plant, player: def.player })
    }
    if (plant.outcome === 'defused') {
      feed.push({ kind: 'bomb', tick: plant.endTick, sub: 'defused', plant, player: plant.defuser ?? -1 })
    } else if (plant.outcome === 'exploded') {
      feed.push({ kind: 'bomb', tick: plant.endTick, sub: 'exploded', plant, player: plant.planter })
    }
  }
  feed.sort((a, b) => a.tick - b.tick)

  const marks = [...new Set([
    ...kills.map(k => k.tick),
    ...speech.map(v => v.startTick),
    ...plants.flatMap(p => [p.plantTick, p.endTick])
  ])].sort((a, b) => a - b)

  const summary = {
    smokes: grenades.filter(g => g.kind === 'smoke').length,
    flashes: grenades.filter(g => g.kind === 'flash').length,
    blindCount: blinds.filter(b => !b.teamAttack).length,
    blindSec: Math.round(blindSecTotal * 10) / 10,
    hes: grenades.filter(g => g.kind === 'he').length,
    heDmg: heDmgTotal,
    fires: infernos.length,
    fireDmg: fireDmgTotal,
    plants: plants.length
  }

  return { kills, speech, grenades, infernos, blinds, damages, shots, bombStates, plants, feed, marks, summary }
}

/** Active blind remaining seconds per player index at tick. */
export function activeBlindsAt(blinds: ReplayBlind[], tick: number, rate: number) {
  const map = new Map<number, { rem: number; total: number; attacker: number; teamAttack: boolean; startTick: number }>()
  for (const b of blinds) {
    if (tick < b.tick || tick >= b.endTick) continue
    const rem = (b.endTick - tick) / rate
    const prev = map.get(b.victim)
    if (!prev || rem > prev.rem) {
      map.set(b.victim, { rem, total: b.duration, attacker: b.attacker, teamAttack: b.teamAttack, startTick: b.tick })
    }
  }
  return map
}

/** Active burning state per player index (took inferno/molotov damage within last 0.8s). */
export function activeBurnsAt(damages: ReplayDamage[], tick: number, rate: number) {
  const map = new Map<number, { lastTick: number; totalDmg: number }>()
  const recentWindow = Math.round(rate * 0.85)
  const accumWindow = Math.round(rate * 2.5)
  for (const d of damages) {
    if (d[0] > tick || tick - d[0] > accumWindow) continue
    if (d[7] !== 'inferno' && d[7] !== 'molotov' && d[7] !== 'inc') continue
    const prev = map.get(d[2])
    if (prev) {
      prev.totalDmg += d[3]
      prev.lastTick = Math.max(prev.lastTick, d[0])
    } else {
      map.set(d[2], { lastTick: d[0], totalDmg: d[3] })
    }
  }
  for (const [k, v] of map) {
    if (tick - v.lastTick > recentWindow) map.delete(k)
  }
  return map
}

/** Interpolate a projectile's position along its sampled trajectory points. */
export function grenadePosAt(g: ReplayGrenade, tick: number): [number, number, number] {
  const pts = g.points
  if (!pts.length) return g.end
  if (tick <= pts[0][0]) return [pts[0][1], pts[0][2], pts[0][3]]
  if (g.detonateTick !== undefined && tick >= g.detonateTick) return g.end
  for (let i = pts.length - 1; i >= 0; i--) {
    if (pts[i][0] <= tick) {
      const a = pts[i], b = pts[i + 1]
      if (!b || b[0] <= a[0]) return [a[1], a[2], a[3]]
      const u = clamp((tick - a[0]) / (b[0] - a[0]), 0, 1)
      return [a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u, a[3] + (b[3] - a[3]) * u]
    }
  }
  return g.end
}

/** Latest real CInferno burning cells snapshot at tick. */
export function infernoCellsAt(inf: ReplayInferno, tick: number): [number, number][] {
  const samples = inf.samples
  if (!samples.length) return [[inf.origin[0], inf.origin[1]]]
  for (let i = samples.length - 1; i >= 0; i--) {
    if (samples[i][0] <= tick) return samples[i][1]
  }
  return samples[0][1]
}

export function isGrenadeKind(v: string): v is GrenadeKind {
  return v === 'smoke' || v === 'flash' || v === 'he' || v === 'molotov' || v === 'inc' || v === 'decoy'
}

export interface C4BannerState {
  phase: 'active' | 'defused' | 'exploded'
  remSec: number
  defusing: boolean
}

/** Resolve bottom-left C4 banner status strictly at the current playback tick (never spoil outcome early). */
export function c4BannerState(plant: ReplayBombPlant, tick: number, tickRate: number): C4BannerState {
  const resolved = tick >= plant.endTick
  if (resolved && plant.outcome === 'exploded') {
    return { phase: 'exploded', remSec: 0, defusing: false }
  }
  if (resolved && plant.outcome === 'defused') {
    return { phase: 'defused', remSec: 0, defusing: false }
  }
  const remSec = Math.max(0, (plant.blowTick - tick) / tickRate)
  const defusing = !resolved && plant.defuses.some(d => tick >= d.tick && tick < d.endTick)
  return { phase: 'active', remSec, defusing }
}
