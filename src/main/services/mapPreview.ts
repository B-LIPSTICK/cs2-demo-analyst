import { open } from 'node:fs/promises'
import { join } from 'node:path'
import { crc32 } from 'node:zlib'
import { isMapId, type MapId } from '@shared/maps'
import { VPK_EMBEDDED_ARCHIVE_INDEX, VPK_ENTRY_TERMINATOR, VPK_SIGNATURE } from './vpk'

const PREVIEW_PATH = 'panorama/images/map_icons/screenshots'
const WALLPAPER_MAPS = new Set<MapId>(['de_nuke', 'cs_office'])
const HEADER = 28 // VPK v2
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')
const IEND = Buffer.from('0000000049454e44ae426082', 'hex')

interface PreviewEntry {
  file: string
  position: number
  size: number
  checksum: number
  height: number
}

/** 按区间读，绝不将整个分卷载入内存，也不在游戏目录解包。 */
async function readRange(path: string, position: number, size: number) {
  const file = await open(path, 'r')
  try {
    const bytes = Buffer.allocUnsafe(size)
    let done = 0
    while (done < size) {
      const result = await file.read(bytes, done, size - done, position + done)
      if (!result.bytesRead) throw new Error('Incomplete VPK entry')
      done += result.bytesRead
    }
    return bytes
  } finally {
    await file.close()
  }
}

async function indexPreviews(install: string | null) {
  const entries = new Map<MapId, PreviewEntry[]>()
  if (!install) return entries
  const dir = join(install, 'game', 'csgo')
  const index = join(dir, 'pak01_dir.vpk')
  const header = await readRange(index, 0, HEADER)
  const length = header.readUInt32LE(8)
  if (header.readUInt32LE(0) !== VPK_SIGNATURE || header.readUInt32LE(4) !== 2 || length > 32 * 1024 * 1024) return entries
  const tree = await readRange(index, HEADER, length)

  // 从同一份目录索引读取各档位置，仅为两张内置壁纸记录 1080p 条目。
  for (const height of [1080, 720, 360]) {
    const prefix = `\0${PREVIEW_PATH}/${height}p\0`
    const start = tree.indexOf(prefix)
    if (start < 0) continue
    let p = start + prefix.length
    while (p < length && tree[p] !== 0) {
      const end = tree.indexOf(0, p)
      if (end < p || end - p > 255 || end + 19 > length) break
      const name = tree.toString('utf8', p, end)
      const at = end + 1
      if (tree.readUInt16LE(at + 16) !== VPK_ENTRY_TERMINATOR) break
      const preload = tree.readUInt16LE(at + 4)
      p = at + 18 + preload
      if (preload !== 0 || !name.endsWith('_png')) continue
      const id = name.slice(0, -4)
      if (!isMapId(id) || (height === 1080 && !WALLPAPER_MAPS.has(id))) continue
      const size = tree.readUInt32LE(at + 12)
      if (size < 64 || size > 5 * 1024 * 1024) continue
      const archive = tree.readUInt16LE(at + 6)
      const embedded = archive === VPK_EMBEDDED_ARCHIVE_INDEX
      const file = embedded ? index : join(dir, `pak01_${String(archive).padStart(3, '0')}.vpk`)
      const position = tree.readUInt32LE(at + 8) + (embedded ? HEADER + length : 0)
      const options = entries.get(id) ?? []
      options.push({ file, position, size, height, checksum: tree.readUInt32LE(at) })
      entries.set(id, options)
    }
  }
  return entries
}

async function loadPreview(entries: PreviewEntry[], wallpaper: boolean) {
  for (const { file, position, size, height, checksum } of entries) {
    if (height === 1080 && !wallpaper) continue
    const entry = await readRange(file, position, size).catch(() => null)
    if (!entry || crc32(entry) !== checksum) continue
    // Panorama 的 vtex_c 头部声明资源区长度，后面紧接原始 PNG。其他纹理格式不尝试解码。
    const offset = entry.readUInt32LE(0)
    if (offset < 16 || offset > size - 45) continue
    const image = entry.subarray(offset)
    if (!image.subarray(0, PNG.length).equals(PNG) || !image.subarray(-IEND.length).equals(IEND)) continue
    if (image.readUInt32BE(16) !== height * 16 / 9 || image.readUInt32BE(20) !== height) continue
    return image
  }
  return null
}

export function createMapPreviewReader(locate: () => Promise<string | null>) {
  let index: ReturnType<typeof indexPreviews> | undefined
  const requests = new Map<string, ReturnType<typeof loadPreview>>()

  async function read(id: string, wallpaper = false) {
    if (!isMapId(id) || (wallpaper && !WALLPAPER_MAPS.has(id))) return null
    // 壁纸和卡片可能同时加载同一地图，只合并相同用途的在途请求。
    const key = wallpaper ? `wallpaper:${id}` : id
    const pending = requests.get(key)
    if (pending) return pending
    index ??= locate().then(indexPreviews).catch(() => new Map())
    const result = index.then((entries) => loadPreview(entries.get(id) ?? [], wallpaper))
    requests.set(key, result)
    try {
      return await result
    } finally {
      if (requests.get(key) === result) requests.delete(key)
    }
  }

  return {
    read,
    async readUrl(url: string) {
      const match = /^cs2-map:\/\/local\/([a-z0-9_]+)\.png(?:\?(v=\d+|wallpaper=1))?$/.exec(url)
      return match ? read(match[1], match[2] === 'wallpaper=1') : null
    },
    reset() {
      index = undefined
      requests.clear()
    }
  }
}
