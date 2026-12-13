/**
 * 设置持久化（userData/settings.json，原子写）
 */
import { app } from 'electron'
import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { normalizeBackdropMode } from '@shared/appearance'
import type { Settings } from '@shared/types'
import { DEFAULT_SETTINGS } from '@shared/types'
import { decryptSecret, encryptSecret, isEncryptedSecret } from './secretStore'

let cache: Settings | null = null

function settingsPath(): string {
  return join(app.getPath('userData'), 'settings.json')
}

function deepMerge<T>(base: T, patch: object): T {
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) }
  for (const [k, v] of Object.entries(patch as Record<string, unknown>)) {
    const cur = out[k]
    if (
      cur !== null &&
      typeof cur === 'object' &&
      !Array.isArray(cur) &&
      v !== null &&
      typeof v === 'object' &&
      !Array.isArray(v)
    ) {
      out[k] = deepMerge(cur as Record<string, unknown>, v as Record<string, unknown>)
    } else if (v !== undefined) {
      out[k] = v
    }
  }
  return out as T
}

export async function getSettings(): Promise<Settings> {
  if (cache) return cache
  try {
    let raw = await fs.readFile(settingsPath(), 'utf-8')
    if (raw.charCodeAt(0) === 0xfeff) raw = raw.slice(1) // 剥离 UTF-8 BOM
    const parsed = JSON.parse(raw) as Partial<Settings>
    if (process.env['DEBUG_LIBRARY'] === '1') {
      console.log(`[settings] path=${settingsPath()} rawLen=${raw.length} roots=${JSON.stringify((parsed as { libraryRoots?: string[] }).libraryRoots)}`)
    }
    const merged = migrate(deepMerge(DEFAULT_SETTINGS, parsed), parsed)
    const hadPlainSecrets =
      (Boolean(merged.ai?.apiKey) && !isEncryptedSecret(merged.ai.apiKey)) ||
      (Boolean(merged.asr?.cloudApiKey) && !isEncryptedSecret(merged.asr.cloudApiKey))
    cache = await decryptSettingsSecrets(merged)
    // 历史明文密钥在后台静默加密写盘，避免继续明文滞留
    if (hadPlainSecrets) {
      void persistSettingsSnapshot(cache).catch(() => {})
    }
  } catch (err) {
    console.error('[settings] load failed', err)
    cache = structuredClone(DEFAULT_SETTINGS)
  }
  return cache
}

async function decryptSettingsSecrets(s: Settings): Promise<Settings> {
  const aiKey = s.ai?.apiKey ? await decryptSecret(s.ai.apiKey) : ''
  const asrKey = s.asr?.cloudApiKey ? await decryptSecret(s.asr.cloudApiKey) : ''
  return {
    ...s,
    ai: { ...s.ai, apiKey: aiKey },
    asr: { ...s.asr, cloudApiKey: asrKey }
  }
}

async function encryptSettingsForDisk(s: Settings): Promise<Settings> {
  const aiKey = s.ai?.apiKey ? await encryptSecret(s.ai.apiKey) : ''
  const asrKey = s.asr?.cloudApiKey ? await encryptSecret(s.asr.cloudApiKey) : ''
  return {
    ...s,
    ai: { ...s.ai, apiKey: aiKey },
    asr: { ...s.asr, cloudApiKey: asrKey }
  }
}

/**
 * 旧配置迁移。
 * hudMode 曾支持 'addon'，但该模式在引擎层不生效（Panorama 不允许 addon 覆盖官方 HUD 布局、
 * 也不允许 addon 提供 ui script，cs2.exe 更没有 -addon 开关）。留着旧值会让 HUD 静默消失，
 * 所以读到 'addon' 一律纠正为 'inject'。
 */
function migrate(s: Settings, rawParsed?: Partial<Settings>): Settings {
  s.ui = { ...DEFAULT_SETTINGS.ui, ...s.ui, backdrop: normalizeBackdropMode(s.ui?.backdrop) }
  const mode = s.cs2?.hudMode as string | undefined
  if (mode !== 'inject' && mode !== 'off') {
    s.cs2 = { ...s.cs2, hudMode: 'inject' }
  }
  if ((s.cs2?.playMode as string | undefined) !== 'native') {
    s.cs2 = { ...s.cs2, playMode: 'native' }
  }
  if (!s.update) s.update = { checkOnStartup: true }
  // 老用户若已有录像目录且从未显式记录 onboardingDone，则默认视为已完成引导，不打扰升级体验
  if (rawParsed?.ui?.onboardingDone === undefined && (s.libraryRoots?.length ?? 0) > 0) {
    s.ui = { ...s.ui, onboardingDone: true }
  }
  // Groq 曾被当作「推荐免费转写」写进默认配置，但它对国内 IP 是 Cloudflare 整段 403
  // （连不带 key 的请求都 403，换 UA、走代理也一样），留着只会让用户以为转写坏了。
  // 读到这个地址就退回本地引擎并清空地址，让用户自己去填可用的兼容 Whisper 服务。
  if (s.asr?.cloudBaseUrl && s.asr.cloudBaseUrl.includes('groq.com')) {
    s.asr = { ...s.asr, engine: 'local', cloudBaseUrl: '' }
  }
  return s
}

let writeChain: Promise<void> = Promise.resolve()

async function persistSettingsSnapshot(snapshot: Settings): Promise<void> {
  const dir = app.getPath('userData')
  await fs.mkdir(dir, { recursive: true })
  const onDisk = await encryptSettingsForDisk(snapshot)
  const tmp = join(dir, `settings.${process.pid}.${randomUUID()}.tmp`)
  try {
    await fs.writeFile(tmp, JSON.stringify(onDisk, null, 2), 'utf-8')
    await fs.rename(tmp, settingsPath())
  } catch (err) {
    await fs.unlink(tmp).catch(() => {})
    throw err
  }
}

/**
 * 串行化设置写入：所有更新排队执行，避免快速连续 patch 乱序或互相覆盖。
 * 队列尾部吞掉错误，保证一次失败不会让后续写入全部被拒绝。
 */
type SettingsPatch = Omit<Partial<Settings>, 'ui'> & { ui?: Partial<Settings['ui']> }

export function updateSettings(patch: SettingsPatch): Promise<Settings> {
  const run = writeChain.then(async () => {
    const cur = await getSettings()
    const next = deepMerge(cur, patch)
    if (patch.ui !== undefined) {
      next.ui = { ...DEFAULT_SETTINGS.ui, ...next.ui, backdrop: normalizeBackdropMode(next.ui?.backdrop) }
    }
    await persistSettingsSnapshot(next)
    cache = next
    return next
  })
  writeChain = run.then(
    () => undefined,
    () => undefined
  )
  return run
}
