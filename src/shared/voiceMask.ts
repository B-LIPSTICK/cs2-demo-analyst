/**
 * 语音槽位（Voice Slot）与 64 位语音静音掩码（Voice Mask）纯领域模块。
 *
 * 统一主进程与渲染层的槽位校验、掩码编解码与静音名单归约，避免跨进程双写口径漂移：
 * - slot 0~31 对应 tv_listen_voice_indices 的 bit 0~31
 * - slot 32~63 对应 tv_listen_voice_indices_h 的 bit 0~31
 * - bit = 1 表示可听，bit = 0 表示静音；全员可听为 low = -1, high = -1 (0xFFFFFFFF)
 */

export interface VoiceMask {
  low: number
  high: number
}

export interface ComputedVoiceMask extends VoiceMask {
  unknownSlots: string[]
}

export interface VoiceSlotPlayer {
  steamId?: string
  name: string
  slot?: number
  team?: 'T' | 'CT' | string
}

/** 判断选手是否具有可用于 tv_listen_voice_indices 的有效语音槽位 (0~63)。 */
export function hasUsableVoiceSlot(player?: { slot?: number } | null): boolean {
  return (
    !!player &&
    typeof player.slot === 'number' &&
    Number.isInteger(player.slot) &&
    player.slot >= 0 &&
    player.slot < 64
  )
}

/** 判断选手是否命中当前静音名单（按 steamId 或昵称匹配）。 */
export function isPlayerMuted(
  player: { steamId?: string; name: string } | null | undefined,
  muted: ReadonlySet<string>
): boolean {
  if (!player || muted.size === 0) return false
  return (
    (player.steamId ? muted.has(player.steamId) : false) ||
    (player.name ? muted.has(player.name) : false)
  )
}

/**
 * 根据选手列表与静音名单，计算 CS2 GOTV 语音位掩码。
 * 槽位未知的静音选手直接跳过并记录在 unknownSlots 中：宁可不静音，也不能发送错误 bit 误伤他人。
 */
export function computeVoiceMask(
  players: readonly VoiceSlotPlayer[],
  muted: ReadonlySet<string> | readonly string[]
): ComputedVoiceMask {
  const mutedSet = muted instanceof Set ? muted : new Set(muted)
  if (mutedSet.size === 0) {
    return { low: -1, high: -1, unknownSlots: [] }
  }

  let low = 0xffffffff
  let high = 0xffffffff
  const unknownSlots = new Set<string>()

  for (const p of players) {
    if (!isPlayerMuted(p, mutedSet)) continue
    if (!hasUsableVoiceSlot(p)) {
      unknownSlots.add(p.name || p.steamId || '未知选手')
      continue
    }
    const slot = p.slot as number
    if (slot < 32) {
      low = (low & ~(1 << slot)) >>> 0
    } else {
      high = (high & ~(1 << (slot - 32))) >>> 0
    }
  }

  return { low: low | 0, high: high | 0, unknownSlots: [...unknownSlots] }
}

/**
 * 从 tv_listen_voice_indices 位掩码反解静音槽位（供游戏内 Voice HUD 标记/隐藏）。
 * 只统计 pulsesBySlot 中实际出现语音的 slot，避免把无关位写入 HUD 数据。
 */
export function deriveMutedSlots(
  pulsesBySlot: Record<string, number[]>,
  mask?: VoiceMask | null
): number[] {
  if (!mask) return []
  const low = Number.isFinite(Number(mask.low)) ? Number(mask.low) >>> 0 : 0xffffffff
  const high = Number.isFinite(Number(mask.high)) ? Number(mask.high) >>> 0 : 0xffffffff
  const result: number[] = []
  for (const key of Object.keys(pulsesBySlot)) {
    const slot = Number(key)
    if (!Number.isInteger(slot) || slot < 0 || slot >= 64) continue
    const word = slot < 32 ? low : high
    const bit = slot < 32 ? slot : slot - 32
    if (((word >>> bit) & 1) === 0) result.push(slot)
  }
  result.sort((a, b) => a - b)
  return result
}

/** 格式化 CS2 控制台静音命令（用于手动粘贴或 VConsole 不可用时的剪贴板兜底）。 */
export function formatVoiceMaskCommand(mask: VoiceMask): string {
  return `tv_listen_voice_indices ${mask.low}; tv_listen_voice_indices_h ${mask.high}`
}

export type TogglePlayerMuteOutcome =
  | { ok: false; reason: 'empty-key' | 'unknown-slot'; nextList: string[] }
  | { ok: true; action: 'muted' | 'unmuted'; nextList: string[] }

/** 切换单个选手的静音状态：槽位未知且尚未静音时拒绝；已有旧静音记录时仍允许解除。 */
export function togglePlayerMuteList(
  currentList: readonly string[],
  player: VoiceSlotPlayer
): TogglePlayerMuteOutcome {
  const key = player.steamId || player.name
  if (!key) return { ok: false, reason: 'empty-key', nextList: [...currentList] }
  const isAlready =
    currentList.includes(key) ||
    (!!player.name && currentList.includes(player.name)) ||
    (!!player.steamId && currentList.includes(player.steamId))
  if (!hasUsableVoiceSlot(player) && !isAlready) {
    return { ok: false, reason: 'unknown-slot', nextList: [...currentList] }
  }
  const nextList = isAlready
    ? currentList.filter((x) => x !== key && x !== player.name && x !== player.steamId)
    : [...currentList, key]
  return { ok: true, action: isAlready ? 'unmuted' : 'muted', nextList }
}

export interface BulkMuteOutcome {
  ok: boolean
  mutedCount: number
  skippedCount: number
  nextList: string[]
}

/** 一键静音全部拥有有效槽位的选手。 */
export function muteAllPlayersList(players: readonly VoiceSlotPlayer[]): BulkMuteOutcome {
  const muteable = players.filter((p) => hasUsableVoiceSlot(p))
  const skippedCount = players.length - muteable.length
  if (muteable.length === 0) {
    return { ok: false, mutedCount: 0, skippedCount, nextList: [] }
  }
  const nextList = muteable.map((p) => p.steamId || p.name).filter(Boolean)
  return { ok: true, mutedCount: muteable.length, skippedCount, nextList }
}

/** 判断指定阵营内有有效槽位的选手是否全部处于静音状态。 */
export function isTeamAllMuted(
  players: readonly VoiceSlotPlayer[],
  team: 'T' | 'CT',
  muted: ReadonlySet<string>
): boolean {
  const teamPlayers = players.filter((p) => p.team === team && hasUsableVoiceSlot(p))
  if (teamPlayers.length === 0) return false
  return teamPlayers.every((p) => isPlayerMuted(p, muted))
}

export type ToggleTeamMuteOutcome =
  | { ok: false; reason: 'empty-team' | 'all-unknown-slots'; nextList: string[] }
  | { ok: true; action: 'muted' | 'unmuted'; skippedCount: number; nextList: string[] }

/** 按阵营切换静音：若全员已静音则恢复（顺带清除历史无槽位残留），否则静音所有有效槽位选手。 */
export function toggleTeamMuteList(
  currentList: readonly string[],
  players: readonly VoiceSlotPlayer[],
  team: 'T' | 'CT'
): ToggleTeamMuteOutcome {
  const allTeamPlayers = players.filter((p) => p.team === team)
  if (allTeamPlayers.length === 0) {
    return { ok: false, reason: 'empty-team', nextList: [...currentList] }
  }
  const muteable = allTeamPlayers.filter((p) => hasUsableVoiceSlot(p))
  if (muteable.length === 0) {
    return { ok: false, reason: 'all-unknown-slots', nextList: [...currentList] }
  }
  const skippedCount = allTeamPlayers.length - muteable.length
  const mutedSet = new Set(currentList)
  const allMuted = muteable.every((p) => isPlayerMuted(p, mutedSet))
  if (allMuted) {
    const nextList = currentList.filter(
      (x) => !allTeamPlayers.some((p) => x === p.steamId || x === p.name)
    )
    return { ok: true, action: 'unmuted', skippedCount: 0, nextList }
  }
  const teamKeys = muteable.map((p) => p.steamId || p.name).filter(Boolean)
  const nextList = [...new Set([...currentList, ...teamKeys])]
  return { ok: true, action: 'muted', skippedCount, nextList }
}
