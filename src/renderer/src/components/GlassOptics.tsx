import { useEffect } from 'react'

/**
 * 给浮层导航生成「边缘折射」backdrop-filter。
 *
 * 苹果材质的重点是浮层边缘对后方内容的局部折射，而不是整块磨砂。这里按元素尺寸
 * 生成一张圆角矩形的位移场（RG 通道编码方向），交给 Chromium 的 SVG
 * feDisplacementMap 采样真实页面内容；中心区域位移为零，文字和按钮不参与滤镜。
 * 该滤镜只作用于应用自身画布，无法读取或模糊窗口后面的桌面（Electron 限制）。
 */

const NS = 'http://www.w3.org/2000/svg'
const TARGETS = [
  '.titlebar .brand', '.titlebar .status-cluster', '.titlebar .win-btns',
  '.navrail', '.backdrop-picker', '.transcript-filters', '.transcript-toolbar',
  '.library-tools', '.library-commands'
].join(', ')
const SCORE = '.replay-grid .match-line'
const BEZEL = 12
const PEAK = 11
const SCALE = 24

const smooth = (v: number) => v * v * (3 - 2 * v)
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))

/** 圆角矩形有向距离场：只在倒角带内给出向内位移，其余为 0。 */
function edgeVector(px: number, py: number, w: number, h: number, radius: number): [number, number] {
  const r = Math.min(radius, w / 2, h / 2)
  const qx = Math.abs(px) - (w / 2 - r)
  const qy = Math.abs(py) - (h / 2 - r)
  const ox = Math.max(qx, 0)
  const oy = Math.max(qy, 0)
  const outside = Math.hypot(ox, oy)
  const depth = -(outside + Math.min(Math.max(qx, qy), 0) - r)
  if (depth < 0 || depth >= BEZEL) return [0, 0]
  const nx = outside > 0 ? (ox / outside) * Math.sign(px) : qx > qy ? Math.sign(px) : 0
  const ny = outside > 0 ? (oy / outside) * Math.sign(py) : qx > qy ? 0 : Math.sign(py)
  // 圆弧倒角：外沿法线陡，按折射角采样更深处，内沿与平面相切，避免亮暗断层。
  const sin = 1 - smooth(depth / BEZEL)
  const angle = Math.asin(sin) - Math.asin(sin / 1.5)
  const strength = Math.min(PEAK, Math.min(w, h) / 3) * Math.tan(angle) * (0.9 + 0.4 * smooth(clamp(depth / 2, 0, 1)))
  return [-nx * strength, -ny * strength]
}

function svg<K extends keyof SVGElementTagNameMap>(name: K): SVGElementTagNameMap[K] {
  return document.createElementNS(NS, name)
}

function makeFilter(canvas: HTMLCanvasElement, w: number, h: number, radius: number, blur: number) {
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d', { alpha: false })
  if (!ctx) return
  const image = ctx.createImageData(w, h)
  new Uint32Array(image.data.buffer).fill(0xff808080)
  const strip = Math.ceil(Math.max(BEZEL, radius))
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (y >= strip && y < h - strip && x === strip && w > strip * 2) x = w - strip
      const p = (y * w + x) * 4
      const [dx, dy] = edgeVector(x + 0.5 - w / 2, y + 0.5 - h / 2, w, h, radius)
      image.data[p] = Math.round((0.5 + dx / SCALE) * 255)
      image.data[p + 1] = Math.round((0.5 + dy / SCALE) * 255)
    }
  }
  ctx.putImageData(image, 0, 0)
  const filter = svg('filter')
  filter.setAttribute('filterUnits', 'userSpaceOnUse')
  filter.setAttribute('primitiveUnits', 'userSpaceOnUse')
  filter.setAttribute('color-interpolation-filters', 'sRGB')
  const map = svg('feImage')
  for (const node of [filter, map]) {
    node.setAttribute('x', '0')
    node.setAttribute('y', '0')
    node.setAttribute('width', String(w))
    node.setAttribute('height', String(h))
  }
  map.setAttribute('preserveAspectRatio', 'none')
  map.setAttribute('href', canvas.toDataURL('image/png'))
  map.setAttribute('result', 'edgeVector')
  const frost = svg('feGaussianBlur')
  frost.setAttribute('in', 'SourceGraphic')
  frost.setAttribute('stdDeviation', String(blur))
  frost.setAttribute('edgeMode', 'duplicate')
  frost.setAttribute('result', 'frost')
  const bend = svg('feDisplacementMap')
  bend.setAttribute('in', 'frost')
  bend.setAttribute('in2', 'edgeVector')
  bend.setAttribute('scale', String(SCALE))
  bend.setAttribute('xChannelSelector', 'R')
  bend.setAttribute('yChannelSelector', 'G')
  filter.append(map, frost, bend)
  return filter
}

interface Lens {
  key: string
  filter: SVGFilterElement
  uses: number
}

function attachOptics() {
  const root = document.getElementById('root')
  if (!root) return
  const host = svg('svg')
  host.setAttribute('width', '0')
  host.setAttribute('height', '0')
  host.setAttribute('aria-hidden', 'true')
  host.style.cssText = 'position:fixed;inset:0;pointer-events:none'
  const defs = svg('defs')
  host.append(defs)
  document.body.append(host)

  const canvas = document.createElement('canvas')
  const lenses = new Map<string, Lens>()
  const bound = new Map<HTMLElement, Lens>()
  const pending = new Set<HTMLElement>()
  let frame = 0
  let seq = 0

  function release(el: HTMLElement) {
    pending.delete(el)
    const lens = bound.get(el)
    if (!lens) return
    el.style.removeProperty('--glass-optics')
    delete el.dataset.glassReady
    bound.delete(el)
    if (--lens.uses === 0) {
      lens.filter.remove()
      lenses.delete(lens.key)
    }
  }

  function bind(el: HTMLElement) {
    // offset 尺寸不受按压、悬停及入场动画中的 transform 影响。
    const w = el.offsetWidth
    const h = el.offsetHeight
    if (w < 8 || h < 8 || w * h > 1_600_000) return release(el)
    const radius = Math.min(parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0, w / 2, h / 2)
    const blur = el.matches('.backdrop-picker') ? 14 : el.matches(SCORE) ? 3.5 : 5
    // 同尺寸的比分条共享位移场，不共享真实背景；最后一个引用离开时销毁。
    const key = `${w}:${h}:${radius}:${blur}`
    if (bound.get(el)?.key === key) return
    release(el)
    let lens = lenses.get(key)
    if (!lens) {
      const filter = makeFilter(canvas, w, h, radius, blur)
      if (!filter) return
      filter.id = `dsh-glass-${seq++}`
      defs.append(filter)
      lens = { key, filter, uses: 0 }
      lenses.set(key, lens)
    }
    lens.uses++
    bound.set(el, lens)
    el.style.setProperty('--glass-optics', `url(#${lens.filter.id})`)
    el.dataset.glassReady = ''
  }

  const resize = new ResizeObserver((entries) => {
    for (const { target } of entries) if (target instanceof HTMLElement) pending.add(target)
    if (!frame) frame = requestAnimationFrame(() => {
      frame = 0
      pending.forEach(bind)
      pending.clear()
    })
  })
  function unbind(el: HTMLElement) {
    resize.unobserve(el)
    release(el)
  }

  // 只给视口附近的比分条测量尺寸。滚动中提前一排挂载，避免入屏时闪烁。
  const scores = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      if (!(target instanceof HTMLElement)) continue
      if (isIntersecting && target.isConnected && target.matches(SCORE)) resize.observe(target)
      else unbind(target)
    }
  }, { root: root.querySelector('.page-scroll'), rootMargin: '320px 0px' })

  function attach(node: Node) {
    if (!(node instanceof HTMLElement) || !node.isConnected) return
    if (node.matches(TARGETS)) resize.observe(node)
    if (node.matches(SCORE)) scores.observe(node)
    if (!node.childElementCount) return
    node.querySelectorAll<HTMLElement>(TARGETS).forEach((el) => resize.observe(el))
    node.querySelectorAll<HTMLElement>(SCORE).forEach((el) => scores.observe(el))
  }

  function detach(node: Node) {
    if (!(node instanceof HTMLElement)) return
    // 脱离父节点后，原有的祖先选择器不再命中。
    scores.unobserve(node)
    unbind(node)
    node.querySelectorAll<HTMLElement>(`${TARGETS}, .match-line, [data-glass-ready]`).forEach((el) => {
      scores.unobserve(el)
      unbind(el)
    })
  }

  attach(root)
  const mutations = new MutationObserver((changes) => {
    for (const change of changes) {
      if (change.type === 'attributes') {
        // 切换列表和网格时 React 复用原来的比分节点。
        if (!(change.target instanceof HTMLElement)) continue
        change.target.querySelectorAll<HTMLElement>('.match-line').forEach((el) => {
          if (el.matches(SCORE)) scores.observe(el)
          else {
            scores.unobserve(el)
            unbind(el)
          }
        })
      } else {
        change.removedNodes.forEach(detach)
        change.addedNodes.forEach(attach)
      }
    }
  })
  mutations.observe(root, { childList: true, subtree: true, attributeFilter: ['data-library-view'] })

  // 只更新指针下的那一条高光；位移场和 React 组件都不需要重绘。
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
  let lightFrame = 0
  function trackLight(event: PointerEvent) {
    if (lightFrame || motion.matches || !(event.target instanceof Element)) return
    const el = event.target.closest<HTMLElement>('.navrail,.library-tools,.replay-grid .card')
    if (!el) return
    lightFrame = requestAnimationFrame(() => {
      lightFrame = 0
      const surface = el.matches('.card') ? el.querySelector<HTMLElement>('.match-line') : el
      if (!surface?.isConnected) return
      const box = surface.getBoundingClientRect()
      const x = Math.round(clamp(event.clientX - box.left, 0, box.width))
      surface.style.setProperty('--highlight-x', `${x}px`)
    })
  }
  root.addEventListener('pointermove', trackLight, { passive: true })

  return () => {
    root.removeEventListener('pointermove', trackLight)
    cancelAnimationFrame(lightFrame)
    mutations.disconnect()
    scores.disconnect()
    resize.disconnect()
    cancelAnimationFrame(frame)
    bound.forEach((_, el) => release(el))
    host.remove()
  }
}

export function GlassOptics() {
  useEffect(() => {
    if (!CSS.supports('backdrop-filter', 'url(#dsh-probe)')) return
    const reduce = window.matchMedia('(prefers-reduced-transparency: reduce), (forced-colors: active)')
    let dispose: (() => void) | undefined
    const sync = () => {
      dispose?.()
      dispose = reduce.matches ? undefined : attachOptics()
    }
    sync()
    reduce.addEventListener('change', sync)
    return () => {
      reduce.removeEventListener('change', sync)
      dispose?.()
    }
  }, [])

  return null
}
