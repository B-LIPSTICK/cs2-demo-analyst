import assert from 'node:assert/strict'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { deflateSync } from 'node:zlib'
import { createMapPreviewReader } from '../src/main/services/mapPreview.ts'
import { buildVpk, crc32 } from '../src/main/services/vpk.ts'

// 8 位灰度纯黑测试图，每行第一个零是 PNG 的滤波类型。
function png(height) {
  const width = height * 16 / 9
  const chunk = (type, data = Buffer.alloc(0)) => {
    const block = Buffer.alloc(12 + data.length)
    block.writeUInt32BE(data.length)
    block.write(type, 4)
    data.copy(block, 8)
    block.writeUInt32BE(crc32(block.subarray(4, -4)), block.length - 4)
    return block
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.alloc((width + 1) * height))), chunk('IEND')
  ])
}

function entry(height, image = png(height)) {
  const header = Buffer.alloc(48)
  header.writeUInt32LE(header.length)
  header.writeUInt32LE(0x0001000c, 4)
  return {
    path: `panorama/images/map_icons/screenshots/${height}p`,
    name: 'de_dust2_png', ext: 'vtex_c', data: Buffer.concat([header, image])
  }
}

async function install(t, entries) {
  const base = await realpath(tmpdir())
  const root = await mkdtemp(join(base, 'cs2da-maps-'))
  t.after(async () => {
    assert.equal(dirname(await realpath(root)), base)
    await rm(root, { recursive: true })
  })
  const dir = join(root, 'game', 'csgo')
  await mkdir(dir, { recursive: true })
  const index = join(dir, 'pak01_dir.vpk')
  await writeFile(index, buildVpk(entries, 2))
  return { root, index }
}

test('优先读取 720p 原图；并发定位一次，重置后不再复用旧安装', async (t) => {
  const { root } = await install(t, [entry(360), entry(720)])
  let calls = 0
  const reader = createMapPreviewReader(async () => ++calls === 1 ? root : null)
  const images = await Promise.all([reader.read('de_dust2'), reader.read('de_dust2')])
  for (const image of images) assert.deepEqual(Buffer.from(image), png(720))
  assert.equal(calls, 1)
  reader.reset()
  assert.equal(await reader.read('de_dust2'), null)
  assert.equal(calls, 2)
})

test('720p 内容损坏时读取 360p，不把沙二图片用于其他地图', async (t) => {
  const { root } = await install(t, [entry(720, Buffer.alloc(50)), entry(360)])
  const reader = createMapPreviewReader(async () => root)
  assert.deepEqual(Buffer.from(await reader.read('de_dust2')), png(360))
  assert.equal(await reader.read('de_mirage'), null)
})

test('资源偏移越界、索引截断均返回空预览', async (t) => {
  const damaged = entry(720)
  damaged.data.writeUInt32LE(0xffffffff)
  const { root, index } = await install(t, [damaged])
  const reader = createMapPreviewReader(async () => root)
  assert.equal(await reader.read('de_dust2'), null)
  await writeFile(index, Buffer.alloc(7))
  reader.reset()
  assert.equal(await reader.read('de_dust2'), null)
})

test('非法地图 ID 不触发文件定位；无安装时不返回伪图', async () => {
  let calls = 0
  const reader = createMapPreviewReader(async () => { calls++; return null })
  for (const id of ['', '../de_dust2', 'de_..\\other', 'de_dust2.png', 'de_dust2\0', 'C:\\file']) {
    assert.equal(await reader.read(id), null)
  }
  assert.equal(calls, 0)
  assert.equal(await reader.read('de_dust2'), null)
  assert.equal(calls, 1)
})

test('Nuke 和 Office 壁纸与卡片并发读取时只定位一次，各自保留 1080p 和 720p 原图', async (t) => {
  // 内嵌测试包中保持各档路径的分组顺序与数据区一致。
  const ids = ['de_nuke', 'cs_office']
  const entries = [1080, 720].flatMap(height => ids.map(id => ({ ...entry(height), name: `${id}_png` })))
  const { root } = await install(t, entries)
  let calls = 0
  const reader = createMapPreviewReader(async () => { calls++; return root })
  for (const id of ids) {
    const url = `cs2-map://local/${id}.png`
    const [wallpaper, card, plain] = await Promise.all([
      reader.readUrl(`${url}?wallpaper=1`), reader.readUrl(`${url}?v=123`), reader.readUrl(url)
    ])
    assert.deepEqual(wallpaper, png(1080))
    assert.deepEqual(card, png(720))
    assert.deepEqual(plain, card)
  }
  assert.equal(calls, 1)
})

test('高清壁纸缺失或损坏时按 720p、360p 回退；卡片不读取仅有的高清图', async (t) => {
  const { root } = await install(t, [
    { ...entry(1080, Buffer.alloc(60)), name: 'de_nuke_png' },
    { ...entry(720), name: 'de_nuke_png' },
    { ...entry(360), name: 'cs_office_png' }
  ])
  const reader = createMapPreviewReader(async () => root)
  assert.deepEqual(await reader.readUrl('cs2-map://local/de_nuke.png?wallpaper=1'), png(720))
  assert.deepEqual(await reader.readUrl('cs2-map://local/cs_office.png?wallpaper=1'), png(360))
  const highOnly = await install(t, [{ ...entry(1080), name: 'de_nuke_png' }])
  const cards = createMapPreviewReader(async () => highOnly.root)
  assert.equal(await cards.readUrl('cs2-map://local/de_nuke.png?v=0'), null)
})

test('壁纸地址只接受两张内置地图和单个精确参数，其余请求不定位文件', async () => {
  let calls = 0
  const reader = createMapPreviewReader(async () => { calls++; return null })
  for (const path of ['de_dust2.png?wallpaper=1', 'de_nuke.png?wallpaper=0', 'de_nuke.png?wallpaper=1&v=1',
    'cs_office.png?v=0&wallpaper=1', 'cs_office.png?wallpaper=01', '../de_nuke.png?wallpaper=1']) {
    assert.equal(await reader.readUrl(`cs2-map://local/${path}`), null)
  }
  assert.equal(calls, 0)
})
