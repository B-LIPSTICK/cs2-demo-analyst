import { app, dialog, nativeImage, nativeTheme, type BrowserWindow } from 'electron'
import { randomUUID } from 'node:crypto'
import { mkdir, open, rename, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  isBackdropMode,
  normalizeBackdropMode,
  resolveBackdropMode,
  supportsNativeBackdrop,
  type BackdropState,
  type WallpaperPickResult
} from '@shared/appearance'
import { getSettings, updateSettings } from './settings'

export const CLEAR_WINDOW_BACKGROUND = '#00000000'
export const supportsWindowAlpha = supportsNativeBackdrop(process.platform, process.getSystemVersion())

const CACHE_FILE = 'appearance-wallpaper.jpg'
const MAX_INPUT_BYTES = 16 * 1024 * 1024
const MAX_CACHE_BYTES = 4 * 1024 * 1024
const MAX_PIXELS = 40_000_000
const MAX_EDGE = 2560
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

type ImageReadResult = { bytes: Buffer } | 'invalid' | 'too-large'

/** 按明确上限读取普通文件；用户选择的文件在读取期间增长时也不会突破上限。 */
async function readImageFile(path: string, maxBytes: number): Promise<ImageReadResult> {
  const file = await open(path, 'r')
  try {
    const info = await file.stat()
    const { size } = info
    if (!info.isFile() || size < 12) return 'invalid'
    if (size > maxBytes) return 'too-large'

    const bytes = Buffer.allocUnsafe(size + 1)
    let offset = 0
    while (offset < bytes.length) {
      const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset)
      if (bytesRead === 0) break
      offset += bytesRead
    }
    if (offset > maxBytes) return 'too-large'
    return offset === size ? { bytes: bytes.subarray(0, size) } : 'invalid'
  } finally {
    await file.close()
  }
}

/** 在交给解码器前核验 PNG/JPEG 文件头及像素上限，不依赖文件扩展名。 */
function imageDimensions(bytes: Buffer): { width: number; height: number } | undefined {
  if (bytes.length >= 24 && bytes.subarray(0, 8).equals(PNG_SIGNATURE)) {
    if (bytes.readUInt32BE(8) !== 13 || bytes.toString('ascii', 12, 16) !== 'IHDR') return
    return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }
  }
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return

  for (let offset = 2; offset + 3 < bytes.length; ) {
    if (bytes[offset++] !== 0xff) return
    while (bytes[offset] === 0xff) offset++
    const marker = bytes[offset++]
    if (marker === 0xda || marker === 0xd9 || offset + 2 > bytes.length) return
    if (marker === 0x01) continue
    const length = bytes.readUInt16BE(offset)
    if (length < 2 || offset + length > bytes.length) return
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      if (length < 8) return
      return { width: bytes.readUInt16BE(offset + 5), height: bytes.readUInt16BE(offset + 3) }
    }
    offset += length
  }
}

function wallpaperJpeg(bytes: Buffer): ImageReadResult {
  const dimensions = imageDimensions(bytes)
  if (!dimensions || dimensions.width === 0 || dimensions.height === 0) return 'invalid'
  if (dimensions.width * dimensions.height > MAX_PIXELS) return 'too-large'

  const image = nativeImage.createFromBuffer(bytes)
  if (image.isEmpty()) return 'invalid'
  const { width, height } = image.getSize()
  const resized = Math.max(width, height) > MAX_EDGE
    ? image.resize(width >= height ? { width: MAX_EDGE } : { height: MAX_EDGE })
    : image
  const jpeg = resized.toJPEG(88)
  if (jpeg.length === 0) return 'invalid'
  if (jpeg.length > MAX_CACHE_BYTES) return 'too-large'
  return { bytes: jpeg }
}

async function cachedWallpaper(): Promise<Buffer | null> {
  try {
    const result = await readImageFile(join(app.getPath('userData'), CACHE_FILE), MAX_CACHE_BYTES)
    if (typeof result === 'string' || result.bytes[0] !== 0xff || result.bytes[1] !== 0xd8) return null
    const dims = imageDimensions(result.bytes)
    if (!dims?.width || !dims.height || Math.max(dims.width, dims.height) > MAX_EDGE) return null
    return nativeImage.createFromBuffer(result.bytes).isEmpty() ? null : result.bytes
  } catch {
    // 文件不存在、损坏或不可读时回退到纯色，不更改已选模式。
    return null
  }
}

async function replaceWallpaper(bytes: Buffer): Promise<void> {
  const dir = app.getPath('userData')
  await mkdir(dir, { recursive: true })
  const temp = join(dir, `appearance-${randomUUID()}.tmp`)
  try {
    await writeFile(temp, bytes, { flag: 'wx' })
    await rename(temp, join(dir, CACHE_FILE))
  } catch (error) {
    await unlink(temp).catch(() => {})
    throw error
  }
}

export function createAppearanceController(getWindow: () => BrowserWindow | null) {
  let queue: Promise<unknown> = Promise.resolve()
  let picking = false
  let cache: Buffer | null | undefined
  let cacheUrl: string | undefined
  let applied: { win: BrowserWindow; system: boolean; theme: 'light' | 'dark' } | undefined
  let published: { win: BrowserWindow; backdrop: BackdropState } | undefined

  function serialize<T>(action: () => Promise<T>): Promise<T> {
    const run = queue.then(action)
    queue = run.catch(() => {})
    return run
  }

  async function getCache(): Promise<Buffer | null> {
    if (cache === undefined) cache = await cachedWallpaper()
    return cache
  }

  async function apply() {
    const settings = await getSettings()
    const mode = normalizeBackdropMode(settings.ui?.backdrop)
    const theme = settings.ui?.theme === 'light' ? 'light' : 'dark'
    if (nativeTheme.themeSource !== theme) nativeTheme.themeSource = theme
    const customAvailable = Boolean(await getCache())
    const candidate = getWindow()
    const win = candidate && !candidate.isDestroyed() ? candidate : null
    let systemAvailable = Boolean(
      win && supportsWindowAlpha &&
      !nativeTheme.prefersReducedTransparency &&
      !nativeTheme.shouldUseHighContrastColors &&
      !nativeTheme.inForcedColorsMode
    )
    let effective = resolveBackdropMode(mode, systemAvailable, customAvailable)

    if (win) {
      const system = effective === 'system'
      const solidColor = theme === 'light' ? '#ECEEF2' : '#090A0D'
      if (applied?.win !== win || applied.system !== system || applied.theme !== theme) {
        try {
          // 分层窗口在创建时开启；切换底色即可保留当前页面和窗口尺寸，不添加 DWM 着色层。
          win.setBackgroundColor(system ? CLEAR_WINDOW_BACKGROUND : solidColor)
          applied = { win, system, theme }
        } catch (error) {
          console.warn('[appearance] applying backdrop failed', error)
          try {
            win.setBackgroundColor(solidColor)
          } catch {
            // 即使原生回退失败，渲染层收到纯色模式后也会覆盖一个实色画布。
          }
          applied = undefined
          systemAvailable = false
          effective = resolveBackdropMode(mode, false, customAvailable)
        }
      }
    }

    const backdrop: BackdropState = { mode, effective, systemAvailable, customAvailable }
    if (effective === 'custom' && cache) {
      cacheUrl ??= `data:image/jpeg;base64,${cache.toString('base64')}`
      backdrop.customImage = cacheUrl
    }
    if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) {
      const previous = published?.win === win ? published.backdrop : undefined
      if (!previous || previous.mode !== backdrop.mode || previous.effective !== backdrop.effective ||
          previous.systemAvailable !== backdrop.systemAvailable || previous.customAvailable !== backdrop.customAvailable ||
          previous.customImage !== backdrop.customImage) {
        win.webContents.send('appearance:backdrop', { backdrop })
        published = { win, backdrop }
      }
    }
    return backdrop
  }

  const refresh = () => serialize(apply)

  return {
    refresh,
    releaseWindow(win: BrowserWindow) {
      if (applied?.win === win) applied = undefined
      if (published?.win === win) published = undefined
    },
    observeSystem() {
      const onUpdated = () => void refresh().catch((error) => console.warn('[appearance] refresh failed', error))
      nativeTheme.on('updated', onUpdated)
      return () => nativeTheme.off('updated', onUpdated)
    },
    async setBackdrop(value: unknown): Promise<void> {
      if (!isBackdropMode(value)) throw new TypeError('Invalid backdrop mode')
      await serialize(async () => {
        if (value === 'custom' && !(await getCache())) throw new Error('No custom wallpaper')
        const settings = await getSettings()
        if (normalizeBackdropMode(settings.ui?.backdrop) !== value) {
          await updateSettings({ ui: { backdrop: value } })
        }
        await apply()
      })
    },
    async pickWallpaper(): Promise<WallpaperPickResult> {
      const win = getWindow()
      if (!win || win.isDestroyed() || picking) return 'cancelled'
      picking = true
      try {
        const zh = (await getSettings()).language !== 'en'
        const selection = await dialog.showOpenDialog(win, {
          title: zh ? '选择窗口壁纸' : 'Choose a window wallpaper',
          filters: [{ name: zh ? '壁纸图片（PNG、JPEG）' : 'Wallpaper images (PNG, JPEG)', extensions: ['png', 'jpg', 'jpeg'] }],
          properties: ['openFile', 'dontAddToRecent']
        })
        if (selection.canceled || !selection.filePaths[0]) return 'cancelled'
        const source = await readImageFile(selection.filePaths[0], MAX_INPUT_BYTES)
        if (typeof source === 'string') return source
        const jpeg = wallpaperJpeg(source.bytes)
        if (typeof jpeg === 'string') return jpeg

        await serialize(async () => {
          const previous = await getCache()
          await replaceWallpaper(jpeg.bytes)
          try {
            const settings = await getSettings()
            if (normalizeBackdropMode(settings.ui?.backdrop) !== 'custom') {
              await updateSettings({ ui: { backdrop: 'custom' } })
            }
          } catch (error) {
            // 设置落盘失败时也恢复原缓存，这样下次启动不会显示一张未提交的新图片。
            if (previous) await replaceWallpaper(previous)
            else await unlink(join(app.getPath('userData'), CACHE_FILE))
            throw error
          }
          cache = jpeg.bytes
          cacheUrl = undefined
          await apply()
        })
        return 'selected'
      } catch (error) {
        // 选图路径来自用户文件系统，别写入可能外发的诊断日志。
        console.warn('[appearance] selecting wallpaper failed', (error as NodeJS.ErrnoException)?.code ?? 'unknown')
        return 'failed'
      } finally {
        picking = false
      }
    }
  }
}
