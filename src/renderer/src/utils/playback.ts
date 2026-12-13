/**
 * 渲染层统一的 CS2 回放跳转与实时静音协调模块。
 *
 * - 统一详情页、转写页、AI 页的点击行为：
 *   1. 若被动 VConsole 已连接且指定 tick，直接发送 demo_gototick；
 *   2. 若 CS2 运行中但未直连控制台，复制指令到剪贴板并提示按 ~ 粘贴；
 *   3. 若 CS2 未运行，直接传 demoId + startTick 交主进程算静音掩码并拉起 CS2，同时统一提示未知槽位与启动报错。
 * - 完整保留「看录像时外面点静音、游戏内立即生效」通道（走 live.setVoiceMask + 剪贴板兜底）。
 */
import { DEFAULT_SETTINGS, type PlayerInfo, type Settings } from '@shared/types'
import { computeVoiceMask, formatVoiceMaskCommand } from '@shared/voiceMask'
import type { TKey } from '@/i18n'
import { zh } from '@/i18n/zh'

function resolveMsg(t: ((k: TKey) => string) | undefined, key: TKey, vars?: Record<string, string | number>): string {
  const raw = t ? t(key) : zh[key]
  let out = raw === key ? zh[key] : raw
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      out = out.replaceAll(`{${k}}`, String(v))
    }
  }
  return out
}

export interface PlaybackToast {
  push: (msg: string, tone?: 'ok' | 'warn' | 'err') => void
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

/** 统一的保存静音名单辅助（避免各处手写默认 overlay 兜底对象）。 */
export function saveMutedPlayersSetting(
  currentSettings: Settings | null,
  nextMutedKeys: string[]
): Promise<Settings> {
  return window.api.settings.set({
    overlay: {
      ...(currentSettings?.overlay ?? DEFAULT_SETTINGS.overlay),
      mutedPlayers: nextMutedKeys
    }
  })
}

/**
 * 统一的录像播放 / 时刻跳转入口（详情页、转写页、AI 页共用）：
 * - CS2 未运行时：直接带上当前静音名单拉起 CS2 并跳到目标 tick；
 * - CS2 运行中：若被动控制台已直连则直接跳 tick，否则复制指令提示按 ~ 粘贴。
 */
export async function playOrJumpDemo(opts: {
  demoId?: string
  demoPath?: string
  tick?: number
  toast: PlaybackToast
  t: (k: TKey) => string
}): Promise<void> {
  const { demoId, demoPath, toast, t } = opts
  const targetTick =
    typeof opts.tick === 'number' && opts.tick > 0 ? Math.round(opts.tick) : undefined

  if (targetTick !== undefined) {
    const jumped = await window.api.live.jumpTick(targetTick).catch(() => false)
    if (jumped) {
      toast.push(t('common.jumpDirectSuccess').replace('{tick}', String(targetTick)))
      return
    }
  }

  const cmd =
    targetTick !== undefined
      ? `demo_gototick ${targetTick}`
      : demoPath
        ? `playdemo "${demoPath}"`
        : ''
  if (cmd) {
    await copyToClipboard(cmd)
  }

  const status = await window.api.live.getStatus().catch(() => null)
  if (status?.cs2Running) {
    if (cmd) {
      toast.push(t('common.jumpCopiedRunning').replace('{cmd}', cmd), 'warn')
    }
    return
  }

  if (!demoId && !demoPath) {
    if (cmd) toast.push(t('common.jumpCopied').replace('{cmd}', cmd))
    return
  }

  const s = await window.api.settings.get().catch(() => null)
  const hudMode = s?.cs2?.hudMode ?? 'inject'
  if (hudMode !== 'off') {
    toast.push(t('detail.voiceHudPreparing'))
  }

  const r = await window.api.live.launch({
    demoId,
    playDemoPath: demoPath,
    startTick: targetTick
  })

  if (r.unknownMuteSlots && r.unknownMuteSlots.length > 0) {
    toast.push(
      resolveMsg(t, 'playback.unknownMuteSlots', { names: r.unknownMuteSlots.join(', ') }),
      'warn'
    )
  }

  if (r.ok) {
    if (targetTick !== undefined) {
      toast.push(t('common.jumpLaunched').replace('{tick}', String(targetTick)))
    } else {
      toast.push(t('detail.playLaunched'))
    }
  } else {
    toast.push(r.error ?? t('common.error'), 'warn')
  }
}

/**
 * 看录像时外面点静音、游戏内立即生效：
 * 向运行中的 CS2 下发 tv_listen_voice_indices；若未加 -vconsole 则自动复制命令兜底。
 */
export async function syncLiveVoiceMask(opts: {
  players: readonly PlayerInfo[]
  mutedKeys: readonly string[]
  toast: PlaybackToast
  t?: (k: TKey) => string
}): Promise<void> {
  const mask = computeVoiceMask(opts.players, opts.mutedKeys)
  const unknownNote =
    mask.unknownSlots.length > 0
      ? resolveMsg(opts.t, 'playback.unknownSkippedSuffix', { names: mask.unknownSlots.join(', ') })
      : ''
  const status = await window.api.live.getStatus().catch(() => null)
  if (!status?.cs2Running) return

  const res = await window.api.live
    .setVoiceMask({ low: mask.low, high: mask.high })
    .catch(() => null)
  if (res?.sent) {
    opts.toast.push(
      resolveMsg(opts.t, 'playback.maskSentLive', { low: mask.low, note: unknownNote }),
      mask.unknownSlots.length > 0 ? 'warn' : undefined
    )
  } else if (res?.cmd) {
    await copyToClipboard(res.cmd)
    opts.toast.push(
      resolveMsg(opts.t, 'playback.maskCopiedLive', { cmd: res.cmd, note: unknownNote }),
      'warn'
    )
  }
}

/** 复制当前对局的 GOTV 语音消音命令到剪贴板。 */
export async function copyVoiceMaskCommandToClipboard(opts: {
  players: readonly PlayerInfo[]
  muted: ReadonlySet<string>
  toast: PlaybackToast
  t?: (k: TKey) => string
}): Promise<void> {
  const mask = computeVoiceMask(opts.players, opts.muted)
  const cmd = formatVoiceMaskCommand(mask)
  const unknownNote =
    mask.unknownSlots.length > 0
      ? resolveMsg(opts.t, 'playback.unknownManualSuffix', { names: mask.unknownSlots.join(', ') })
      : ''
  const ok = await copyToClipboard(cmd)
  if (ok) {
    opts.toast.push(
      resolveMsg(opts.t, 'playback.maskCopiedManual', { cmd, note: unknownNote }),
      mask.unknownSlots.length > 0 ? 'warn' : undefined
    )
  } else {
    opts.toast.push(resolveMsg(opts.t, 'playback.copyFailed'), 'err')
  }
}
