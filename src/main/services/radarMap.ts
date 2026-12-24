import { open } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'
import { crc32, deflate } from 'node:zlib'
import { mapId } from '../../shared/maps'
import { VPK_EMBEDDED_ARCHIVE_INDEX, VPK_ENTRY_TERMINATOR, VPK_SIGNATURE } from './vpk'
import { decodeRadarTexture } from './radarTexture'

export interface RadarMap {
  image: string
  /** 俯视图的世界左上角；scale 的单位为世界坐标 / 逻辑像素（1024 × 1024）。 */
  posX: number
  posY: number
  scale: number
  source: string
}

const VPK_HEADER = 28
const PNG_HEADER = Buffer.from('89504e470d0a1a0a', 'hex')
const compress = promisify(deflate)

/** 与 mapPreview 使用相同的 v2 分卷布局，只读取目录和两个指定条目。 */
async function range(file: string, offset: number, length: number): Promise<Buffer> {
  const handle = await open(file, 'r')
  try {
    const b = Buffer.allocUnsafe(length)
    let done = 0
    while (done < length) {
      const { bytesRead } = await handle.read(b, done, length - done, offset + done)
      if (!bytesRead) throw new Error('Incomplete CS2 resource')
      done += bytesRead
    }
    return b
  } finally {
    await handle.close()
  }
}

async function readEntry(dir: string, tree: Buffer, path: string, name: string, limit: number) {
  const group = Buffer.from('\0' + path + '\0')
  let at = tree.indexOf(group)
  while (at >= 0) {
    let p = at + group.length
    while (p < tree.length && tree[p]) {
      const end = tree.indexOf(0, p)
      if (end < p || end - p > 256 || end + 19 > tree.length) return null
      const entry = end + 1
      const pre = tree.readUInt16LE(entry + 4)
      const next = entry + 18 + pre
      if (tree.readUInt16LE(entry + 16) !== VPK_ENTRY_TERMINATOR || next > tree.length) return null
      if (tree.toString('utf8', p, end) === name) {
        const size = tree.readUInt32LE(entry + 12)
        if (size + pre > limit || size + pre === 0) return null
        const archive = tree.readUInt16LE(entry + 6)
        const embedded = archive === VPK_EMBEDDED_ARCHIVE_INDEX
        const file = embedded ? 'pak01_dir.vpk' : 'pak01_' + String(archive).padStart(3, '0') + '.vpk'
        const offset = tree.readUInt32LE(entry + 8) + (embedded ? VPK_HEADER + tree.length : 0)
        const chunk = size ? await range(join(dir, file), offset, size) : Buffer.alloc(0)
        const bytes = pre ? Buffer.concat([tree.subarray(entry + 18, next), chunk]) : chunk
        return crc32(bytes) === tree.readUInt32LE(entry) ? bytes : null
      }
      p = next
    }
    at = tree.indexOf(group, p)
  }
  return null
}

function calibration(overview: Buffer) {
  const text = overview.toString('utf8').replace(/\/\/[^\r\n]*/g, '')
  const fields = new Map<string, number>()
  for (const m of text.matchAll(/"(pos_x|pos_y|scale)"\s*"(-?\d+(?:\.\d+)?)"/g)) {
    if (fields.has(m[1])) return null
    fields.set(m[1], Number(m[2]))
  }
  const posX = fields.get('pos_x'), posY = fields.get('pos_y'), scale = fields.get('scale')
  if (posX === undefined || posY === undefined || scale === undefined ||
      Math.abs(posX) > 1_000_000 || Math.abs(posY) > 1_000_000 || !(scale > 0 && scale <= 1000)) return null
  // 不应用 loading screen 的 zoom 或 rotate；轨迹与纹理共享未旋转的 1024 逻辑坐标。
  return { posX, posY, scale }
}

function chunk(kind: string, data: Buffer = Buffer.alloc(0)): Buffer {
  const part = Buffer.alloc(data.length + 12)
  part.writeUInt32BE(data.length)
  part.write(kind, 4, 'ascii')
  part.set(data, 8)
  part.writeUInt32BE(crc32(part.subarray(4, -4)), part.length - 4)
  return part
}

async function png(side: number, rgba: Buffer): Promise<string> {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(side, 0)
  ihdr.writeUInt32BE(side, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  const stride = side * 4
  const rows = Buffer.alloc((stride + 1) * side)
  for (let y = 0; y < side; y++) rows.set(rgba.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1)
  const bytes = Buffer.concat([PNG_HEADER, chunk('IHDR', ihdr), chunk('IDAT', await compress(rows)), chunk('IEND')])
  return 'data:image/png;base64,' + bytes.toString('base64')
}

/** 仅用已安装游戏的默认层原图，无匹配时让界面明确提示，不替换为截图或热力图。 */
export async function readRadarMap(install: string, mapName: string): Promise<RadarMap | null> {
  if (!install || !isAbsolute(install) || typeof mapName !== 'string') return null
  const id = mapId(mapName)
  if (!id) return null
  const dir = join(install, 'game', 'csgo')
  const index = join(dir, 'pak01_dir.vpk')
  try {
    const header = await range(index, 0, VPK_HEADER)
    const length = header.readUInt32LE(8)
    if (header.readUInt32LE(0) !== VPK_SIGNATURE || header.readUInt32LE(4) !== 2 ||
        !length || length > 32 * 1024 * 1024) return null
    const tree = await range(index, VPK_HEADER, length)
    const meta = await readEntry(dir, tree, 'resource/overviews', id, 64 * 1024)
    const coords = meta && calibration(meta)
    if (!coords) return null
    const name = id + '_radar_psd'
    const bytes = await readEntry(dir, tree, 'panorama/images/overheadmaps', name, 18 * 1024 * 1024)
    if (!bytes) return null
    const { side, rgba } = decodeRadarTexture(bytes)
    return { ...coords, source: 'CS2 · ' + name + '.vtex_c', image: await png(side, rgba) }
  } catch {
    // 未安装、Steam 更新中的不完整分卷或新纹理格式均不能作为可靠的坐标底图。
    return null
  }
}
