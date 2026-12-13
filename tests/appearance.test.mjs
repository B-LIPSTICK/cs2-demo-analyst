import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  SOLID_BACKDROP,
  WALLPAPER_MODES,
  isBackdropMode,
  isWallpaperMode,
  normalizeBackdropMode,
  resolveBackdropMode,
  supportsNativeBackdrop
} from '@shared/appearance'
import { DEFAULT_SETTINGS } from '@shared/types'

test('新用户与缺少背景配置时默认使用 duet，四个内置背景无需系统透明或本地图片', () => {
  assert.deepEqual(WALLPAPER_MODES, ['duet', 'prism', 'nuke', 'office'])
  assert.equal(DEFAULT_SETTINGS.ui.backdrop, 'duet')
  assert.equal(normalizeBackdropMode(undefined), DEFAULT_SETTINGS.ui.backdrop)
  assert.equal(isBackdropMode(undefined), false)
  for (const mode of WALLPAPER_MODES) {
    assert.equal(isWallpaperMode(mode), true)
    assert.equal(isBackdropMode(mode), true)
    assert.equal(normalizeBackdropMode(mode), mode)
    assert.equal(resolveBackdropMode(mode, false, false), mode)
    assert.equal(resolveBackdropMode(mode, true, true), mode)
  }
})

test('保留已有背景偏好，已撤下的壁纸迁移到纯色，未知值回到透明', () => {
  for (const input of [null, {}, '', 'Duet', '..\\image.png', 'https://example.invalid/wallpaper']) {
    assert.equal(isWallpaperMode(input), false)
    assert.equal(isBackdropMode(input), false)
    assert.equal(normalizeBackdropMode(input), 'system')
  }
  for (const input of ['tahoe', 'sonoma', 'horizon', 'titanium']) {
    assert.equal(isBackdropMode(input), false)
    assert.equal(normalizeBackdropMode(input), SOLID_BACKDROP)
  }
  for (const mode of ['system', SOLID_BACKDROP, 'custom']) {
    assert.equal(isWallpaperMode(mode), false)
    assert.equal(isBackdropMode(mode), true)
    assert.equal(normalizeBackdropMode(mode), mode)
  }
})

test('Windows 10 及更新的构建可使用窗口 Alpha，不依赖 Windows 11 亚克力', () => {
  assert.equal(supportsNativeBackdrop('win32', '6.3.9600'), false)
  assert.equal(supportsNativeBackdrop('win32', '10.0.10239'), false)
  assert.equal(supportsNativeBackdrop('win32', '10.0.10240'), true)
  assert.equal(supportsNativeBackdrop('win32', '10.0.19045'), true)
  assert.equal(supportsNativeBackdrop('win32', '10.0.22000'), true)
  assert.equal(supportsNativeBackdrop('win32', '10.0.22621'), true)
  assert.equal(supportsNativeBackdrop('win32', '10.0.26100'), true)
  assert.equal(supportsNativeBackdrop('darwin', '10.0.26100'), false)
  assert.equal(supportsNativeBackdrop('win32', '10.0.bad'), false)
})

test('只回退未能使用的背景，不依赖或篡改其他选项', () => {
  assert.equal(resolveBackdropMode('system', true, false), 'system')
  assert.equal(resolveBackdropMode('system', false, true), SOLID_BACKDROP)
  assert.equal(resolveBackdropMode('custom', false, true), 'custom')
  assert.equal(resolveBackdropMode('custom', true, false), SOLID_BACKDROP)
  assert.equal(resolveBackdropMode(SOLID_BACKDROP, false, false), SOLID_BACKDROP)
  assert.equal(resolveBackdropMode(SOLID_BACKDROP, true, true), SOLID_BACKDROP)
})
