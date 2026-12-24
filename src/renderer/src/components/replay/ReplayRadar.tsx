import { useLayoutEffect, useRef, useState } from 'react'
import { AudioLines, Crosshair, Flame, LocateFixed, MapPinOff, Maximize2, Minus, Plus, Route, Shield, Sparkles } from 'lucide-react'
import {
  EQUIP_C4,
  EQUIP_DEFUSING,
  EQUIP_SCOPED,
  type ReplayBlind,
  type ReplayBombPlant,
  type ReplayDamage,
  type ReplayData,
  type ReplayEquip,
  type ReplayGrenade,
  type ReplayInferno,
  type ReplayPoint,
  type ReplayShot
} from '@shared/replay'
import { useT } from '@/i18n'
import { formatMapName } from '@/utils/format'
import { GRENADE_COLOR, GRENADE_LABEL_EN, GRENADE_LABEL_ZH, IcC4, IcKit } from './ReplayIcons'
import {
  CS2_C4_BLAST_RADIUS,
  CS2_C4_HEAVY_RADIUS,
  CS2_C4_LETHAL_RADIUS,
  CS2_HE_DAMAGE_RADIUS,
  CS2_HE_HEAVY_RADIUS,
  CS2_HE_LETHAL_RADIUS,
  CS2_SMOKE_RADIUS,
  activeBlindsAt,
  activeBurnsAt,
  atTick,
  c4BannerState,
  clamp,
  grenadePosAt,
  infernoCellsAt,
  type Shot,
  type Speech
} from './replayModel'

export interface RadarLayers {
  trail: boolean
  utility: boolean
  damage: boolean
  shots: boolean
}

interface RadarProps {
  data: ReplayData
  index: number
  tick: number
  roundStart: number
  points: (ReplayPoint | null)[]
  equip: (ReplayEquip | null)[]
  kills: Shot[]
  talking: Speech[]
  grenades: ReplayGrenade[]
  infernos: ReplayInferno[]
  blinds: ReplayBlind[]
  damages: ReplayDamage[]
  shots: ReplayShot[]
  bombStates: [tick: number, carrier: number, x: number, y: number, z: number, state: 0 | 1 | 2][]
  plants: ReplayBombPlant[]
  target: number
  follow: (i: number) => void
  zoom: number
  setZoom: (value: number) => void
  layers: RadarLayers
  setLayers: (next: RadarLayers) => void
  retry: () => void
}

const tone = (p: ReplayPoint) => p[5] === 2 ? '#ffbd50' : '#66c9ff'
const teamColor = (team: number) => team === 2 ? '#ffbd50' : '#66c9ff'

interface HoverInfo {
  x: number
  y: number
  title: string
  meta: string
  accent: string
}

export function ReplayRadar(props: RadarProps) {
  const {
    data, index, tick, roundStart, points, equip, kills, talking,
    grenades, infernos, blinds, damages, shots, bombStates, plants,
    target, follow, zoom, setZoom, layers, setLayers, retry
  } = props
  const { t, tf, lang } = useT()
  const area = useRef<HTMLDivElement>(null)
  const [size, resize] = useState({ width: 1, height: 1 })
  const [badImage, setBadImage] = useState(false)
  const [pan, setPan] = useState([512, 512])
  const [hover, setHover] = useState<HoverInfo | null>(null)
  const drag = useRef<number[] | null>(null)
  const { map, players, frames, tickRate } = data

  useLayoutEffect(() => {
    const observer = new ResizeObserver(entries => {
      const { width, height } = entries[0].contentRect
      resize({ width, height })
    })
    observer.observe(area.current!)
    return () => observer.disconnect()
  }, [])

  if (!map || badImage || !(map.scale > 0)) return <div className="rp-missing" ref={area}>
    <MapPinOff size={32} /><strong>{t('replay.noMap')}</strong><span>{t('replay.noMapNote')}</span>
    <button onClick={retry}>{t('replay.retry')}</button>
  </div>

  const { width, height } = size
  const unit = Math.max(.001, (Math.min(width, height) - 22) * zoom / 1024)
  const worldToUnit = (r: number) => r / map.scale * unit

  // Micro-shake on C4 detonation
  const explodingPlant = plants.find(p => p.outcome === 'exploded' && tick >= p.endTick && tick - p.endTick < tickRate * 1.1)
  const shakeAge = explodingPlant ? (tick - explodingPlant.endTick) / tickRate : 0
  const shakeAmp = explodingPlant ? Math.max(0, (1 - shakeAge / 0.85)) * 7 : 0
  const shakeX = shakeAmp ? Math.sin(tick * 2.7) * shakeAmp : 0
  const shakeY = shakeAmp ? Math.cos(tick * 3.4) * shakeAmp : 0

  const mxW = (wx: number) => (wx - map.posX) / map.scale
  const myW = (wy: number) => (map.posY - wy) / map.scale
  const mx = (p: ReplayPoint) => mxW(p[0])
  const my = (p: ReplayPoint) => myW(p[1])
  const camera = (dim: number, focus: number) => {
    const half = dim / (unit * 2)
    return half >= 512 ? 512 : clamp(focus, half - 12, 1036 - half)
  }
  const selected = points[target]
  const cx = camera(width, selected ? mx(selected) : pan[0])
  const cy = camera(height, selected ? my(selected) : pan[1])
  const left = width / 2 - cx * unit + shakeX
  const top = height / 2 - cy * unit + shakeY
  const sx = (wx: number) => mxW(wx) * unit + left
  const sy = (wy: number) => myW(wy) * unit + top
  const x = (p: ReplayPoint) => sx(p[0])
  const y = (p: ReplayPoint) => sy(p[1])

  function overview() {
    follow(-1); setZoom(1); setPan([512, 512])
  }
  function adjust(step: number) {
    if (zoom + step <= 1) overview()
    else setZoom(clamp(zoom + step, 1, 4))
  }
  function path(p: ReplayPoint, i: number) {
    const start = Math.max(roundStart, tick - tickRate * 3)
    const coords = [[x(p), y(p)]]
    let prev = p
    for (let n = index; n >= 0 && frames[n][0] >= start; n--) {
      const q = frames[n][1][i]
      if (!q || !q[6] || q[5] !== p[5] || Math.hypot(q[0] - prev[0], q[1] - prev[1]) > 175) break
      coords.push([x(q), y(q)]); prev = q
    }
    return coords.join(' ')
  }

  const visibleKills = kills.filter(k => k.tick <= tick && tick - k.tick < tickRate * 2.3)
  const blindsNow = activeBlindsAt(blinds, tick, tickRate)
  const burnsNow = activeBurnsAt(damages, tick, tickRate)
  const gNames = lang === 'en' ? GRENADE_LABEL_EN : GRENADE_LABEL_ZH

  // Utility slices visible at current tick
  const visGrenades = layers.utility
    ? grenades.filter(g => tick >= g.throwTick && tick <= g.expireTick + Math.round(tickRate * (g.kind === 'he' ? 0.6 : g.kind === 'flash' ? 0.35 : 0.4)))
    : []
  const visInfernos = layers.utility
    ? infernos.filter(inf => tick >= inf.startTick && tick <= inf.endTick + Math.round(tickRate * 0.45))
    : []
  const recentBlinds = layers.utility
    ? blinds.filter(b => tick >= b.tick && tick - b.tick < tickRate * 1.15)
    : []
  const recentDamages = layers.damage
    ? damages.filter(d => tick >= d[0] && tick - d[0] < tickRate * 1.45)
    : []
  const recentShots = layers.shots
    ? shots.filter(s => tick >= s[0] && tick - s[0] < tickRate * 0.18)
    : []

  // Group simultaneous damages on same victim slightly staggered so numbers don't overlap
  const damageSlots = new Map<number, number>()
  const dmgItems = recentDamages.map((d, i) => {
    const slot = damageSlots.get(d[2]) ?? 0
    damageSlots.set(d[2], slot + 1)
    return { d, i, slot }
  })

  // Bomb live state
  const activePlant = plants.find(p => tick >= p.plantTick && tick <= p.endTick + tickRate * 4.5)
  const bombSample = !activePlant && bombStates.length
    ? (() => {
        for (let i = bombStates.length - 1; i >= 0; i--) {
          if (bombStates[i][0] <= tick) return bombStates[i]
        }
        return null
      })()
    : null

  const playerName = (i: number) => i >= 0 && players[i] ? players[i].name : '?'
  const grenadeTooltip = (g: ReplayGrenade, px: number, py: number): HoverInfo => {
    const det = g.detonateTick ?? g.throwTick
    const metaParts: string[] = [playerName(g.thrower)]
    if (g.bounces.length) metaParts.push(tf('replay.bounces', { n: g.bounces.length }))
    if (g.kind === 'flash') {
      const hits = blinds.filter(b => b.entityId === g.entityId && Math.abs(b.tick - det) <= tickRate && !b.teamAttack)
      if (hits.length) {
        const sec = hits.reduce((s, b) => s + b.duration, 0).toFixed(1)
        metaParts.push(tf('replay.blindStat', { n: hits.length, s: sec }))
      }
    } else if (g.kind === 'he') {
      const hits = damages.filter(d => d[7] === 'he' && Math.abs(d[0] - det) <= Math.round(tickRate * 0.4) && (g.thrower < 0 || d[1] === g.thrower))
      if (hits.length) {
        metaParts.push(`-${hits.reduce((s, d) => s + d[3], 0)} HP (${new Set(hits.map(d => d[2])).size})`)
      }
    }
    return { x: px, y: py, title: gNames[g.kind], meta: metaParts.join(' · '), accent: GRENADE_COLOR[g.kind] }
  }

  // Choose a free label slot without ever moving a player's actual radar point.
  const occupied = points.flatMap(p => p?.[6] ? [{ cx: x(p), cy: y(p), w: 24 }] : [])
  function place(p: ReplayPoint, w: number) {
    const margin = w / 2 + 5
    for (const dy of [-31, 32, -58, 59, -85, 86]) {
      const ly = y(p) + dy
      if (ly < 13 || ly > height - 13) continue
      for (const shift of [0, -w * .65, w * .65, -w * 1.25, w * 1.25]) {
        const lx = clamp(x(p) + shift, margin, width - margin)
        if (occupied.some(box => Math.abs(box.cy - ly) < 25 && Math.abs(box.cx - lx) < (w + box.w) / 2 + 4)) continue
        occupied.push({ cx: lx, cy: ly, w })
        return [lx - x(p), dy]
      }
    }
    return null
  }

  const priority = (i: number) => i === target ? 3 : visibleKills.some(k => k.to === i) ? 2 : (blindsNow.has(i) || burnsNow.has(i)) ? 1 : 0
  const markers = points.map((p, i) => ({ p, i })).sort((a, b) => priority(b.i) - priority(a.i))
  const speaker = talking.find(v => v.segment?.text) ?? talking[0]
  const label = tf('replay.mapLabel', { map: formatMapName(data.mapName) })

  const toggleLayer = (key: keyof RadarLayers) => setLayers({ ...layers, [key]: !layers[key] })

  return <div className="rp-map" ref={area} onPointerLeave={() => setHover(null)}>
    <img draggable={false} className="rp-radar" src={map.image} alt="" onError={() => setBadImage(true)}
      style={{ width: 1024 * unit, height: 1024 * unit, transform: 'translate(' + left + 'px,' + top + 'px)' }} />
    <svg className="rp-field" aria-label={label} role="img"
      onWheel={e => adjust(clamp(-e.deltaY * (e.deltaMode ? .08 : .0025), -.25, .25))}
      style={{ cursor: zoom > 1 ? 'grab' : undefined }}
      onPointerDown={e => {
        if (zoom <= 1 || e.button !== 0) return
        e.currentTarget.setPointerCapture(e.pointerId); drag.current = [e.clientX, e.clientY, cx, cy]
      }} onPointerMove={e => {
        if (!drag.current) return
        const [sx0, sy0, ox, oy] = drag.current
        follow(-1); setPan([camera(width, ox + (sx0 - e.clientX) / unit), camera(height, oy + (sy0 - e.clientY) / unit)])
      }} onLostPointerCapture={() => { drag.current = null }} onDoubleClick={overview}>
      <title>{label}</title>
      <defs>
        {[2, 3].map(team => <linearGradient id={'rp-fov-' + team} key={team}>
          <stop stopColor={team === 2 ? '#ffb931' : '#4ab9ff'} stopOpacity="0.62" />
          <stop offset="1" stopColor={team === 2 ? '#ffb931' : '#4ab9ff'} stopOpacity="0" />
        </linearGradient>)}
        <radialGradient id="rp-smoke-grad" cx="46%" cy="44%" r="54%">
          <stop offset="0%" stopColor="#d8e4ec" stopOpacity="0.82" />
          <stop offset="68%" stopColor="#9db2c0" stopOpacity="0.62" />
          <stop offset="100%" stopColor="#697d8a" stopOpacity="0.08" />
        </radialGradient>
        <radialGradient id="rp-fire-grad" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#fff2a6" stopOpacity="0.92" />
          <stop offset="38%" stopColor="#ff7b24" stopOpacity="0.78" />
          <stop offset="76%" stopColor="#e63512" stopOpacity="0.45" />
          <stop offset="100%" stopColor="#b01200" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="rp-he-grad" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#fff7cf" stopOpacity="0.9" />
          <stop offset="35%" stopColor="#ff8b2e" stopOpacity="0.55" />
          <stop offset="75%" stopColor="#ff4c1f" stopOpacity="0.22" />
          <stop offset="100%" stopColor="#ff3b14" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="rp-flash-grad" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="1" />
          <stop offset="40%" stopColor="#fff7c4" stopOpacity="0.72" />
          <stop offset="100%" stopColor="#d8f2ff" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="rp-c4-grad" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#fff8d6" stopOpacity="0.95" />
          <stop offset="22%" stopColor="#ffae2b" stopOpacity="0.68" />
          <stop offset="56%" stopColor="#ff4818" stopOpacity="0.34" />
          <stop offset="100%" stopColor="#ff2200" stopOpacity="0" />
        </radialGradient>
      </defs>

      {/* Layer 1: Active Smokes (under players so tactical sightlines stay clear) */}
      {visGrenades.filter(g => g.kind === 'smoke' && g.detonateTick !== undefined && tick >= g.detonateTick).map(g => {
        const det = g.detonateTick!
        const age = (tick - det) / tickRate
        const rem = Math.max(0, (g.expireTick - tick) / tickRate)
        const total = Math.max(1, (g.expireTick - det) / tickRate)
        const bloom = clamp(age / 0.55, 0.25, 1)
        const fade = rem < 2.2 ? clamp(rem / 2.2, 0, 1) : 1
        const r = worldToUnit(CS2_SMOKE_RADIUS) * (0.65 + 0.35 * bloom) * (rem < 1.2 ? 0.78 + 0.22 * (rem / 1.2) : 1)
        const px = sx(g.end[0]), py = sy(g.end[1])
        const circ = 2 * Math.PI * (r + 2)
        return <g key={'sm-' + g.id} className="rp-util-hit" opacity={fade}
          onPointerEnter={() => setHover(grenadeTooltip(g, px, py))}
          onPointerMove={() => setHover(grenadeTooltip(g, px, py))}
          onPointerLeave={() => setHover(null)}>
          <circle cx={px} cy={py} r={r} fill="url(#rp-smoke-grad)" />
          <circle cx={px - r * 0.28} cy={py - r * 0.22} r={r * 0.56} fill="#dce8f0" opacity="0.28" />
          <circle cx={px + r * 0.24} cy={py + r * 0.16} r={r * 0.52} fill="#b5c7d4" opacity="0.25" />
          <circle cx={px} cy={py} r={r} fill="none" stroke={teamColor(g.team)} strokeOpacity="0.45" strokeWidth="1.4" strokeDasharray="5 4" />
          <circle cx={px} cy={py} r={r + 2} fill="none" stroke="#eef7ff" strokeOpacity="0.65" strokeWidth="2.2"
            strokeDasharray={circ} strokeDashoffset={circ * (1 - clamp(rem / total, 0, 1))}
            transform={`rotate(-90 ${px} ${py})`} />
          {r >= 16 && <text x={px} y={py + 4} textAnchor="middle" className="rp-util-timer">{rem.toFixed(0)}s</text>}
        </g>
      })}

      {/* Layer 2: Real CInferno spreading fire blobs */}
      {visInfernos.map(inf => {
        const cells = infernoCellsAt(inf, tick)
        const rem = Math.max(0, (inf.endTick - tick) / tickRate)
        const total = Math.max(1, (inf.endTick - inf.startTick) / tickRate)
        const fade = rem < 0.7 ? clamp(rem / 0.7, 0, 1) : 1
        const cellR = Math.max(7, worldToUnit(68))
        const ox = sx(inf.origin[0]), oy = sy(inf.origin[1])
        const pulse = 0.92 + 0.08 * Math.sin(tick * 0.35 + inf.id)
        const fireDmg = damages
          .filter(d => (d[7] === 'inferno' || d[7] === 'molotov' || d[7] === 'inc') &&
            d[0] >= inf.startTick && d[0] <= inf.endTick + Math.round(tickRate * 0.5) &&
            (inf.thrower < 0 || d[1] === inf.thrower))
          .reduce((s, d) => s + d[3], 0)
        return <g key={'inf-' + inf.id} className="rp-util-hit" opacity={fade}
          onPointerEnter={() => setHover({
            x: ox, y: oy,
            title: lang === 'en' ? 'Fire' : '燃烧区',
            meta: `${playerName(inf.thrower)} · ${rem.toFixed(1)}s${fireDmg ? ` · -${fireDmg} HP` : ''}`,
            accent: '#ff6430'
          })}
          onPointerLeave={() => setHover(null)}>
          {cells.map(([cxW, cyW], k) => {
            const cpx = sx(cxW), cpy = sy(cyW)
            return <g key={k}>
              <circle cx={cpx} cy={cpy} r={cellR * 1.18 * pulse} fill="url(#rp-fire-grad)" />
              <circle cx={cpx} cy={cpy} r={cellR * 0.42} fill="#ffe066" opacity="0.52" />
            </g>
          })}
          <circle cx={ox} cy={oy} r={Math.max(10, cellR * 0.85)} fill="none" stroke="#ff9552" strokeOpacity="0.65" strokeWidth="1.5"
            strokeDasharray="4 3" />
          <text x={ox} y={oy + 3.5} textAnchor="middle" className="rp-util-timer rp-fire-timer">{rem.toFixed(1)}</text>
          <title>{playerName(inf.thrower)} · {total.toFixed(1)}s</title>
        </g>
      })}

      {/* Layer 3: C4 Blast Shockwave (when exploded) */}
      {activePlant && activePlant.outcome === 'exploded' && tick >= activePlant.endTick && (() => {
        const age = (tick - activePlant.endTick) / tickRate
        const bx = sx(activePlant.x), by = sy(activePlant.y)
        const expand = clamp(age / 0.9, 0, 1)
        const easeOut = 1 - Math.pow(1 - expand, 3)
        const blastR = worldToUnit(CS2_C4_BLAST_RADIUS)
        const heavyR = worldToUnit(CS2_C4_HEAVY_RADIUS)
        const lethalR = worldToUnit(CS2_C4_LETHAL_RADIUS)
        const waveR = blastR * easeOut
        const fade = clamp(1 - (age - 1.4) / 3.0, 0, 1)
        return <g className="rp-c4-blast" opacity={fade} pointerEvents="none">
          <circle cx={bx} cy={by} r={Math.max(4, waveR)} fill="url(#rp-c4-grad)" />
          <circle cx={bx} cy={by} r={blastR} fill="none" stroke="#ff9e4a" strokeOpacity="0.48" strokeWidth="1.6" strokeDasharray="8 6" />
          <circle cx={bx} cy={by} r={heavyR} fill="none" stroke="#ff6c2b" strokeOpacity="0.58" strokeWidth="1.8" strokeDasharray="5 4" />
          <circle cx={bx} cy={by} r={lethalR} fill="#ff3a14" fillOpacity="0.14" stroke="#ff4526" strokeOpacity="0.82" strokeWidth="2" />
          <circle cx={bx} cy={by} r={Math.max(4, waveR)} fill="none" stroke="#fff0b5" strokeOpacity={Math.max(0, 1 - expand * 0.9)} strokeWidth={Math.max(1.5, 6 * (1 - expand))} />
          <circle cx={bx} cy={by} r={Math.max(2, waveR * 0.62)} fill="none" stroke="#ff7a2b" strokeOpacity={Math.max(0, 0.85 - expand * 0.8)} strokeWidth="3" />
          {zoom >= 0.9 && <>
            <text x={bx} y={by - lethalR - 5} textAnchor="middle" className="rp-ring-tag">{t('replay.c4Lethal')}</text>
            <text x={bx} y={by - blastR - 5} textAnchor="middle" className="rp-ring-tag">{t('replay.c4Blast')}</text>
          </>}
        </g>
      })()}

      {/* Layer 4: Grenade flight trajectories, bounce dots, and airborne icons */}
      {visGrenades.map(g => {
        const det = g.detonateTick
        const inFlight = det === undefined || tick < det
        const fade = inFlight ? 1 : clamp(1 - (tick - det) / (tickRate * (g.kind === 'he' ? 2.2 : g.kind === 'flash' ? 1.4 : 4.5)), 0, g.kind === 'smoke' ? 0.25 : 0)
        const visiblePts = g.points.filter(pt => pt[0] <= tick)
        if (!visiblePts.length && !inFlight) return null
        const cur = grenadePosAt(g, tick)
        const cpx = sx(cur[0]), cpy = sy(cur[1])
        const col = GRENADE_COLOR[g.kind]
        const poly = [...visiblePts.map(pt => `${sx(pt[1])},${sy(pt[2])}`), ...(inFlight ? [`${cpx},${cpy}`] : [])].join(' ')
        return <g key={'gr-' + g.id} opacity={fade}>
          {fade > 0.05 && visiblePts.length >= 1 && <polyline points={poly} fill="none" stroke={col}
            strokeWidth={inFlight ? 2.2 : 1.5} strokeDasharray={inFlight ? '4 3' : '2 4'} opacity={inFlight ? 0.9 : 0.55} />}
          {fade > 0.08 && g.bounces.filter(b => b[0] <= tick).map((b, k) => (
            <circle key={k} cx={sx(b[1])} cy={sy(b[2])} r={2.8} fill={col} stroke="#0b1318" strokeWidth="1" />
          ))}
          {inFlight && <g className="rp-util-hit" transform={`translate(${cpx} ${cpy})`}
            onPointerEnter={() => setHover(grenadeTooltip(g, cpx, cpy))}
            onPointerLeave={() => setHover(null)}>
            <circle r="7.5" fill="#09121a" fillOpacity=".92" stroke={col} strokeWidth="2" />
            <circle r="2.6" fill={col} />
          </g>}
        </g>
      })}

      {/* Layer 5: HE Explosion Blast Radius + Splash Links */}
      {visGrenades.filter(g => g.kind === 'he' && g.detonateTick !== undefined && tick >= g.detonateTick && tick - g.detonateTick < tickRate * 2.2).map(g => {
        const det = g.detonateTick!
        const age = (tick - det) / tickRate
        const fade = clamp(1 - age / 2.2, 0, 1)
        const expand = clamp(age / 0.28, 0.15, 1)
        const px = sx(g.end[0]), py = sy(g.end[1])
        const outerR = worldToUnit(CS2_HE_DAMAGE_RADIUS)
        const heavyR = worldToUnit(CS2_HE_HEAVY_RADIUS)
        const lethalR = worldToUnit(CS2_HE_LETHAL_RADIUS)
        const hits = damages.filter(d => d[7] === 'he' && Math.abs(d[0] - det) <= Math.round(tickRate * 0.45) && (g.thrower < 0 || d[1] === g.thrower))
        return <g key={'he-' + g.id} className="rp-util-hit" opacity={fade}
          onPointerEnter={() => setHover(grenadeTooltip(g, px, py))}
          onPointerLeave={() => setHover(null)}>
          <circle cx={px} cy={py} r={outerR * Math.min(1, 0.45 + 0.55 * expand)} fill="url(#rp-he-grad)" />
          <circle cx={px} cy={py} r={outerR} fill="none" stroke="#ff9642" strokeOpacity="0.82" strokeWidth="1.9" strokeDasharray="6 4" />
          <circle cx={px} cy={py} r={heavyR} fill="none" stroke="#ff6629" strokeOpacity="0.7" strokeWidth="1.4" strokeDasharray="3 3" />
          <circle cx={px} cy={py} r={lethalR} fill="#ff4e22" fillOpacity="0.28" stroke="#ffd4a8" strokeOpacity="0.82" strokeWidth="1.6" />
          <circle cx={px} cy={py} r={outerR * expand} fill="none" stroke="#ffe5b5" strokeOpacity={Math.max(0, 0.92 - age * 1.4)} strokeWidth={Math.max(1.4, 4.2 * (1 - expand))} />
          {hits.map((h, k) => {
            const edge = frames[atTick(frames, h[0])]?.[1]
            const vPt = edge?.[h[2]]
            if (!vPt) return null
            return <line key={k} x1={px} y1={py} x2={sx(vPt[0])} y2={sy(vPt[1])}
              stroke={h[8] ? '#ffd24a' : '#ff6b3d'} strokeWidth="2.2" strokeDasharray="4 3" opacity="0.88" />
          })}
          {hits.length > 0 && age < 1.8 && <text x={px} y={py - outerR - 5} textAnchor="middle" className="rp-ring-tag rp-he-tag">
            HE -{hits.reduce((s, d) => s + d[3], 0)}
          </text>}
        </g>
      })}

      {/* Layer 6: Flashbang pop starburst & LOS blind lines */}
      {visGrenades.filter(g => g.kind === 'flash' && g.detonateTick !== undefined && tick >= g.detonateTick && tick - g.detonateTick < tickRate * 1.3).map(g => {
        const det = g.detonateTick!
        const age = (tick - det) / tickRate
        const fade = clamp(1 - age / 1.3, 0, 1)
        const px = sx(g.end[0]), py = sy(g.end[1])
        const burstR = Math.max(14, worldToUnit(150)) * clamp(0.4 + age * 1.5, 0.4, 1.35)
        const links = recentBlinds.filter(b => b.entityId === g.entityId && Math.abs(b.tick - det) <= tickRate * 0.5)
        return <g key={'fl-' + g.id} opacity={fade} pointerEvents="none">
          <circle cx={px} cy={py} r={burstR} fill="url(#rp-flash-grad)" />
          <path d={`M ${px - burstR * 0.55} ${py} L ${px + burstR * 0.55} ${py} M ${px} ${py - burstR * 0.55} L ${px} ${py + burstR * 0.55}`}
            stroke="#fffbe0" strokeWidth="2" opacity={clamp(1 - age * 1.8, 0, 1)} />
          {links.map((b, k) => {
            const vPt = points[b.victim]
            if (!vPt) return null
            return <line key={k} x1={px} y1={py} x2={x(vPt)} y2={y(vPt)}
              stroke={b.teamAttack ? '#ffbd4a' : '#e6f9ff'} strokeWidth={b.teamAttack ? 1.8 : 1.5}
              strokeDasharray={b.teamAttack ? '4 4' : '2 3'} opacity="0.72" />
          })}
        </g>
      })}

      {/* Layer 7: Decoy pulse */}
      {visGrenades.filter(g => g.kind === 'decoy' && g.detonateTick !== undefined && tick >= g.detonateTick && tick <= g.expireTick).map(g => {
        const px = sx(g.end[0]), py = sy(g.end[1])
        const pulse = ((tick - g.detonateTick!) % Math.round(tickRate * 0.9)) / Math.round(tickRate * 0.9)
        return <g key={'dc-' + g.id} opacity="0.75" pointerEvents="none">
          <circle cx={px} cy={py} r={6 + pulse * 20} fill="none" stroke={teamColor(g.team)} strokeOpacity={1 - pulse} strokeWidth="1.5" />
          <circle cx={px} cy={py} r="4" fill="#c9d7e2" stroke="#101820" strokeWidth="1.2" />
        </g>
      })}

      {/* Layer 8: Gunfire subtle tracers */}
      {recentShots.map((s, i) => {
        const pt = points[s[1]]
        if (!pt || !pt[6]) return null
        const age = (tick - s[0]) / (tickRate * 0.18)
        const rad = (-pt[3] * Math.PI) / 180
        const len = Math.max(18, 42 * clamp(unit / 0.65, 0.7, 1.4))
        return <line key={'sh-' + i} x1={x(pt) + Math.cos(rad) * 10} y1={y(pt) + Math.sin(rad) * 10}
          x2={x(pt) + Math.cos(rad) * len} y2={y(pt) + Math.sin(rad) * len}
          stroke={tone(pt)} strokeWidth="1.8" strokeLinecap="round" opacity={(1 - age) * 0.65} pointerEvents="none" />
      })}

      {/* Layer 9: Player FOV cones & movement trails */}
      {points.map((p, i) => p?.[6] ? <g key={i}>
        {layers.trail && <polyline points={path(p, i)} fill="none" stroke={tone(p)} opacity={target === i ? .9 : .62}
          strokeWidth={target === i ? 3.5 : 2.1} strokeLinecap="round" strokeLinejoin="round" />}
        <g transform={'translate(' + x(p) + ' ' + y(p) + ') rotate(' + (-p[3]) + ')'}>
          <path d="M 4 0 L 86 -41 L 86 41 Z" fill={'url(#rp-fov-' + p[5] + ')'} />
          <path d="M 9 -5 L 20 0 L 9 5 Z" fill={tone(p)} stroke="#101619" strokeWidth={1.3} />
        </g>
      </g> : null)}

      {/* Layer 10: Kill tracer beams */}
      {visibleKills.map((k, i) => {
        const edge = frames[atTick(frames, k.tick)]?.[1]
        const a = edge?.[k.from], b = edge?.[k.to]
        if (!a || !b || k.from === k.to) return null
        const age = (tick - k.tick) / tickRate
        return <g key={i} opacity={clamp((2.3 - age) * 1.5, 0, 1)}>
          <line x1={x(a)} y1={y(a)} x2={x(b)} y2={y(b)} stroke={tone(a)} strokeWidth="9" opacity=".28" />
          <line x1={x(a)} y1={y(a)} x2={x(b)} y2={y(b)} stroke="#fff8d6" strokeWidth="2.6" />
          <circle cx={x(b)} cy={y(b)} r={15 + Math.min(age, 1) * 50} fill="none" stroke={tone(a)} strokeWidth="3" opacity={Math.max(0, 1 - age)} />
        </g>
      })}

      {/* Layer 11: Dropped or Planted C4 beacon */}
      {bombSample && bombSample[5] === 1 && (() => {
        const bx = sx(bombSample[2]), by = sy(bombSample[3])
        const pulse = (tick % Math.round(tickRate * 1.1)) / Math.round(tickRate * 1.1)
        return <g pointerEvents="none">
          <circle cx={bx} cy={by} r={8 + pulse * 14} fill="none" stroke="#ffbd4a" strokeOpacity={1 - pulse} strokeWidth="1.8" />
          <rect x={bx - 7} y={by - 5} width="14" height="10" rx="2.5" fill="#ffbd4a" stroke="#0c151c" strokeWidth="1.5" />
          <text x={bx} y={by + 2.8} textAnchor="middle" className="rp-c4-mini">C4</text>
        </g>
      })()}

      {activePlant && tick < activePlant.endTick && (() => {
        const bx = sx(activePlant.x), by = sy(activePlant.y)
        const rem = Math.max(0, (activePlant.blowTick - tick) / tickRate)
        const ratio = clamp(rem / activePlant.timerLength, 0, 1)
        const period = rem < 5 ? 0.25 : rem < 10 ? 0.5 : 1.0
        const pulse = ((tick - activePlant.plantTick) % Math.max(4, Math.round(tickRate * period))) / Math.max(4, Math.round(tickRate * period))
        const ringR = 20
        const circ = 2 * Math.PI * ringR
        const def = activePlant.defuses.find(d => tick >= d.tick && tick < d.endTick)
        const defRem = def ? Math.max(0, (def.endTick - tick) / tickRate) : 0
        const defRatio = def ? clamp(1 - defRem / def.length, 0, 1) : 0
        const willMakeIt = def ? (def.tick + Math.round(def.length * tickRate) < activePlant.blowTick) : false
        return <g className="rp-util-hit"
          onPointerEnter={() => setHover({
            x: bx, y: by,
            title: `C4 · ${activePlant.site}`,
            meta: `${rem.toFixed(1)}s${def ? ` · ${willMakeIt ? t('replay.defuseOk') : t('replay.defuseLate')}` : ''}`,
            accent: rem < 10 ? '#ff4f3a' : '#ffbd4a'
          })}
          onPointerLeave={() => setHover(null)}>
          <circle cx={bx} cy={by} r={ringR + pulse * (rem < 5 ? 24 : 16)} fill="none"
            stroke={rem < 10 ? '#ff4b3a' : '#ffbd4a'} strokeOpacity={(1 - pulse) * 0.85} strokeWidth="2.4" />
          <circle cx={bx} cy={by} r={ringR} fill="#140c0a" fillOpacity=".78" stroke="#ffffff26" strokeWidth="3" />
          <circle cx={bx} cy={by} r={ringR} fill="none" stroke={rem < 10 ? '#ff5542' : '#ffbd4a'} strokeWidth="3.2"
            strokeDasharray={circ} strokeDashoffset={circ * (1 - ratio)} transform={`rotate(-90 ${bx} ${by})`} />
          {def && <circle cx={bx} cy={by} r={ringR + 5} fill="none"
            stroke={willMakeIt ? '#5de8ff' : '#ff6961'} strokeWidth="3.5"
            strokeDasharray={2 * Math.PI * (ringR + 5)}
            strokeDashoffset={2 * Math.PI * (ringR + 5) * (1 - defRatio)}
            transform={`rotate(-90 ${bx} ${by})`} />}
          <text x={bx} y={by - 1} textAnchor="middle" className="rp-c4-label">{activePlant.site}</text>
          <text x={bx} y={by + 10.5} textAnchor="middle" className="rp-c4-sec">{rem.toFixed(1)}</text>
        </g>
      })()}

      {/* Layer 12: Player dots + blind/burn/c4/kit status halos */}
      {markers.map(({ p, i }) => {
        if (!p || !players[i]) return null
        const dead = !p[6], active = target === i, hit = visibleKills.some(k => k.to === i)
        const blind = blindsNow.get(i), burn = burnsNow.get(i)
        const eq = equip[i]
        const hasC4 = !dead && ((eq?.[1] ?? 0) & EQUIP_C4) !== 0
        const isDefusing = !dead && ((eq?.[1] ?? 0) & EQUIP_DEFUSING) !== 0
        const isScoped = !dead && ((eq?.[1] ?? 0) & EQUIP_SCOPED) !== 0
        const color = tone(p), name = players[i].name, text = name.length > 13 ? name.slice(0, 12) + '…' : name
        const statusSuffix = active && !dead ? ' · ' + p[4] : ''
        const w = Math.max(40, text.length * 8 + (active && !dead ? 56 : 18))
        const onScreen = x(p) >= 0 && x(p) <= width && y(p) >= 0 && y(p) <= height
        const slot = onScreen && (!dead || hit || active) ? place(p, w) : null
        const [dx, ty] = slot ?? [0, 0]
        if (x(p) < -10 || x(p) > width + 10 || y(p) < -10 || y(p) > height + 10) return null
        const blindR = active ? 17 : 14
        const blindCirc = 2 * Math.PI * blindR
        return <g key={i} className="rp-pin" data-player={i} transform={'translate(' + x(p) + ' ' + y(p) + ')'}
          onPointerDown={e => e.stopPropagation()} onClick={() => follow(active ? -1 : i)}>
          <title>{tf('replay.follow', { name })}</title>
          {dead ? <path d="M -5 -5 L 5 5 M -5 5 L 5 -5" stroke={hit ? '#ff736c' : color} strokeWidth={hit ? 5 : 3}
            opacity={hit ? 1 : .62} strokeLinecap="round" /> : <>
            {/* Burn halo */}
            {burn && <circle r={active ? 18 : 15} fill="#ff4d1a" fillOpacity=".24" stroke="#ff7a2b" strokeWidth="2.5"
              strokeDasharray="4 2" opacity={0.7 + 0.3 * Math.sin(tick * 0.5 + i)} />}
            {/* Blind halo + draining timer arc */}
            {blind && <>
              <circle r={blindR + 3} fill="#ffffff" fillOpacity={clamp(blind.rem / Math.max(0.5, blind.total), 0.16, 0.52)} />
              <circle r={blindR} fill="none" stroke={blind.teamAttack ? '#ffd052' : '#ffffff'} strokeWidth="2.6"
                strokeDasharray={blindCirc}
                strokeDashoffset={blindCirc * (1 - clamp(blind.rem / Math.max(0.1, blind.total), 0, 1))}
                transform="rotate(-90)" />
            </>}
            {isDefusing && <circle r="15" fill="none" stroke="#62f2ff" strokeWidth="2" strokeDasharray="3 3" />}
            {isScoped && <circle r="12.5" fill="none" stroke="#b9e6ff" strokeWidth="1.2" opacity=".7" />}
            {active && <circle r="14" fill="none" stroke="white" strokeWidth="1.7" />}
            <circle r={active ? 10 : 8} fill={blind ? '#f4fbff' : color} stroke={burn ? '#ff541f' : '#10191f'} strokeWidth="2" />
            <circle r="2.6" fill={blind ? '#2c3d49' : '#192430'} />
            {hasC4 && <rect x="6" y="-12" width="10" height="7" rx="1.5" fill="#ffbd4a" stroke="#101820" strokeWidth="1" />}
          </>}
          {slot && (Math.abs(ty) > 40 || Math.abs(dx) > w * .45) && <line x1={0} y1={ty > 0 ? 10 : -10}
            x2={dx} y2={ty} stroke={color} opacity=".52" />}
          {slot && <g transform={'translate(' + dx + ' ' + ty + ')'}>
            <rect x={-w / 2} y="-11" width={w} height="22" rx="7" fill="#091014" fillOpacity=".9"
              stroke={burn ? '#ff7034' : blind ? '#ffffffb8' : active ? color : '#ffffff29'} />
            <text className="rp-tag" y="4.3" fill={hit ? '#ff9a91' : blind ? '#ffffff' : burn ? '#ffbe94' : color} textAnchor="middle">
              {text}{statusSuffix}
            </text>
          </g>}
          {/* Tiny floating blind seconds pill */}
          {!dead && blind && blind.rem > 0.1 && <g transform="translate(0 -16)" pointerEvents="none">
            <rect x="-18" y="-9" width="36" height="14" rx="7" fill="#ffffff" fillOpacity=".92" />
            <text y="1.5" textAnchor="middle" className="rp-blind-pill">{blind.rem.toFixed(1)}s</text>
          </g>}
        </g>
      })}

      {/* Layer 12b: Planted C4 readable timer pill above dots so standing players never obscure it */}
      {activePlant && tick < activePlant.endTick && (() => {
        const bx = sx(activePlant.x), by = sy(activePlant.y)
        const rem = Math.max(0, (activePlant.blowTick - tick) / tickRate)
        return <g transform={`translate(${bx} ${by + 24})`} pointerEvents="none">
          <rect x="-22" y="-8" width="44" height="16" rx="8" fill="#140c0a" fillOpacity=".9"
            stroke={rem < 10 ? '#ff5542' : '#ffbd4a'} strokeWidth="1.2" />
          <text y="3.5" textAnchor="middle" className="rp-c4-sec">{activePlant.site} {rem.toFixed(1)}</text>
        </g>
      })()}

      {/* Layer 13: Floating Damage Popups (-34, -8, -106...) */}
      {dmgItems.map(({ d, i, slot }) => {
        const age = (tick - d[0]) / tickRate
        const fade = clamp(1 - (age - 0.5) / 0.95, 0, 1)
        const rise = 6 + age * 26 + slot * 14
        const vEdge = frames[atTick(frames, d[0])]?.[1]
        const vPt = vEdge?.[d[2]] ?? points[d[2]]
        if (!vPt) return null
        const w = d[7]
        const isHe = w === 'he', isFire = w === 'inferno' || w === 'molotov' || w === 'inc'
        const isBonk = w === 'smoke' || w === 'flash' || w === 'decoy'
        const col = d[8] ? '#ffd24a' : isHe ? '#ff9642' : isFire ? '#ff6136' : isBonk ? '#cce5ff' : d[5] === 0 ? '#ff6e66' : '#f4faff'
        const px = sx(vPt[0]) + (slot % 2 === 0 ? 30 : -30), py = sy(vPt[1]) - rise
        const txt = `-${d[3]}`
        return <g key={'dmg-' + i} transform={`translate(${px} ${py})`} opacity={fade} pointerEvents="none">
          <text className="rp-dmg-shadow" textAnchor="middle">{txt}{isHe ? '!' : ''}</text>
          <text className="rp-dmg-pop" fill={col} textAnchor="middle">{txt}{isHe ? '!' : ''}</text>
        </g>
      })}
    </svg>

    {/* Hover tooltip */}
    {hover && <div className="rp-tip" style={{
      left: clamp(hover.x + 14, 10, Math.max(10, width - 220)),
      top: clamp(hover.y - 46, 10, Math.max(10, height - 60)),
      borderColor: hover.accent
    }}>
      <b style={{ color: hover.accent }}>{hover.title}</b>
      <span>{hover.meta}</span>
    </div>}

    {selected && players[target] && <button className="rp-tracking" onClick={overview} title={t('replay.overview')}>
      <LocateFixed size={15} />{t('replay.following')}<b style={{ color: tone(selected) }}>{players[target].name}</b><span>{selected[7]}</span></button>}

    {/* Compact Tactical Layer Filter Pills */}
    <div className="rp-layers" role="group" aria-label={t('replay.layers')}>
      <button aria-pressed={layers.utility} onClick={() => toggleLayer('utility')} title={t('replay.layerUtil')}>
        <Flame size={14} /><span>{t('replay.layerUtilShort')}</span>
      </button>
      <button aria-pressed={layers.damage} onClick={() => toggleLayer('damage')} title={t('replay.layerDmg')}>
        <Sparkles size={14} /><span>{t('replay.layerDmgShort')}</span>
      </button>
      <button aria-pressed={layers.shots} onClick={() => toggleLayer('shots')} title={t('replay.layerShots')}>
        <Crosshair size={14} /><span>{t('replay.layerShotsShort')}</span>
      </button>
      <button aria-pressed={layers.trail} onClick={() => toggleLayer('trail')} title={t('replay.trail')}>
        <Route size={14} /><span>{t('replay.layerTrailShort')}</span>
      </button>
    </div>

    <div className="rp-tools">
      <button aria-pressed={layers.trail} onClick={() => toggleLayer('trail')} title={t('replay.trail')}><Route size={17} /></button>
      <button disabled={zoom >= 4} onClick={() => adjust(.25)} title={t('replay.zoomIn')}><Plus size={17} /></button>
      <button disabled={zoom <= 1} onClick={() => adjust(-.25)} title={t('replay.zoomOut')}><Minus size={17} /></button>
      <button onClick={overview} title={t('replay.overview')}><Maximize2 size={15} /></button>
    </div>

    {/* Bottom-left active C4 status pill */}
    {activePlant && tick < activePlant.endTick + tickRate * 2 && (() => {
      const c4 = c4BannerState(activePlant, tick, tickRate)
      return <div className={'rp-c4-banner' + (c4.phase === 'exploded' ? ' exploded' : c4.phase === 'defused' ? ' defused' : '')}>
        <IcC4 size={16} />
        <b>C4 {activePlant.site}</b>
        <span>{c4.phase === 'exploded' ? t('replay.c4Exploded') : c4.phase === 'defused' ? t('replay.c4Defused')
          : `${c4.remSec.toFixed(1)}s`}</span>
        {c4.phase === 'defused' && <IcKit size={14} />}
        {c4.defusing && <Shield size={13} />}
      </div>
    })()}

    {speaker && <div className="rp-speaking"><AudioLines size={18} /><b>{players[speaker.player].name}</b><span>{speaker.segment?.text || t('replay.talking')}</span></div>}
  </div>
}
