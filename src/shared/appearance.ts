export const SOLID_BACKDROP = 'solid' as const
export const DYNAMIC_BACKDROP = 'dynamic' as const
export const WALLPAPER_MODES = ['duet', 'prism', 'nuke', 'office'] as const
export type WallpaperMode = (typeof WALLPAPER_MODES)[number]
export type BackdropMode = 'system' | typeof SOLID_BACKDROP | typeof DYNAMIC_BACKDROP | 'custom' | WallpaperMode

export interface BackdropState {
  mode: BackdropMode
  effective: BackdropMode
  systemAvailable: boolean
  customAvailable: boolean
  customImage?: string
}

export type WallpaperPickResult = 'selected' | 'cancelled' | 'invalid' | 'too-large' | 'failed'

export function isWallpaperMode(value: unknown): value is WallpaperMode {
  return WALLPAPER_MODES.some((mode) => mode === value)
}

export function isBackdropMode(value: unknown): value is BackdropMode {
  return value === 'system' || value === SOLID_BACKDROP || value === DYNAMIC_BACKDROP || value === 'custom' || isWallpaperMode(value)
}

export function normalizeBackdropMode(value: unknown): BackdropMode {
  if (value === undefined) return 'duet'
  // 旧内置壁纸已撤下。保留当时「不透出桌面」的选择，不把历史用户切回系统透明。
  if (value === 'tahoe' || value === 'sonoma' || value === 'horizon' || value === 'titanium') {
    return SOLID_BACKDROP
  }
  return isBackdropMode(value) ? value : 'system'
}

/** Windows 10+ 使用窗口 Alpha 合成，不依赖 Windows 11 的 DWM 系统背景材质。 */
export function supportsNativeBackdrop(platform: string, systemVersion: string): boolean {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:\.\d+)?$/.exec(systemVersion)
  return platform === 'win32' && Boolean(match && Number(match[1]) >= 10 && Number(match[3]) >= 10240)
}

export function resolveBackdropMode(
  mode: BackdropMode,
  systemAvailable: boolean,
  customAvailable: boolean
): BackdropMode {
  if ((mode === 'system' && !systemAvailable) || (mode === 'custom' && !customAvailable)) {
    return SOLID_BACKDROP
  }
  return mode
}
