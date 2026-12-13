import assert from 'node:assert/strict'
import { test } from 'node:test'
import { hasStableUpdate } from '@shared/updateVersion'

test('稳定通道不向正式版或测试版推送预发布包', () => {
  assert.equal(hasStableUpdate('1.1.0-beta.1', '1.0.7'), false)
  assert.equal(hasStableUpdate('1.1.0-beta.2', '1.1.0-beta.1'), false)
})

test('Beta 可以升级到同号正式版，不降级到旧稳定版', () => {
  assert.equal(hasStableUpdate('1.1.0', '1.1.0-beta.1'), true)
  assert.equal(hasStableUpdate('1.0.7', '1.1.0-beta.1'), false)
  assert.equal(hasStableUpdate('1.1.0', '1.1.0+build.7'), false)
  assert.equal(hasStableUpdate('1.1.0', '1.1.0'), false)
  assert.equal(hasStableUpdate('1.10.0', '1.9.9'), true)
})

test('无法识别的版本返回解析失败', () => {
  assert.equal(hasStableUpdate('', '1.1.0'), null)
  assert.equal(hasStableUpdate('1.1.0', '1.1.0-'), null)
  assert.equal(hasStableUpdate('1.1.0oops', '1.0.7'), null)
})
