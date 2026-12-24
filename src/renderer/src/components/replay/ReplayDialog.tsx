import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import {
  AudioLines, ChevronLeft, ChevronRight, Crosshair, Flame, LoaderCircle, LocateFixed,
  Pause, Play, Radar, RotateCcw, SkipBack, SkipForward, Skull, Target, Volume2, VolumeX, X
} from 'lucide-react'
import { Avatar, fmtTick } from '@/components/ui'
import { useT } from '@/i18n'
import { formatMapName } from '@/utils/format'
import type { DemoDetail } from '@shared/types'
import { EQUIP_C4, EQUIP_DEFUSER, EQUIP_DEFUSING, EQUIP_HELMET, type ReplayData } from '@shared/replay'
import {
  GRENADE_COLOR, GRENADE_LABEL_EN, GRENADE_LABEL_ZH,
  GrenadeGlyph, IcArmor, IcBlind, IcC4, IcFire, IcKit, isUtilityKey, weaponLabel
} from './ReplayIcons'
import {
  activeBlindsAt, activeBurnsAt, atTick, clamp, getEvents, sample, sampleEquip
} from './replayModel'
import { ReplayRadar, type RadarLayers } from './ReplayRadar'
import { ReplayMixer, prepareVoices, timelineClips, voiceClips, wavLoader, type AudioIssue, type Clip } from './voiceClock'
import './replay.css'

interface Props { detail: DemoDetail; initialRound?: number; onClose: () => void }

type FeedTab = 'all' | 'kill' | 'util' | 'bomb'

export function ReplayDialog(props: Props) {
  const { t } = useT()
  const modal = useRef<HTMLDialogElement>(null)
  const [data, setData] = useState<ReplayData | null>(null)
  const [error, setError] = useState<'replay.error' | 'replay.empty' | null>(null)
  const [request, refresh] = useState(0)
  const id = props.detail.meta.id
  function retry() { setData(null); setError(null); refresh(n => n + 1) }
  useLayoutEffect(() => {
    const el = modal.current!
    el.showModal()
    return () => el.close()
  }, [])
  useEffect(() => {
    let active = true
    void window.api.live.replay(id).then(result => {
      if (!active) return
      if (!result.frames.length || !result.rounds.length || !result.players.length || !(result.tickRate > 0)) {
        setError('replay.empty')
      } else setData(result)
    }).catch(() => { if (active) setError('replay.error') })
    return () => { active = false }
  }, [id, request])
  return createPortal(<dialog ref={modal} className="replay-dialog" aria-label={t('replay.open')}
    onCancel={e => { e.preventDefault(); props.onClose() }}>
    <button className="rp-close" title={t('common.close')} onClick={props.onClose}><X size={19} /></button>
    {data ? <Board key={id} {...props} data={data} retry={retry} /> : <div className="rp-empty" role="status">
      {error ? <Radar size={36} /> : <LoaderCircle size={36} className="rp-loading" />}
      <strong>{t(error ? 'replay.unavailable' : 'replay.loading')}</strong>
      <span>{t(error ?? 'replay.loadingNote')}</span>
      {error && <button onClick={retry}>{t('replay.retry')}</button>}
    </div>}
  </dialog>, document.body)
}

function Board({ data, detail, initialRound, retry }: Props & { data: ReplayData; retry: () => void }) {
  const { t, tf, lang } = useT()
  const { rounds, frames, players, scores, tickRate: rate } = data
  const [roundIndex, setRound] = useState(() => Math.max(0, rounds.findIndex(r => r.roundNum === initialRound)))
  const round = rounds[roundIndex]
  const start = round.startTick
  const end = Math.max(round.endTick - (rounds[roundIndex + 1]?.startTick === round.endTick ? 1 : 0), start + 1)
  const [tick, setTick] = useState(start)
  const [playing, play] = useState(false)
  const [speed, setSpeed] = useState(1)
  const [target, setTarget] = useState(-1)
  const [zoom, setZoom] = useState(1)
  const [pane, setPane] = useState<'map' | 'players' | 'feed'>('map')
  const [feedTab, setFeedTab] = useState<FeedTab>('all')
  const [layers, setLayers] = useState<RadarLayers>({ trail: true, utility: true, damage: true, shots: true })
  const [syncVoice, setSyncVoice] = useState(true)
  const [mutedPlayers, setMutedPlayers] = useState<Set<number>>(() => new Set())
  const [showEquip, setShowEquip] = useState(true)

  const root = useRef<HTMLDivElement>(null)
  const roundBar = useRef<HTMLDivElement>(null)
  const feed = useRef<HTMLDivElement>(null)
  const [tracks, setTracks] = useState<'idle' | 'loading' | 'ready' | 'failed'>('idle')
  const [waitSeconds, setWaitSeconds] = useState(0)
  const [audioIssue, setAudioIssue] = useState<AudioIssue | null>(null)
  const [solo, setSolo] = useState<Clip | null>(null)
  const id = detail.meta.id
  const mixer = useMemo(() => new ReplayMixer(wavLoader(id), setAudioIssue), [id])

  const events = useMemo(() => getEvents(data, round, detail.voice), [data, round, detail.voice])
  const { kills, speech, grenades, infernos, blinds, damages, shots, bombStates, plants, feed: allFeed, marks, summary } = events
  const filteredFeed = useMemo(
    () => feedTab === 'all' ? allFeed : allFeed.filter(item =>
      feedTab === 'kill' ? item.kind === 'kill'
        : feedTab === 'bomb' ? item.kind === 'bomb'
          : (item.kind === 'grenade' || item.kind === 'inferno')),
    [allFeed, feedTab]
  )

  const index = atTick(frames, tick)
  const points = sample(frames, tick, index, rate)
  const equip = sampleEquip(data, index)
  const score = scores[atTick(scores, tick)]
  const talking = speech.filter(v => tick >= v.startTick && tick < v.endTick)
  const blindsNow = activeBlindsAt(blinds, tick, rate)
  const burnsNow = activeBurnsAt(damages, tick, rate)
  const activeFeed = filteredFeed.filter(item => item.tick <= tick).at(-1)
  const activeVoice = speech.filter(v => v.startTick <= tick).at(-1)
  const pc = (n: number) => clamp((n - start) / (end - start) * 100, 0, 100) + '%'
  const time = (n: number) => fmtTick(n, rate)
  const gNames = lang === 'en' ? GRENADE_LABEL_EN : GRENADE_LABEL_ZH

  const clips = useMemo(() => voiceClips(speech, players, rate), [speech, players, rate])
  const timeline = useMemo(() => {
    if (!speech.some(v => v.segment)) return clips
    const packets = data.voice.filter(v => v.endTick > start && v.startTick < end)
    return timelineClips(clips, voiceClips(packets, players, rate), rate)
  }, [clips, speech, data.voice, start, end, players, rate])
  const wantsSound = playing && (syncVoice || !!solo) && clips.length > 0
  const waiting = wantsSound && (tracks === 'idle' || tracks === 'loading')
  const limit = solo ? Math.min(end, solo.end) : end
  const seek = (n: number) => {
    mixer.stop(); setSolo(null); setAudioIssue(null)
    setTick(clamp(n, start, end))
  }
  function listen(clip: Clip) {
    if (solo?.key === clip.key && playing) { mixer.stop(); play(false); setSolo(null); return }
    if (tracks === 'failed') setTracks('idle')
    seek(clip.start); setSolo(clip); play(true)
  }
  function toggleSync() {
    mixer.stop(); setAudioIssue(null)
    if (solo) { play(false); setSolo(null) }
    if (tracks === 'failed') setTracks('idle')
    setSyncVoice(v => !v)
  }
  function watchSilently() {
    // Let splitting finish in the background. The user can rejoin at the current demo tick.
    mixer.stop(); setSolo(null); setSyncVoice(false); setAudioIssue(null); play(true)
  }
  function retryAudio() {
    mixer.stop(); setTracks('idle'); setAudioIssue(null)
    setSyncVoice(true); play(true)
  }
  const previous = marks.filter(m => m < tick - 1).at(-1)
  const next = marks.find(m => m > tick + 1)
  function toggle() {
    if (playing) mixer.stop()
    if (!playing && tick >= end) seek(start)
    if (!playing && tracks === 'failed') setTracks('idle')
    play(!playing)
  }
  function jump(n: number) {
    seek(n); setPane('map'); play(true)
  }
  function changeRound(i: number) {
    if (!rounds[i]) return
    mixer.stop(); setAudioIssue(null); setSolo(null)
    if (tracks === 'failed') setTracks('idle')
    setRound(i); setTick(rounds[i].startTick); play(false); setTarget(-1); setZoom(1); setPane('map')
  }
  function follow(i: number) {
    if (!data.map) return
    setTarget(i)
    if (i >= 0) { setZoom(Math.max(2.25, zoom)); setPane('map') }
  }
  function toggleMutePlayer(i: number) {
    if (solo?.player === i) { mixer.stop(); setSolo(null); play(false) }
    setMutedPlayers(prev => {
      const nextSet = new Set(prev)
      if (nextSet.has(i)) nextSet.delete(i)
      else nextSet.add(i)
      return nextSet
    })
  }
  function keyDown(e: KeyboardEvent) {
    if (e.ctrlKey || e.metaKey || e.altKey || e.target instanceof HTMLSelectElement) return
    if (e.key === ' ' && !(e.target instanceof HTMLButtonElement) && !(e.target instanceof HTMLInputElement)) toggle()
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') seek(tick + (e.key === 'ArrowLeft' ? -3 : 3) * rate)
    else if (e.key === 'Home') seek(start)
    else if (e.key === 'End') seek(end)
    else if (e.key.toLowerCase() === 'm' && !e.repeat) toggleSync()
    else return
    e.preventDefault(); e.stopPropagation()
  }

  // Keep the demo clock at the first requested tick while a cold WAV cache is built.
  useEffect(() => {
    if (tracks === 'idle' && wantsSound) setTracks('loading')
  }, [wantsSound, tracks])
  useEffect(() => {
    if (tracks !== 'loading') return
    let alive = true
    const since = performance.now()
    setWaitSeconds(0)
    const timer = window.setInterval(() => setWaitSeconds(Math.floor((performance.now() - since) / 1000)), 1000)
    void prepareVoices(id).then(count => {
      if (alive) setTracks(count > 0 ? 'ready' : 'failed')
    }).catch(() => { if (alive) setTracks('failed') })
    return () => { alive = false; window.clearInterval(timer) }
  }, [id, tracks])
  useEffect(() => {
    if (tracks === 'failed' && wantsSound) { play(false); setSolo(null) }
  }, [tracks, wantsSound])
  useEffect(() => {
    // Hidden Electron windows throttle animation frames, but audio can otherwise continue.
    const hide = () => { if (document.hidden) { mixer.stop(); play(false) } }
    document.addEventListener('visibilitychange', hide)
    return () => { document.removeEventListener('visibilitychange', hide); mixer.stop() }
  }, [mixer])
  useEffect(() => {
    if (!wantsSound || tracks !== 'ready' || tick >= limit) { mixer.stop(); return }
    mixer.update(solo ? [solo] : timeline, tick, rate, speed, mutedPlayers)
  }, [timeline, limit, mixer, mutedPlayers, rate, solo, speed, tick, tracks, wantsSound])
  useLayoutEffect(() => { root.current?.focus() }, [])
  useEffect(() => {
    roundBar.current?.querySelector('[aria-current]')?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
    feed.current?.querySelectorAll('.rp-list').forEach(el => { el.scrollTop = 0 })
  }, [roundIndex])
  useEffect(() => {
    feed.current?.querySelectorAll('[aria-current]').forEach(el => el.scrollIntoView({ block: 'nearest' }))
  }, [activeFeed, activeVoice, pane])
  useEffect(() => {
    if (!playing || waiting || (wantsSound && tracks === 'failed')) return
    let previousTs = performance.now(), raf = 0
    function step(now: number) {
      const elapsed = clamp(now - previousTs, 0, 250)
      previousTs = now
      setTick(t => Math.min(limit, t + elapsed * rate * speed / 1000))
      raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [playing, waiting, speed, limit, rate, wantsSound, tracks])
  useEffect(() => {
    if (tick >= limit) { play(false); mixer.stop(); setSolo(null) }
  }, [tick, limit, mixer])

  const playerName = (i: number) => i >= 0 && players[i] ? players[i].name : '—'
  const sideCls = (i: number) => {
    const p = points[i]
    if (p) return p[5] === 2 ? 'rp-t' : 'rp-ct'
    return players[i]?.team === 'T' ? 'rp-t' : 'rp-ct'
  }
  const title = tf('replay.round', { n: round.roundNum })

  return <div className="replay-board" ref={root} tabIndex={-1} data-pane={pane} onKeyDown={keyDown}
    onClick={e => {
      if (e.detail && (e.target as Element).closest('button')) root.current?.focus({ preventScroll: true })
    }}>
    <div className="rp-header">
      <div className="rp-title"><Radar size={24} /><b>{t('replay.open')}</b><span>{formatMapName(data.mapName)}</span></div>
      <div className="rp-score"><b className="rp-t">T <strong>{score?.[1] ?? '–'}</strong></b><span>{title}</span>
        <b className="rp-ct"><strong>{score?.[2] ?? '–'}</strong> CT</b></div>
      <div className="rp-tabs">
        <button aria-pressed={pane === 'players'} onClick={() => setPane('players')}>{t('replay.players')}</button>
        <button aria-pressed={pane === 'map'} onClick={() => setPane('map')}>{t('replay.more')}</button>
        <button aria-pressed={pane === 'feed'} onClick={() => setPane('feed')}>{t('replay.kills')} · {t('replay.voices')}</button>
      </div>
      <div className="rp-clock"><span>{t('replay.timer')}</span><b>{time(tick)}</b></div>
    </div>

    <div className="rp-body">
      {/* Left Roster with live Equipment, Armor, Defuse Kit, C4, Blind/Burn status & Mute */}
      <div className="rp-roster">{([2, 3] as const).map(team => {
        const members = players.map((player, i) => ({ player, i, point: points[i], eq: equip[i] })).filter(({ point }) => point?.[5] === team)
        const side = team === 2 ? 'T' : 'CT'
        return <section key={team} className={team === 2 ? 'rp-t' : 'rp-ct'}>
          <div className="rp-label">
            <b>{side}</b>{t(team === 2 ? 'replay.teamT' : 'replay.teamCT')}
            {team === 2 && data.equip && <button className="rp-mini-toggle" aria-pressed={showEquip}
              onClick={() => setShowEquip(v => !v)} title={t('replay.equipToggle')}>{t('replay.equipShort')}</button>}
            <small>{t('replay.alive')} {members.filter(m => m.point?.[6]).length} / {members.length}</small>
          </div>
          {members.map(({ player, i, point, eq }) => {
            const p = point!, alive = !!p[6]
            const speaking = talking.some(v => v.player === i)
            const muted = mutedPlayers.has(i)
            const blind = blindsNow.get(i)
            const burn = burnsNow.get(i)
            const armor = eq?.[0] ?? 0
            const flags = eq?.[1] ?? 0
            const money = eq?.[2] ?? 0
            const activeWep = eq?.[3] ?? ''
            const items = eq?.[4] ?? []
            const primary = items.find(k => !isUtilityKey(k) && k !== 'c4' && k !== 'knife' && k !== 'zeus')
            const utils = items.filter(isUtilityKey)
            return <div key={i} className="rp-player-wrap" data-dead={!alive} data-speaking={speaking}
              data-blind={Boolean(blind)} data-burn={Boolean(burn)}>
              <button className="rp-player" data-id={i} data-dead={!alive} data-speaking={speaking}
                aria-pressed={target === i} disabled={!data.map} title={tf('replay.follow', { name: player.name })}
                onClick={() => { if (target === i) { setTarget(-1); setZoom(1) } else follow(i) }}>
                <Avatar {...player} team={side} size={30} muted={muted} />
                <span className="rp-info">
                  <span className="rp-name-row">
                    <b>{player.name}</b>
                    {blind && alive && <span className="rp-chip blind" title={t('replay.blinded')}><IcBlind size={11} />{blind.rem.toFixed(1)}s</span>}
                    {burn && alive && <span className="rp-chip burn" title={t('replay.burning')}><IcFire size={11} /></span>}
                    {((flags & EQUIP_DEFUSING) !== 0) && alive && <span className="rp-chip kit"><IcKit size={11} /></span>}
                  </span>
                  {alive && <i className="rp-hp-bar" data-low={p[4] <= 25}><i style={{ width: clamp(p[4], 0, 100) + '%' }} /></i>}
                  {showEquip && alive && eq && <span className="rp-eq">
                    <span className="rp-eq-gun">{weaponLabel(primary || activeWep)}</span>
                    {utils.length > 0 && <span className="rp-eq-utils">
                      {utils.map((u, idx) => <span key={idx} style={{ color: GRENADE_COLOR[u] }} title={gNames[u]}>
                        <GrenadeGlyph kind={u} size={11} />
                      </span>)}
                    </span>}
                    {armor > 0 && <span className="rp-eq-armor" title={`${armor}${(flags & EQUIP_HELMET) ? ' +H' : ''}`}>
                      <IcArmor size={11} helmet={(flags & EQUIP_HELMET) !== 0} />
                    </span>}
                    {(flags & EQUIP_DEFUSER) !== 0 && <span className="rp-eq-kit"><IcKit size={11} /></span>}
                    {(flags & EQUIP_C4) !== 0 && <span className="rp-eq-c4"><IcC4 size={11} /></span>}
                    <span className="rp-eq-cash">${money}</span>
                  </span>}
                </span>
                {speaking ? <AudioLines size={15} className="rp-spk-ic" aria-label={t('replay.talking')} /> : target === i ? <LocateFixed size={15} /> : null}
                <span className="rp-hp" data-low={alive && p[4] <= 25}>{alive ? p[4] : <Skull size={15} aria-label={t('replay.out')} />}</span>
              </button>
              <button className="rp-mute-btn" aria-pressed={muted}
                title={muted ? t('replay.unmutePlayer') : t('replay.mutePlayer')}
                onClick={e => { e.stopPropagation(); toggleMutePlayer(i) }}>
                {muted ? <VolumeX size={13} /> : <Volume2 size={13} />}
              </button>
            </div>
          })}
        </section>
      })}</div>

      {/* Center Original CS2 Radar + Utility / Blind / Fire / HE / C4 / Damage Popups */}
      <ReplayRadar
        data={data} index={index} tick={tick} roundStart={start}
        points={points} equip={equip} kills={kills} talking={talking}
        grenades={grenades} infernos={infernos} blinds={blinds}
        damages={damages} shots={shots} bombStates={bombStates} plants={plants}
        target={target} follow={follow} zoom={zoom} setZoom={setZoom}
        layers={layers} setLayers={setLayers} retry={retry}
      />

      {/* Right Event Feed (Filterable: All / Kills / Utility / C4) + Synced Voice Panel */}
      <div className="rp-feed" ref={feed}>
        <section className="rp-frags">
          <div className="rp-label">
            <Crosshair size={16} />
            <div className="rp-feed-tabs" role="tablist">
              {(['all', 'kill', 'util', 'bomb'] as FeedTab[]).map(tab => (
                <button key={tab} role="tab" aria-selected={feedTab === tab} onClick={() => setFeedTab(tab)}>
                  {t(`replay.tab.${tab}`)}
                </button>
              ))}
            </div>
            <small>{filteredFeed.length}</small>
          </div>
          {(summary.smokes + summary.flashes + summary.hes + summary.fires + summary.plants) > 0 && (
            <div className="rp-util-summary">
              <span title={t('replay.sumSmoke')}><GrenadeGlyph kind="smoke" size={11} />{summary.smokes}</span>
              <span title={t('replay.sumFlash')}><GrenadeGlyph kind="flash" size={11} />{summary.flashes}{summary.blindCount > 0 && <em> {summary.blindCount}</em>}</span>
              <span title={t('replay.sumHe')} style={{ color: '#ff9d52' }}><GrenadeGlyph kind="he" size={11} />{summary.hes}{summary.heDmg > 0 && <em> -{summary.heDmg}</em>}</span>
              <span title={t('replay.sumFire')} style={{ color: '#ff6d45' }}><Flame size={11} />{summary.fires}{summary.fireDmg > 0 && <em> -{summary.fireDmg}</em>}</span>
              {summary.plants > 0 && <span title="C4" style={{ color: '#ffbd4a' }}><IcC4 size={11} />{summary.plants}</span>}
            </div>
          )}
          <div className="rp-list">{filteredFeed.length ? filteredFeed.map((item, i) => {
            const active = item === activeFeed
            if (item.kind === 'kill') {
              const k = item.data
              return <button className="rp-frag" key={'k-' + i} title={t('replay.skip')} data-tick={k.tick} aria-current={active || undefined}
                onClick={() => jump(k.tick - rate * 4)}>
                <time>{time(k.tick)}</time><div>
                  <b className={k.attackerTeam === 'T' ? 'rp-t' : 'rp-ct'}>{k.attackerName || '—'}</b>
                  <span className="rp-weapon">{k.weapon}{k.headshot && <Target size={13} aria-label={t('replay.hs')} />}{k.throughSmoke && <small>{t('replay.smoke')}</small>}</span>
                  <b className={k.victimTeam === 'T' ? 'rp-t' : 'rp-ct'}>{k.victimName || '—'}</b>
                </div>
              </button>
            }
            if (item.kind === 'grenade') {
              const g = item.data
              const stat = g.kind === 'flash' && item.blindCount > 0
                ? tf('replay.blindStat', { n: item.blindCount, s: item.blindSec })
                : g.kind === 'he' && item.dmgHp > 0
                  ? `-${item.dmgHp} HP (${item.hitCount})`
                  : g.bounces.length ? tf('replay.bounces', { n: g.bounces.length }) : ''
              return <button className="rp-frag rp-util-row" key={'g-' + g.id} title={t('replay.skip')} data-tick={item.tick} aria-current={active || undefined}
                onClick={() => jump(Math.max(start, g.throwTick - rate * 2))}>
                <time>{time(item.tick)}</time>
                <span className="rp-util-ic" style={{ color: GRENADE_COLOR[g.kind] }}><GrenadeGlyph kind={g.kind} size={13} /></span>
                <b className={g.team === 2 ? 'rp-t' : 'rp-ct'}>{playerName(g.thrower)}</b>
                <span className="rp-weapon">{gNames[g.kind]}</span>
                {stat && <em className="rp-util-stat">{stat}</em>}
              </button>
            }
            if (item.kind === 'inferno') {
              const inf = item.data
              return <button className="rp-frag rp-util-row" key={'inf-' + inf.id} title={t('replay.skip')} data-tick={item.tick} aria-current={active || undefined}
                onClick={() => jump(Math.max(start, inf.startTick - rate * 2))}>
                <time>{time(item.tick)}</time>
                <span className="rp-util-ic" style={{ color: '#ff6430' }}><IcFire size={13} /></span>
                <b className={inf.team === 2 ? 'rp-t' : 'rp-ct'}>{playerName(inf.thrower)}</b>
                <span className="rp-weapon">{gNames.inferno}</span>
                {item.dmgHp > 0 && <em className="rp-util-stat rp-fire">-{item.dmgHp} HP ({item.hitCount})</em>}
              </button>
            }
            const subLabel = item.sub === 'plant' ? t('replay.bombPlant')
              : item.sub === 'defuse_start' ? t('replay.bombDefuseTry')
                : item.sub === 'defused' ? t('replay.c4Defused')
                  : t('replay.c4Exploded')
            return <button className={'rp-frag rp-bomb-row ' + item.sub} key={'b-' + item.sub + '-' + item.tick}
              title={t('replay.skip')} data-tick={item.tick} aria-current={active || undefined}
              onClick={() => jump(Math.max(start, item.tick - rate * 4))}>
              <time>{time(item.tick)}</time>
              <span className="rp-util-ic" style={{ color: item.sub === 'defused' ? '#62e8ff' : item.sub === 'exploded' ? '#ff6440' : '#ffbd4a' }}>
                {item.sub === 'defused' ? <IcKit size={13} /> : <IcC4 size={13} />}
              </span>
              <b className={sideCls(item.player)}>{playerName(item.player)}</b>
              <span className="rp-weapon">{subLabel} · {item.plant.site}</span>
            </button>
          }) : <div className="rp-none">{t('replay.noEvents')}</div>}</div>
        </section>

        <section className="rp-audio">
          <div className="rp-label">
            <AudioLines size={16} />{t('replay.voices')} <b>{speech.length}</b>
            <label className="rp-sync-toggle" title={t('replay.syncVoiceHint')}>
              <input type="checkbox" checked={syncVoice} onChange={toggleSync} disabled={!clips.length} />
              <span>{t('replay.syncVoice')}</span>
            </label>
          </div>
          {(waiting || tracks === 'failed' || audioIssue) && <div className="rp-voice-state" role="status">
            <span>{t(waiting ? 'replay.preparing' : tracks === 'failed' ? 'replay.extractFailed'
              : audioIssue === 'blocked' ? 'replay.blocked' : 'replay.clipMissing')}</span>
            {waiting && waitSeconds >= 1 && <>
              <span className="rp-wait-time" aria-hidden="true">{Math.floor(waitSeconds / 60)}:{String(waitSeconds % 60).padStart(2, '0')}</span>
              <button type="button" onClick={watchSilently}>{t('replay.watchSilently')}</button>
            </>}
            {!waiting && <button onClick={retryAudio}>{t('replay.retry')}</button>}
          </div>}
          <div className="rp-list">{speech.length ? speech.map(v => {
            const seg = v.segment, player = players[v.player], muted = mutedPlayers.has(v.player)
            const clip = clips.find(c => c.player === v.player && c.start === v.startTick && c.end === v.endTick)
            const preview = playing && solo?.key === clip?.key && !!clip
            return <div className="rp-voice" data-speaking={talking.includes(v)} data-muted={muted} key={v.player + '-' + v.startTick + '-' + v.endTick} aria-current={activeVoice === v || undefined}>
              <button onClick={() => jump(v.startTick)} title={seg?.text || player.name}>
                <time>{time(v.startTick)}</time><span><b>{player.name}</b><small>{seg?.text || ((v.endTick - v.startTick) / rate).toFixed(1) + ' ' + t('replay.unit')}</small></span>
              </button>
              {clip && <button type="button" className={'voice-play' + (preview ? ' on' : '')}
                aria-label={t(preview ? 'ui.voiceStopAria' : 'ui.voicePlayAria') + ' · ' + player.name + ' · ' + time(v.startTick)}
                title={t(muted ? 'replay.unmutePlayer' : preview ? 'ui.voiceStop' : 'replay.listen')}
                disabled={muted} aria-pressed={preview} onClick={() => listen(clip)}>
                {preview ? <Pause size={14} fill="currentColor" /> : <Play size={14} fill="currentColor" />}
              </button>}
            </div>
          }) : <div className="rp-none">{t('replay.noEvents')}</div>}</div>
        </section>
      </div>
    </div>

    <div className="rp-footer">
      <div className="rp-rounds"><b>{t('replay.rounds')}</b>
        <button title={t('replay.scrollBack')} onClick={() => changeRound(roundIndex - 1)} disabled={roundIndex === 0}><ChevronLeft size={17} /></button>
        <div ref={roundBar}>{rounds.map((r, i) => <button key={i} aria-current={i === roundIndex || undefined} title={tf('replay.round', { n: r.roundNum })}
          onClick={() => changeRound(i)}>{r.roundNum}</button>)}</div>
        <button title={t('replay.scrollForward')} onClick={() => changeRound(roundIndex + 1)} disabled={roundIndex === rounds.length - 1}><ChevronRight size={17} /></button>
      </div>
      <div className="rp-controls">
        <button title={t('replay.start')} onClick={() => seek(start)}><RotateCcw size={16} /></button>
        <button title={t('replay.prev')} disabled={previous === undefined} onClick={() => seek(previous ?? start)}><SkipBack size={17} /></button>
        <button className="rp-play" title={t(playing ? 'replay.pause' : 'replay.play') + ' · ' + t('replay.hint')} onClick={toggle}>
          {playing ? <Pause fill="currentColor" size={18} /> : <Play fill="currentColor" size={18} />}</button>
        <button title={t('replay.next')} disabled={next === undefined} onClick={() => seek(next ?? end)}><SkipForward size={17} /></button>
        <time>{time(tick - start)}</time>
        <div className="rp-track"><i style={{ width: pc(tick) }} />
          {speech.map((v, i) => <i key={'v-' + i} className="rp-mark-voice" style={{ left: pc(v.startTick), width: pc(start + Math.min(v.endTick, end) - Math.max(v.startTick, start)) }} />)}
          {grenades.filter(g => g.detonateTick !== undefined).map((g, i) => (
            <i key={'gu-' + i} className="rp-mark-util" style={{ left: pc(g.detonateTick!), background: GRENADE_COLOR[g.kind] }} />
          ))}
          {plants.map((p, i) => <i key={'bp-' + i} className="rp-mark-bomb" style={{ left: pc(p.plantTick) }} />)}
          {kills.map((k, i) => <i key={'k-' + i} className={k.attackerTeam === 'T' ? 'rp-t' : 'rp-ct'} style={{ left: pc(k.tick) }} />)}
          <input aria-label={t('replay.clock')} type="range" min={start} max={end} step={1} value={Math.round(tick)}
            aria-valuetext={time(tick - start)} onChange={e => seek(Number(e.target.value))} />
        </div>
        <time>{time(end - start)}</time>
        <select value={speed} aria-label={t('replay.speed')} onChange={e => setSpeed(Number(e.target.value))}>
          {[.25, .5, 1, 1.5, 2, 4].map(n => <option key={n} value={n}>{n}×</option>)}</select>
      </div>
    </div>
  </div>
}
