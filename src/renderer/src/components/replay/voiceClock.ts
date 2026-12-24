import type { PlayerInfo } from '@shared/types'
import type { Speech } from './replayModel'

export type Cut = { playerName: string; steamId?: string; startSec: number; endSec: number }
export type Clip = { key: string; player: number; start: number; end: number; cut: Cut }
export type AudioIssue = 'missing' | 'blocked'

/** Both the extractor and ASR use the absolute demo clock (zero, not round start). */
export function voiceClips(rows: Speech[], players: PlayerInfo[], rate: number): Clip[] {
  const cuts: Clip[] = []
  if (!(rate > 0)) return cuts
  for (const row of rows) {
    const { player, startTick: start, endTick: end, segment: s } = row
    const p = players[player]
    if (!p || !Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue
    const valid = s && Number.isFinite(s.timeSec) && Number.isFinite(s.endSec) && s.timeSec >= 0 && s.endSec > s.timeSec
    const startSec = valid ? s.timeSec : Math.max(0, start / rate)
    const endSec = valid ? s.endSec : end / rate
    if (endSec <= startSec) continue
    const steamId = p.steamId && p.steamId !== '0' ? p.steamId : s?.steamId
    cuts.push({ key: [player, start, end].join(':'), player, start, end,
      cut: { steamId, playerName: p.name, startSec, endSec } })
  }
  return cuts
}

/** A short ASR result must not cut off the beginning or tail of a longer packet window.
 * Merge per speaker only for automatic playback; the list keeps the original clickable sentences.
 */
export function timelineClips(clips: Clip[], packets: Clip[], rate: number): Clip[] {
  if (!packets.length || !(rate > 0)) return clips
  const last = new Map<number, Clip>()
  const out: Clip[] = []
  for (const clip of [...clips, ...packets].sort((a, b) => a.start - b.start)) {
    const prev = last.get(clip.player)
    if (!prev || clip.start > prev.end) {
      const item = { ...clip, cut: { ...clip.cut } }
      last.set(clip.player, item); out.push(item)
      continue
    }
    prev.end = Math.max(prev.end, clip.end)
    prev.cut.startSec = Math.min(prev.cut.startSec, clip.cut.startSec)
    prev.cut.endSec = Math.max(prev.cut.endSec, clip.cut.endSec, prev.end / rate)
    prev.key = [prev.player, prev.start, prev.end].join(':')
  }
  return out
}

type Handle = { audio: HTMLAudioElement; close: () => void }
export type Loader = (cut: Cut) => Promise<Handle | null>
export function wavLoader(demoId: string): Loader {
  return async cut => {
    const base64 = await window.api.voice.play(demoId, cut)
    if (!base64) return null
    const data = Uint8Array.from(atob(base64), ch => ch.charCodeAt(0))
    const url = URL.createObjectURL(new Blob([data], { type: 'audio/wav' }))
    const audio = new Audio()
    audio.preload = 'auto'
    audio.src = url
    return { audio, close() {
      audio.onended = null; audio.onerror = null; audio.pause()
      audio.removeAttribute('src'); audio.load(); URL.revokeObjectURL(url)
    } }
  }
}

type Slot = { clip: Clip; handle?: Handle; started?: boolean; failed?: AudioIssue; notified?: boolean }

/** Short lookahead. Slot identity invalidates asynchronous results even on a seek within one sentence. */
export class ReplayMixer {
  private readonly slots = new Map<string, Slot>()
  private readonly load: Loader
  private readonly report: (reason: AudioIssue) => void
  private tick = 0
  private speed = 1
  private rate = 64

  constructor(load: Loader, report: (reason: AudioIssue) => void) {
    this.load = load; this.report = report
  }
  private release(key: string) {
    const old = this.slots.get(key)
    this.slots.delete(key)
    old?.handle?.close()
  }
  stop() {
    for (const key of this.slots.keys()) this.release(key)
  }
  private fail(slot: Slot, why: AudioIssue) {
    if (this.slots.get(slot.clip.key) !== slot) return
    slot.failed = why
    const handle = slot.handle; slot.handle = undefined; handle?.close()
    if (this.tick >= slot.clip.start && !slot.notified) {
      slot.notified = true; this.report(why)
    }
  }
  private sync(slot: Slot) {
    const { clip, handle } = slot
    if (this.tick < clip.start || this.tick >= clip.end) return
    if (slot.failed) return this.fail(slot, slot.failed)
    if (!handle) return
    const a = handle.audio
    // sliceVoiceWav includes up to 60 ms of lead-in, also on ordinary transcript clips.
    const offset = Math.min(0.06, clip.cut.startSec) + (this.tick - clip.start) / this.rate
    try {
      if (a.playbackRate !== this.speed) a.playbackRate = this.speed
      if (slot.started && a.ended) return
      if (!slot.started || (a.readyState >= 2 && !a.seeking && Math.abs(a.currentTime - offset) > 0.15 * Math.max(1, this.speed))) {
        a.currentTime = offset
      }
      if (!slot.started) {
        slot.started = true
        void a.play().catch(() => this.fail(slot, 'blocked'))
      }
    } catch { this.fail(slot, 'blocked') }
  }
  update(clips: Clip[], tick: number, rate: number, speed: number, muted: ReadonlySet<number>) {
    this.tick = tick; this.speed = speed; this.rate = rate
    const wanted = new Map<string, Clip>()
    const active = new Set<number>()
    for (const clip of clips) {
      if (muted.has(clip.player) || clip.end <= tick || clip.start > tick + rate * 0.55 * speed) continue
      // A transcribed interval may partially overlap another interval of the same speaker.
      if (clip.start <= tick) {
        if (active.has(clip.player)) continue
        active.add(clip.player)
      }
      wanted.set(clip.key, clip)
    }
    for (const key of this.slots.keys()) if (!wanted.has(key)) this.release(key)
    for (const [key, clip] of wanted) {
      const live = this.slots.get(key)
      if (live) { this.sync(live); continue }
      const slot: Slot = { clip }
      this.slots.set(key, slot)
      void this.load(clip.cut).then(handle => {
        if (this.slots.get(key) !== slot) { handle?.close(); return }
        if (!handle) { this.fail(slot, 'missing'); return }
        slot.handle = handle
        handle.audio.onerror = () => this.fail(slot, 'blocked')
        this.sync(slot)
      }).catch(() => this.fail(slot, 'missing'))
    }
  }
}

// A double mount or a second click must not trigger two extractions of the same WAV folder.
const preparing = new Map<string, Promise<number>>()
export function prepareVoices(id: string) {
  const inflight = preparing.get(id)
  if (inflight) return inflight
  const job = window.api.voice.extract(id).finally(() => preparing.delete(id))
  preparing.set(id, job)
  return job
}
