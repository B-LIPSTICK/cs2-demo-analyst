'use strict'
// Run with `node scripts/test-demo-playback.cjs`. All game and staging I/O is simulated.
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const { EventEmitter } = require('node:events')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')

const win = path.win32

function load(file, imports) {
  const { outputText } = ts.transpileModule(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), {
    fileName: file,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true }
  })
  const m = { exports: {} }
  new Function('exports', 'require', 'module', outputText)(m.exports, (name) => {
    assert.ok(Object.hasOwn(imports, name), `Unexpected import: ${name}`)
    return imports[name]
  }, m)
  return m.exports
}

const files = new Map()
let clock = 0
const put = (file, contents) => files.set(file, { bytes: Buffer.from(contents), stamp: ++clock })
function entry(file) {
  const found = files.get(file)
  if (!found) throw Object.assign(new Error(`Missing fixture: ${file}`), { code: 'ENOENT' })
  return found
}
const data = (file) => entry(file).bytes
const stat = async (file) => {
  const { bytes, stamp } = entry(file)
  return { size: bytes.length, mtimeMs: stamp, ctimeMs: stamp, isFile: () => true }
}
const mem = {
  async access(file) { entry(file) },
  async open(file, mode) {
    assert.equal(mode, 'r')
    const buf = data(file)
    return {
      async read(dst, offset, length, at) {
        return { bytesRead: buf.copy(dst, offset, at, at + length) }
      },
      async stat() { return stat(file) },
      async close() {}
    }
  },
  stat,
  lstat: stat,
  async readFile(file) { return Buffer.from(data(file)) },
  async writeFile(file, contents) { put(file, contents) },
  async copyFile(from, to) { put(to, data(from)) },
  async rename(from, to) { files.set(to, entry(from)); files.delete(from) },
  async unlink(file) { files.delete(file) },
  async mkdir() {}
}

const fixture = 'D:\\MEMORY_ONLY'
const input = win.join(fixture, 'sample.dem')
const target = win.join(fixture, 'staged.dem')
const install = win.join(fixture, 'Steam', 'cs2')
const fakeExe = win.join(install, 'game', 'bin', 'win64', 'cs2.exe')
const cfg = win.join(install, 'game', 'csgo', 'cfg', 'dsh-play.cfg')
const packet = [7, 63, 1, 170]

function demo(body, fileInfoOffset) {
  const header = Buffer.alloc(16)
  header.write('PBDEMS2\0', 'latin1')
  header.writeInt32LE(fileInfoOffset, 8)
  header.writeInt32LE(500, 12)
  return Buffer.concat([header, Buffer.from(body)])
}

async function run() {
  const seal = load('src/main/services/demoSeal.ts', {
    'node:fs': { promises: mem }, 'node:crypto': crypto, 'node:path': win
  })
  async function inspect(label, source, expectSeal) {
    put(input, source)
    assert.equal(await seal.copyDemoForPlay(input, target), expectSeal, label)
    assert.deepEqual(data(input), source)
    const result = data(target)
    assert.equal(result.equals(source), !expectSeal)
    if (expectSeal) {
      assert.equal(result[result.readInt32LE(8)], 2)
      assert.equal(result[result.readInt32LE(12)], 79)
    }
    console.log(`${label}: sealed=${expectSeal}; source unchanged`)
    return Buffer.from(result)
  }

  const valid = await inspect('fileinfo_offset_beyond_eof', demo([...packet, 7, 64, 8, 187], 200), true)
  await inspect('healthy_demo', valid, false)
  await inspect('fileinfo_offset_at_eof', demo([...packet, 7, 64, 1, 187], 24), true)
  await inspect('fileinfo_payload_cut', demo([...packet, 2, 63, 8, 13], 20), true)
  await inspect('fileinfo_wrong_frame_type', demo([...packet, 7, 64, 1, 187], 20), true)

  const irrecoverable = demo([7, 63, 8, 170, 0, 0, 0, 0], 300)
  put(input, irrecoverable)
  files.delete(target)
  await assert.rejects(seal.copyDemoForPlay(input, target), /没有可用的完整播放帧/)
  assert.equal(files.has(target), false)
  assert.deepEqual(data(input), irrecoverable)
  console.log('irrecoverable: rejected without a staged copy')

  const attempts = []
  const registrations = []
  let startError = true
  const { LiveService } = load('src/main/services/live.ts', {
    'node:child_process': {
      execFile(cmd, _args, _opts, cb) {
        assert.ok(['tasklist', 'reg'].includes(cmd))
        cb(null, '', '')
      },
      spawn(exe, args) {
        assert.equal(exe, fakeExe)
        attempts.push(args)
        const child = new EventEmitter()
        child.unref = () => {}
        queueMicrotask(() => startError ? child.emit('error', new Error('mock spawn denied')) : child.emit('spawn'))
        return child
      }
    },
    'node:fs': { promises: mem }, 'node:path': win,
    electron: { shell: { async openExternal() { assert.fail('Playback must not open Steam without a demo') } } },
    './voiceIndex': {}, './vpk': {}, './vconsole': {}, './demoSeal': seal,
    './injector': { demoInjector: { async inspect() { return { activeInjection: false } } } },
    './stagedDemos': {
      stagingRootsForInstall(dir) { assert.equal(dir, install); return [dir] },
      async registerStagedDemo(record) { registrations.push(record) }
    }
  })
  const service = new LiveService({ status() {} })
  service.scheduleSessionCleanup = () => {}
  put(input, valid)

  const missing = await service.launch({ playDemoPath: input, hudMode: 'off' })
  assert.equal(missing.ok, false)
  assert.equal(missing.demoFile, undefined)
  assert.match(missing.error, /未找到 CS2 安装/)
  console.log('missing_cs2: reported failure, Steam not opened')

  const first = await service.stageDemoForPlayNoSpace(input, install)
  assert.equal(await service.stageDemoForPlayNoSpace(input, install), first)
  const replacement = Buffer.from(valid)
  replacement[19] ^= 1
  put(input, replacement)
  const second = await service.stageDemoForPlayNoSpace(input, install)
  assert.notEqual(second, first)
  assert.deepEqual(data(second), replacement)
  assert.equal(registrations.length, 3)
  console.log('same_path_new_bytes: staged copy matches replaced source')

  put(fakeExe, 'not a real executable')
  const failed = await service.launch({ playDemoPath: input, hudMode: 'off' }, '', install)
  assert.equal(failed.ok, false)
  assert.match(failed.error, /mock spawn denied/)
  assert.equal(files.has(cfg), false)
  console.log('spawn_error: reported failure, no staged cfg left')

  startError = false
  const started = await service.launch({ playDemoPath: input, hudMode: 'off' }, '', install)
  assert.equal(started.ok, true)
  assert.ok(attempts.at(-1).includes('dsh-play.cfg'))
  assert.ok(data(cfg).toString().includes(`playdemo "${started.demoFile}"`))
  console.log('normal_launch: retained +exec playback flow; no real process')
}

run().catch((err) => { console.error(err); process.exitCode = 1 })
