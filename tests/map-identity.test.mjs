import assert from 'node:assert/strict'
import test from 'node:test'
import { MAPS, mapId, inferMap } from '../src/shared/maps.ts'
import { formatMapName } from '../src/renderer/src/utils/format.ts'

test('地图代号、显示名、中文常用名一致，Dust 和 Dust II 分开', () => {
  for (const [id,names] of Object.entries(MAPS)) {
    assert.equal(mapId(id), id)
    assert.equal(mapId(id.slice(3)), id)
    for (const name of names) assert.equal(mapId(name), id)
    assert.equal(formatMapName(id), names[0])
  }
  assert.equal(mapId('沙二'), 'de_dust2')
  assert.equal(mapId('maps/DE_DUST2.vpk'), 'de_dust2')
  assert.equal(mapId('dust'), 'de_dust')
  assert.equal(mapId('de_dust2_rework'), undefined)
  assert.equal(formatMapName('de_custom'), 'de_custom')
})

test('未解析录像的文件名识别允许平台前后缀，但不从普通单词中截取地图名', () => {
  assert.equal(inferMap('match_de_dust2_20261213.dem'), 'de_dust2')
  assert.equal(inferMap('2026-MIRAGE.dem.zst'), 'de_mirage')
  assert.equal(inferMap('server_de_ancient_night_01.dem'), 'de_ancient_night')
  assert.equal(inferMap('de_custom_mirage.dem'), 'de_custom_mirage')
  assert.equal(inferMap('training.dem'), undefined)
  assert.equal(inferMap('123456789.dem'), undefined)
})
