/**
 * 本地敏感密钥加密模块：
 * 使用 Electron safeStorage（Windows 上基于系统当前登录用户 DPAPI）加密 AI / 云端 ASR API Key，
 * 避免明文写入 userData/settings.json；同时兼容旧明文配置自动迁移与无加密环境安全退化。
 */

export const SECRET_PREFIX = 'enc:v1:'

export interface SecretCipher {
  isAvailable(): boolean
  encrypt(plain: string): Buffer
  decrypt(buf: Buffer): string
}

async function resolveDefaultCipher(): Promise<SecretCipher | null> {
  try {
    const { safeStorage } = await import('electron')
    if (!safeStorage) return null
    return {
      isAvailable: () => safeStorage.isEncryptionAvailable(),
      encrypt: (plain) => safeStorage.encryptString(plain),
      decrypt: (buf) => safeStorage.decryptString(buf)
    }
  } catch {
    return null
  }
}

export function isEncryptedSecret(value?: string | null): boolean {
  return typeof value === 'string' && value.startsWith(SECRET_PREFIX)
}

/** 将明文密钥加密为持久化字符串；若系统加密不可用则原样返回（不阻塞用户使用）。 */
export async function encryptSecret(
  plain: string,
  cipherOverride?: SecretCipher | null
): Promise<string> {
  if (!plain || isEncryptedSecret(plain)) return plain
  const cipher = cipherOverride !== undefined ? cipherOverride : await resolveDefaultCipher()
  if (!cipher || !cipher.isAvailable()) return plain
  try {
    return `${SECRET_PREFIX}${cipher.encrypt(plain).toString('base64')}`
  } catch {
    return plain
  }
}

/** 将持久化字符串解密为内存可用明文；若已是旧版明文则直接透传以保证平滑升级。 */
export async function decryptSecret(
  stored: string,
  cipherOverride?: SecretCipher | null
): Promise<string> {
  if (!stored || !isEncryptedSecret(stored)) return stored
  const cipher = cipherOverride !== undefined ? cipherOverride : await resolveDefaultCipher()
  if (!cipher || !cipher.isAvailable()) return ''
  try {
    const raw = Buffer.from(stored.slice(SECRET_PREFIX.length), 'base64')
    return cipher.decrypt(raw)
  } catch {
    return ''
  }
}

/** 判断当前运行环境是否启用了系统密钥加密（供设置页展示安全状态徽章） */
export async function isSecretEncryptionActive(
  cipherOverride?: SecretCipher | null
): Promise<boolean> {
  const cipher = cipherOverride !== undefined ? cipherOverride : await resolveDefaultCipher()
  return Boolean(cipher && cipher.isAvailable())
}
