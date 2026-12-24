import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { inflateSync } from 'node:zlib'
import { readRadarMap } from '../src/main/services/radarMap.ts'
import { decodeRadarTexture } from '../src/main/services/radarTexture.ts'
import { buildVpk } from '../src/main/services/vpk.ts'

// 全部使用自造 4 × 4 像素，不依赖 Steam 或分发任何游戏资产。
const overview = '// "scale" "99"\r\n"map" { "pos_x" "-20.5" "pos_y" "80" "scale" "2" "rotate" "1" }'
const bgra = [9, 26, 210, 255]
const packed = Buffer.from([0x4f, ...bgra, 4, 0, 36, 0x50, 255, ...bgra]) // 4 + 55 + 5 = 64

function texture(pixels = packed, format = 28, lz4 = true) {
  const header = Buffer.alloc(32)
  const data = Buffer.alloc(lz4 ? 68 : 40)
  header.writeUInt32LE(header.length + data.length)
  header.writeUInt16LE(12, 4)
  header.writeUInt32LE(8, 8)
  header.writeUInt32LE(1, 12)
  header.write('DATA', 16, 'ascii')
  header.writeUInt32LE(12, 20)
  header.writeUInt32LE(data.length, 24)
  data.writeUInt16LE(1)
  data.writeUInt16LE(4, 20)
  data.writeUInt16LE(4, 22)
  data.writeUInt16LE(1, 24)
  data[26] = format
  data[27] = 1
  if (lz4) {
    for (const [i, n] of [8, 1, 4, 8, 12, 1, 8, 1, pixels.length].entries()) data.writeUInt32LE(n, 32 + 4 * i)
  }
  return Buffer.concat([header, data, pixels])
}

async function fixture(t, config = overview, bytes = texture()) {
  const base = await realpath(tmpdir())
  const root = await mkdtemp(join(base, 'cs2da-radar-'))
  t.after(async () => {
    assert.equal(dirname(await realpath(root)), base)
    await rm(root, { recursive: true })
  })
  const path = join(root, 'game', 'csgo')
  await mkdir(path, { recursive: true })
  const index = join(path, 'pak01_dir.vpk')
  await writeFile(index, buildVpk([
    { path: 'resource/overviews', ext: 'txt', name: 'de_dust2', data: Buffer.from(config) },
    { path: 'panorama/images/overheadmaps', ext: 'vtex_c', name: 'de_dust2_radar_psd', data: bytes }
  ]))
  return { root, index, path }
}

test('雷达：从内嵌 VPK 同时读取校准及透明像素，不把加载画面的旋转用于轨迹', async (t) => {
  const { root, index } = await fixture(t)
  const before = await readFile(index)
  const r = await readRadarMap(root, 'maps/de_dust2.vpk')
  assert.ok(r)
  assert.deepEqual([r.posX, r.posY, r.scale], [-20.5, 80, 2])
  assert.match(r.image, /^data:image\/png;base64,/)
  const png = Buffer.from(r.image.split(',')[1], 'base64')
  assert.equal(png.readUInt32BE(16), 4)
  assert.equal(png.readUInt32BE(20), 4)
  const offset = png.indexOf('IDAT')
  const rows = inflateSync(png.subarray(offset + 4, offset + 4 + png.readUInt32BE(offset - 4)))
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(16, Buffer.from([210, 26, 9, 255]))])
  assert.deepEqual(rows, Buffer.concat([row, row, row, row]))
  assert.deepEqual(await readFile(index), before)
  for (const id of ['de_mirage', '../de_dust2', 'de_dust2.png', '', 'maps/c:/de_dust2', 'de_dust2\0']) {
    assert.equal(await readRadarMap(root, id), null)
  }
})

test('雷达：读取独立分卷，内容校验失败或索引截断时不展示错误图', async (t) => {
  const { root, index, path } = await fixture(t)
  const vpk = await readFile(index)
  const p = vpk.indexOf('de_dust2_radar_psd') + 'de_dust2_radar_psd'.length + 1
  const start = 28 + vpk.readUInt32LE(8) + vpk.readUInt32LE(p + 8)
  const payload = vpk.subarray(start, start + vpk.readUInt32LE(p + 12))
  const part = join(path, 'pak01_018.vpk')
  vpk.writeUInt16LE(18, p + 6)
  vpk.writeUInt32LE(3, p + 8)
  await writeFile(index, vpk.subarray(0, start))
  assert.equal(await readRadarMap(root, 'de_dust2'), null)
  await writeFile(part, Buffer.concat([Buffer.alloc(3), payload]))
  assert.ok(await readRadarMap(root, 'de_dust2'))
  payload[payload.length - 1] ^= 1
  await writeFile(part, Buffer.concat([Buffer.alloc(3), payload]))
  assert.equal(await readRadarMap(root, 'de_dust2'), null)
  await writeFile(index, vpk.subarray(0, 12))
  assert.equal(await readRadarMap(root, 'de_dust2'), null)
})

test('雷达：校准比例必须为正，不同材质和坏压缩流不使用伪底图', async (t) => {
  const { root } = await fixture(t, overview.replace('"2"', '"0"'))
  assert.equal(await readRadarMap(root, 'de_dust2'), null)
  assert.equal(await readRadarMap('', 'de_dust2'), null)
  for (const broken of [texture(packed, 72), texture(Buffer.from([0, 0, 0])), texture(Buffer.from([0xff])),
    texture(Buffer.from([0, 1, 0])), texture(Buffer.from([0x1f, 2, 1, 0, 245]))]) {
    assert.throws(() => decodeRadarTexture(broken))
  }
  const unbounded = texture()
  unbounded.writeUInt16LE(65532, 32 + 20)
  unbounded.writeUInt16LE(65532, 32 + 22)
  assert.throws(() => decodeRadarTexture(unbounded))
})

test('雷达：读取 BC3 的后半组 alpha 选择器，区分透明像素', () => {
  const block = Buffer.alloc(16)
  block[0] = 0
  block[1] = 255
  block[7] = 0xe0
  block.writeUInt16LE(0xf800, 8)
  const { rgba } = decodeRadarTexture(texture(block, 2, false))
  assert.deepEqual([...rgba.subarray(0, 4)], [255, 0, 0, 0])
  assert.deepEqual([...rgba.subarray(-4)], [255, 0, 0, 255])
})
