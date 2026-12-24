/** CS2 全景雷达贴图：仅支持已验证的单层、单 mip、BGRA8888 / BC3。 */
const BGRA8888 = 28
const BC3 = 2

function requireData(valid: boolean): asserts valid {
  if (!valid) throw new Error('Invalid CS2 radar texture')
}

// VTEX 的压缩 mip 是无帧头的 LZ4 block。限制写出量为尺寸和格式决定的精确值。
function unpack(src: Buffer, size: number): Buffer {
  const out = Buffer.alloc(size)
  let p = 0, d = 0
  function length(n: number): number {
    if (n === 15) {
      let add: number
      do {
        requireData(p < src.length)
        add = src[p++]
        n += add
      } while (add === 255)
    }
    return n
  }
  while (p < src.length) {
    const token = src[p++]
    const literal = length(token >> 4)
    requireData(p + literal <= src.length && d + literal <= size)
    if (literal) src.copy(out, d, p, p + literal)
    p += literal
    d += literal
    if (p === src.length) break
    requireData(p + 2 <= src.length)
    const distance = src.readUInt16LE(p)
    p += 2
    const count = length(token & 15) + 4
    requireData(distance > 0 && distance <= d && d + count <= size)
    // 匹配串可以自重叠，不能用 memcpy 或一次性 set 代替。
    for (let end = d + count; d < end; d++) out[d] = out[d - distance]
  }
  requireData(d === size)
  return out
}

/** 少数旧地图（如 Italy）仍使用 BC3。4×4 色块的 alpha 独立于 RGB565 调色板。 */
function bc3(data: Buffer, side: number): Buffer {
  const result = Buffer.alloc(side * side * 4)
  const alpha = new Uint8Array(8)
  const colors = new Uint8Array(12)
  for (let p = 0; p < data.length; p += 16) {
    alpha[0] = data[p]
    alpha[1] = data[p + 1]
    const steps = alpha[0] > alpha[1] ? 7 : 5
    alpha[6] = 0
    alpha[7] = 255
    for (let i = 1; i < steps; i++) alpha[i + 1] = (alpha[0] * (steps - i) + alpha[1] * i) / steps
    for (let i = 0; i < 2; i++) {
      const rgb = data.readUInt16LE(p + 8 + i * 2)
      const r = rgb >> 11, g = (rgb >> 5) & 63, b = rgb & 31
      colors[i * 3] = (r << 3) | (r >> 2)
      colors[i * 3 + 1] = (g << 2) | (g >> 4)
      colors[i * 3 + 2] = (b << 3) | (b >> 2)
    }
    for (let c = 0; c < 3; c++) {
      colors[c + 6] = (2 * colors[c] + colors[c + 3]) / 3
      colors[c + 9] = (colors[c] + 2 * colors[c + 3]) / 3
    }
    let bits = data.readUInt32LE(p + 12)
    let a = data.readUIntLE(p + 2, 6)
    const x = (p / 4) % side, y = Math.floor(p / (side * 4)) * 4
    for (let i = 0; i < 16; i++) {
      const pixel = 4 * ((y + (i >> 2)) * side + x + (i & 3))
      const c = 3 * (bits & 3)
      result[pixel] = colors[c]
      result[pixel + 1] = colors[c + 1]
      result[pixel + 2] = colors[c + 2]
      result[pixel + 3] = alpha[a & 7]
      bits >>>= 2
      a = Math.floor(a / 8) // alpha 选择器共 48 位，不能直接做 32 位右移。
    }
  }
  return result
}

function dataBlock(bytes: Buffer, end: number): Buffer {
  const offset = 8 + bytes.readUInt32LE(8)
  const count = bytes.readUInt32LE(12)
  requireData(offset >= 16 && count <= 64 && offset + count * 12 <= end)
  for (let i = 0; i < count; i++) {
    const p = offset + i * 12
    if (bytes.toString('ascii', p, p + 4) !== 'DATA') continue
    const start = p + 4 + bytes.readUInt32LE(p + 4)
    const length = bytes.readUInt32LE(p + 8)
    requireData(start >= offset + count * 12 && length >= 40 && start + length <= end)
    return bytes.subarray(start, start + length)
  }
  throw new Error('Missing CS2 texture metadata')
}

function compressedMip(h: Buffer, payloadSize: number) {
  const offset = 32 + h.readUInt32LE(32)
  const count = h.readUInt32LE(36)
  if (!count) return false
  requireData(offset >= 40 && count <= 64 && offset + count * 12 <= h.length)
  for (let i = 0; i < count; i++) {
    const p = offset + 12 * i
    if (h.readUInt32LE(p) !== 4) continue // COMPRESSED_MIP_SIZE
    const start = p + 4 + h.readUInt32LE(p + 4)
    requireData(start + 12 <= h.length && h.readUInt32LE(start + 8) === 1)
    const sizes = start + 4 + h.readUInt32LE(start + 4)
    requireData(sizes >= start + 12 && sizes + 4 <= h.length && h.readUInt32LE(sizes) === payloadSize)
    return h.readUInt32LE(start) === 1
  }
  return false
}

export function decodeRadarTexture(bytes: Buffer): { side: number; rgba: Buffer } {
  requireData(bytes.length >= 16 && bytes.readUInt16LE(4) === 12)
  const end = bytes.readUInt32LE(0)
  requireData(end < bytes.length)
  const h = dataBlock(bytes, end)
  const side = h.readUInt16LE(20), format = h[26]
  requireData(h.readUInt16LE(0) === 1 && h.readUInt16LE(24) === 1 && h[27] === 1)
  requireData(side >= 4 && side <= 2048 && side % 4 === 0 && h.readUInt16LE(22) === side)
  requireData(format === BGRA8888 || format === BC3)
  const payload = bytes.subarray(end)
  const expected = side * side * (format === BGRA8888 ? 4 : 1)
  const compressed = compressedMip(h, payload.length)
  const raw = compressed && payload.length < expected ? unpack(payload, expected) : payload
  requireData(raw.length === expected)
  if (format === BC3) return { side, rgba: bc3(raw, side) }
  const rgba = Buffer.from(raw)
  for (let p = 0; p < rgba.length; p += 4) {
    rgba[p] = raw[p + 2]
    rgba[p + 2] = raw[p]
  }
  return { side, rgba }
}
