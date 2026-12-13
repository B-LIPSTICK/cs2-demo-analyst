/**
 * Node 24 轻量模块解析钩子：仅把扩展名省略的相对 TS 导入和 @shared/* 别名
 * 映射到真实 .ts 源码，不改写代码、不劫持依赖。
 */
import fs from 'node:fs'
import { registerHooks } from 'node:module'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function resolveTsCandidate(basePath) {
  const candidates = [`${basePath}.ts`, path.join(basePath, 'index.ts')]
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return pathToFileURL(candidate).href
    }
  }
  return null
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith('@shared/')) {
      const mapped = resolveTsCandidate(path.join(repoRoot, 'src', 'shared', specifier.slice(8)))
      if (mapped) return { url: mapped, format: 'module-typescript', shortCircuit: true }
    }
    if (specifier.startsWith('@/')) {
      const mapped = resolveTsCandidate(path.join(repoRoot, 'src', 'renderer', 'src', specifier.slice(2)))
      if (mapped) return { url: mapped, format: 'module-typescript', shortCircuit: true }
    }
    if ((specifier.startsWith('./') || specifier.startsWith('../')) && context.parentURL?.startsWith('file:')) {
      const parentDir = path.dirname(fileURLToPath(context.parentURL))
      const resolved = path.resolve(parentDir, specifier)
      if (!fs.existsSync(resolved)) {
        const mapped = resolveTsCandidate(resolved)
        if (mapped) return { url: mapped, format: 'module-typescript', shortCircuit: true }
      }
    }
    const result = nextResolve(specifier, context)
    if (result.url?.startsWith('file:') && result.url.endsWith('.ts') && !result.format) {
      return { ...result, format: 'module-typescript' }
    }
    return result
  }
})
