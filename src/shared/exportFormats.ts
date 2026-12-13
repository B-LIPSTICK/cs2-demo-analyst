/**
 * 专业导出格式纯模块（零 Electron 依赖）：
 *  - 标准 SRT 字幕（剪映 / Premiere Pro / DaVinci Resolve 直接导入）
 *  - 标准 WebVTT 字幕（带 <v Speaker> 说话人标注）
 *  - 可读纯文本转写记录（含 mm:ss 与精准 tick）
 *  - 书签/精彩瞬间控制台跳转清单
 */
import type { ChatMessage, DemoBookmark, VoiceSegment } from './types'

function pad2(n: number): string {
  return String(Math.max(0, Math.floor(n))).padStart(2, '0')
}

function pad3(n: number): string {
  return String(Math.max(0, Math.floor(n))).padStart(3, '0')
}

function clampSeconds(sec: number): number {
  return Number.isFinite(sec) && sec > 0 ? sec : 0
}

/** 秒数转 SRT 时间码：HH:MM:SS,mmm */
export function formatSrtTime(seconds: number): string {
  const totalMs = Math.round(clampSeconds(seconds) * 1000)
  const ms = totalMs % 1000
  const totalSec = Math.floor(totalMs / 1000)
  const s = totalSec % 60
  const m = Math.floor(totalSec / 60) % 60
  const h = Math.floor(totalSec / 3600)
  return `${pad2(h)}:${pad2(m)}:${pad2(s)},${pad3(ms)}`
}

/** 秒数转 WebVTT 时间码：HH:MM:SS.mmm */
export function formatVttTime(seconds: number): string {
  return formatSrtTime(seconds).replace(',', '.')
}

/** 秒数转 mm:ss */
export function formatClock(seconds: number): string {
  const totalSec = Math.floor(clampSeconds(seconds))
  const m = Math.floor(totalSec / 60)
  const s = totalSec % 60
  return `${pad2(m)}:${pad2(s)}`
}

function cleanCueText(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(/\n+/g, ' ').trim()
}

export interface SubtitleExportOptions {
  /** 是否把未转写文字的纯语音段也导出为说话人标记（默认跳过空文本；若全部为空则自动保留说话人标记） */
  includeSpeechOnly?: boolean
  /** 是否在台词前附加回合号（如 [R7]） */
  includeRound?: boolean
  /** 最小字幕显示时长（秒），防止一闪而过 */
  minDurationSec?: number
}

function normalizeSubtitleSegments(
  segments: readonly VoiceSegment[],
  opts?: SubtitleExportOptions
): { start: number; end: number; speaker: string; roundNum?: number; text: string }[] {
  const minDur = opts?.minDurationSec ?? 1.2
  const sorted = [...segments].sort((a, b) => a.timeSec - b.timeSec || a.tick - b.tick)
  const hasAnyText = sorted.some((s) => cleanCueText(s.text).length > 0)
  const includeEmpty = opts?.includeSpeechOnly ?? !hasAnyText

  const cues: { start: number; end: number; speaker: string; roundNum?: number; text: string }[] = []
  for (const seg of sorted) {
    const text = cleanCueText(seg.text)
    if (!text && !includeEmpty) continue
    const start = clampSeconds(seg.timeSec)
    const rawEnd = clampSeconds(seg.endSec)
    const end = rawEnd > start + 0.15 ? rawEnd : start + minDur
    cues.push({
      start,
      end,
      speaker: cleanCueText(seg.playerName) || 'Player',
      roundNum: seg.roundNum,
      text: text || '(Voice)'
    })
  }
  return cues
}

/** 生成标准 UTF-8 SRT 字幕文本 */
export function buildSrtSubtitles(
  segments: readonly VoiceSegment[],
  opts?: SubtitleExportOptions
): string {
  const cues = normalizeSubtitleSegments(segments, opts)
  const blocks = cues.map((cue, idx) => {
    const roundPrefix = opts?.includeRound && cue.roundNum ? `[R${cue.roundNum}] ` : ''
    return `${idx + 1}\r\n${formatSrtTime(cue.start)} --> ${formatSrtTime(cue.end)}\r\n${roundPrefix}[${cue.speaker}] ${cue.text}`
  })
  return blocks.join('\r\n\r\n') + (blocks.length > 0 ? '\r\n' : '')
}

/** 生成标准 WebVTT 字幕文本（含 <v Speaker> 标签，适配专业剪辑与播放器） */
export function buildVttSubtitles(
  segments: readonly VoiceSegment[],
  opts?: SubtitleExportOptions
): string {
  const cues = normalizeSubtitleSegments(segments, opts)
  const lines: string[] = ['WEBVTT', '']
  cues.forEach((cue, idx) => {
    const safeSpeaker = cue.speaker.replace(/[<>]/g, '')
    const roundPrefix = opts?.includeRound && cue.roundNum ? `[R${cue.roundNum}] ` : ''
    lines.push(String(idx + 1))
    lines.push(`${formatVttTime(cue.start)} --> ${formatVttTime(cue.end)}`)
    lines.push(`<v ${safeSpeaker}>${roundPrefix}${cue.text}`)
    lines.push('')
  })
  return lines.join('\r\n')
}

/** 生成带时间戳与 Tick 的可读文本转写记录 */
export function buildTxtTranscript(
  voice: readonly VoiceSegment[],
  chat: readonly ChatMessage[],
  opts?: { chatHeader?: string; tickRate?: number }
): string {
  const lines: string[] = []
  const sortedVoice = [...voice].sort((a, b) => a.tick - b.tick)
  for (const v of sortedVoice) {
    const roundTag = v.roundNum ? `R${v.roundNum} ` : ''
    const text = cleanCueText(v.text) || '(Voice)'
    lines.push(`[${formatClock(v.timeSec)} | ${roundTag}Tick ${v.tick}] ${v.playerName}: ${text}`)
  }
  if (chat.length > 0) {
    lines.push('', opts?.chatHeader ?? '── CHAT ──')
    const sortedChat = [...chat].sort((a, b) => a.tick - b.tick)
    const tr = opts?.tickRate && opts.tickRate > 0 ? opts.tickRate : 64
    for (const c of sortedChat) {
      const roundTag = c.roundNum ? `R${c.roundNum} ` : ''
      lines.push(`[${formatClock(c.tick / tr)} | ${roundTag}Tick ${c.tick}] ${c.playerName}: ${cleanCueText(c.text)}`)
    }
  }
  return lines.join('\r\n') + (lines.length > 0 ? '\r\n' : '')
}

/** 生成可复制的书签/剪辑清单与控制台跳转命令 */
export function buildBookmarkPlaylist(
  bookmarks: readonly DemoBookmark[],
  opts?: { mapName?: string; leadInTicks?: number }
): string {
  const lead = opts?.leadInTicks ?? 256
  const sorted = [...bookmarks].sort((a, b) => a.tick - b.tick)
  const header = opts?.mapName ? `# ${opts.mapName} — Clip Queue (${sorted.length})` : `# Clip Queue (${sorted.length})`
  const rows = sorted.map((b, i) => {
    const targetTick = Math.max(0, Math.round(b.tick) - lead)
    const rTag = b.roundNum ? `R${b.roundNum}` : '-'
    const notePart = b.note ? ` — ${cleanCueText(b.note)}` : ''
    return `${i + 1}. [${b.tag.toUpperCase()}] ${rTag} ${formatClock(b.timeSec)} ${b.label}${notePart}\r\n   demo_gototick ${targetTick}`
  })
  return [header, ...rows].join('\r\n') + '\r\n'
}
