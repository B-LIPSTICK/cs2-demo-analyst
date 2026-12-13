/**
 * 一键脱敏故障诊断包构建器：
 * 汇总应用版本、系统环境、脱敏设置（自动隐藏全部 API Key）、Steam 安全检查结果、
 * 引擎就绪状态、资料库统计与最近错误日志，方便用户遇到问题时一键导出排查。
 */
import os from 'node:os'
import type { DemoMeta, Settings, SteamSafetyReport } from '@shared/types'

export interface DiagnosticLogEntry {
  at: string
  scope: string
  message: string
}

const MAX_LOGS = 80
const recentLogs: DiagnosticLogEntry[] = []

export function recordDiagnosticLog(scope: string, message: string): void {
  recentLogs.push({
    at: new Date().toISOString(),
    scope,
    message: String(message).slice(0, 600)
  })
  if (recentLogs.length > MAX_LOGS) {
    recentLogs.splice(0, recentLogs.length - MAX_LOGS)
  }
}

export function redactSettings(settings: Settings): Record<string, unknown> {
  return {
    language: settings.language,
    ui: settings.ui,
    libraryRootsCount: settings.libraryRoots?.length ?? 0,
    asr: {
      engine: settings.asr?.engine,
      localModel: settings.asr?.localModel,
      cloudBaseUrl: settings.asr?.cloudBaseUrl,
      cloudModel: settings.asr?.cloudModel,
      cloudApiKeySet: Boolean(settings.asr?.cloudApiKey),
      language: settings.asr?.language
    },
    ai: {
      baseUrl: settings.ai?.baseUrl,
      model: settings.ai?.model,
      apiKeySet: Boolean(settings.ai?.apiKey)
    },
    cs2: {
      installPathConfigured: Boolean(settings.cs2?.installPath),
      hudMode: settings.cs2?.hudMode,
      playMode: settings.cs2?.playMode,
      vconsolePort: settings.cs2?.vconsolePort,
      hasCustomLaunchArgs: Boolean(settings.cs2?.launchArgs?.trim())
    },
    overlay: {
      enabled: settings.overlay?.enabled,
      muteHudMode: settings.overlay?.muteHudMode,
      mutedPlayersCount: settings.overlay?.mutedPlayers?.length ?? 0
    },
    update: settings.update
  }
}

export function buildDiagnosticBundle(input: {
  appVersion: string
  electronVersion?: string
  settings: Settings
  steamSafety: SteamSafetyReport | null
  engines: Record<string, boolean>
  demos: readonly DemoMeta[]
  secretEncrypted: boolean
}): string {
  const statusCounts: Record<string, number> = {}
  let voiceReadyCount = 0
  for (const d of input.demos) {
    statusCounts[d.status] = (statusCounts[d.status] ?? 0) + 1
    if (d.hasVoice) voiceReadyCount++
  }

  const payload = {
    generatedAt: new Date().toISOString(),
    app: {
      name: 'CS2 Demo Analyst',
      version: input.appVersion,
      electron: input.electronVersion ?? process.versions.electron ?? 'unknown',
      node: process.versions.node,
      secretEncryptionActive: input.secretEncrypted
    },
    system: {
      platform: os.platform(),
      release: os.release(),
      arch: os.arch(),
      cpuCount: os.cpus().length,
      totalMemGB: Number((os.totalmem() / 1024 / 1024 / 1024).toFixed(1))
    },
    settings: redactSettings(input.settings),
    steamSafety: input.steamSafety,
    engines: input.engines,
    librarySummary: {
      totalDemos: input.demos.length,
      voiceDemos: voiceReadyCount,
      byStatus: statusCounts
    },
    recentLogs: [...recentLogs]
  }
  return JSON.stringify(payload, null, 2) + '\n'
}
