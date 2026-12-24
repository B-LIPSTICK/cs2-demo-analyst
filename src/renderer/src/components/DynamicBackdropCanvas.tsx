import { useEffect, useRef } from 'react'
import {
  getDynamicScene,
  sceneImageUrl,
  type DynamicFlow,
  type DynamicScene,
  type DynamicStyle
} from '@shared/dynamicScenes'
import { useDynamicBackdropPrefs } from '@/utils/dynamicBackdropPrefs'

const FLOW_INDEX: Record<DynamicFlow, number> = {
  shore: 0,
  curtain: 1,
  pan: 2,
  glide: 3,
  pulse: 4,
  current: 5,
  vortex: 6,
  storm: 7
}

const STYLE_INDEX: Record<DynamicStyle, number> = {
  dots: 0,
  halftone: 1,
  film: 2
}

const VERT_SRC = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`

/**
 * 动态背景的三种视觉效果：
 * 0 dots     - 固定 4×4 Bayer 像素抖动（7 档非均匀灰度阶 / 台风四色钴蓝）
 * 1 halftone - 错排圆形半调印刷网点
 * 2 film     - 35mm 细腻银盐颗粒与轻柔高光晕影
 */
const FRAG_SRC = `
precision mediump float;
varying vec2 vUv;

uniform sampler2D uTex;
uniform vec2 uRes;
uniform vec2 uTexSize;
uniform vec2 uPadFrac;
uniform float uTime;
uniform float uPeriod;
uniform int uFlow;
uniform int uStyle;
uniform int uCobalt;
uniform vec2 uRange;
uniform float uGamma;
uniform vec2 uEye;
uniform float uHorizon;
uniform float uFeather;
uniform float uShore;
uniform float uSlope;
uniform float uPortrait;
uniform float uHasRange;
uniform float uGrainSeed;

const float PI = 3.14159265;

float bayer4(vec2 p) {
  vec2 q = mod(floor(p), 4.0);
  float x = q.x;
  float y = q.y;
  float b = 0.0;
  if (y < 0.5) {
    if (x < 0.5) b = 0.0;
    else if (x < 1.5) b = 8.0;
    else if (x < 2.5) b = 2.0;
    else b = 10.0;
  } else if (y < 1.5) {
    if (x < 0.5) b = 12.0;
    else if (x < 1.5) b = 4.0;
    else if (x < 2.5) b = 14.0;
    else b = 6.0;
  } else if (y < 2.5) {
    if (x < 0.5) b = 3.0;
    else if (x < 1.5) b = 11.0;
    else if (x < 2.5) b = 1.0;
    else b = 9.0;
  } else {
    if (x < 0.5) b = 15.0;
    else if (x < 1.5) b = 7.0;
    else if (x < 2.5) b = 13.0;
    else b = 5.0;
  }
  return (b + 0.5) / 16.0;
}

float quantize7(float value, float threshold) {
  float v = clamp(value * 255.0, 0.0, 255.0);
  float lo = 0.0;
  float hi = 14.0;
  if (v > 202.0) { lo = 202.0; hi = 255.0; }
  else if (v > 143.0) { lo = 143.0; hi = 202.0; }
  else if (v > 86.0) { lo = 86.0; hi = 143.0; }
  else if (v > 42.0) { lo = 42.0; hi = 86.0; }
  else if (v > 14.0) { lo = 14.0; hi = 42.0; }
  return (v - lo >= threshold * (hi - lo) ? hi : lo) / 255.0;
}

vec3 cobaltColor(float idx) {
  if (idx < 0.5) return vec3(6.0, 18.0, 80.0) / 255.0;
  if (idx < 1.5) return vec3(42.0, 95.0, 224.0) / 255.0;
  if (idx < 2.5) return vec3(143.0, 182.0, 245.0) / 255.0;
  return vec3(243.0, 247.0, 255.0) / 255.0;
}

vec3 cobaltRamp(float v) {
  float t = clamp(v, 0.0, 3.0);
  if (t < 1.0) return mix(cobaltColor(0.0), cobaltColor(1.0), t);
  if (t < 2.0) return mix(cobaltColor(1.0), cobaltColor(2.0), t - 1.0);
  return mix(cobaltColor(2.0), cobaltColor(3.0), t - 2.0);
}

float cloudLight(vec3 rgb) {
  float sum = (rgb.r + 2.0 * rgb.g + rgb.b) * 255.0;
  if (uHasRange > 0.5) {
    float level = max(0.0, (sum * 0.25 - uRange.x) / max(1.0, uRange.y - uRange.x));
    return clamp(3.0 * pow(level, uGamma), 0.04, 3.25);
  }
  return sum / 1020.0;
}

float computeShade(vec2 uv) {
  if (uHasRange > 0.5) {
    float edge = uPortrait > 0.5 ? abs(uv.y - 0.50) * 2.78 : 1.0 - uv.x;
    float footer = min((uv.y - 0.75) * 5.0, (0.68 - uv.x) * 5.0);
    return clamp(max((edge - 0.31) * 2.25, footer), 0.0, 1.0);
  }
  float edge = uPortrait > 0.5 ? (abs(uv.y - 0.52) - 0.10) * 3.0 + 0.22 : 1.0 - uv.x + 0.09 * (1.0 - uv.y);
  return clamp((edge - 0.22) * 1.6, 0.0, 1.0);
}

vec2 computeDisp(vec2 uv, vec2 px) {
  float u = uv.x;
  float v = uv.y;
  float w = uRes.x;
  float h = uRes.y;
  if (uFlow == 0) {
    float depth = clamp(min((px.y - uHorizon) / uFeather, (uShore + uSlope * px.x - px.y) / uFeather), 0.0, 1.0);
    return vec2(w * 0.005 * depth * sin(26.0 * v + 5.0 * u), h * 0.004 * depth * cos(34.0 * v + 3.0 * u));
  }
  if (uFlow == 1) {
    float sky = uFeather > 0.0 ? clamp((uHorizon - px.y) / (uFeather * 2.0), 0.0, 1.0) : 1.0;
    return vec2(w * 0.009 * sky * sin(7.0 * u + 4.0 * v), h * 0.006 * sky * cos(9.0 * u - 3.0 * v));
  }
  if (uFlow == 2) {
    return vec2(w * 0.007, h * 0.003);
  }
  if (uFlow == 3) {
    return vec2(w * 0.0028 * sin(5.0 * v + 2.0 * u), h * 0.0035 * cos(4.0 * u - 2.0 * v));
  }
  if (uFlow == 4) {
    return vec2(0.014 * (px.x - w * 0.54) * cos(6.0 * v + 2.0 * u), 0.014 * (px.y - h * 0.46) * sin(6.0 * u - 2.0 * v));
  }
  if (uFlow == 6) {
    float size = max(w * 1.62, h * 1.16);
    vec2 r = (px - uEye) / size;
    float speed = 0.005 * size / (0.085 + 9.0 * dot(r, r));
    return vec2(-r.y * speed, r.x * speed);
  }
  if (uFlow == 7) {
    float size = max(w * 1.62, h * 1.16);
    vec2 r = (px - uEye) / size;
    float speed = size * 0.004 / (0.12 + r.x * r.x * 13.0 + r.y * r.y * 20.0);
    return vec2(-r.y * speed * 1.7, r.x * speed * 0.9);
  }
  return vec2(w * 0.009 * sin(5.0 * v + 3.0 * u) * cos(4.0 * u - 2.0 * v), h * 0.01 * cos(6.0 * u - 4.0 * v) * sin(7.0 * v + 2.0 * u));
}

vec2 toTexUv(vec2 px) {
  vec2 norm = px / uRes;
  vec2 inner = norm * (1.0 - 2.0 * uPadFrac) + uPadFrac;
  return clamp(inner, 0.0, 1.0);
}

vec3 sampleScene(vec2 px) {
  return texture2D(uTex, toTexUv(px)).rgb;
}

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  vec2 uv = vec2(vUv.x, 1.0 - vUv.y);
  vec2 px = uv * uRes;
  float phase = uTime * 2.0 * PI / max(1.0, uPeriod);
  bool isStorm = (uFlow == 7);
  bool isStill = (uFlow == 2) || (uFeather > 0.0 && uFlow == 1);

  float curl = isStorm ? (1.45 * sin(uTime * 0.32) + 0.38 * sin(uTime * 0.81)) : sin(phase);
  float cross = (!isStorm && uFlow != 6) ? sin(phase * 2.0) : curl;
  float drift = isStorm ? (uRes.x * 0.003 * sin(uTime * 0.42)) : (uRes.x * 0.004 * sin(phase * 2.0));
  float lift = isStill ? 0.0 : (isStorm ? (uRes.y * 0.003 * sin(uTime * 0.53)) : (uRes.y * 0.004 * curl));
  float flowWave = uCobalt == 1
    ? drift + uRes.x * 0.0015 * sin(uv.y * 10.0 + (isStorm ? uTime * 0.6 : phase))
    : (!isStill ? drift + uRes.x * 0.0015 * curl * sin(uv.y * 10.0 + phase) : 0.0);

  vec2 disp = computeDisp(uv, px);
  vec2 offset = vec2(flowWave + disp.x * curl, lift + disp.y * cross);
  float shadeStrength = 0.24;

  if (uStyle == 1) {
    // 错排圆形半调印刷网点
    float cell = uRes.x <= 520.0 ? 4.0 : (uRes.x <= 1100.0 ? 5.0 : 6.0);
    float row = floor(px.y / cell);
    float shift = mod(row, 2.0) * cell * 0.5;
    float col = floor((px.x - shift) / cell);
    vec2 center = vec2((col + 0.5) * cell + shift, (row + 0.5) * cell);
    float dist = length(px - center);
    vec2 cUv = clamp(center / uRes, 0.0, 1.0);
    vec2 cDisp = computeDisp(cUv, center);
    vec2 cOff = vec2(
      (uCobalt == 1
        ? drift + uRes.x * 0.0015 * sin(cUv.y * 10.0 + (isStorm ? uTime * 0.6 : phase))
        : (!isStill ? drift + uRes.x * 0.0015 * curl * sin(cUv.y * 10.0 + phase) : 0.0)) + cDisp.x * curl,
      lift + cDisp.y * cross
    );
    vec3 rgb = (
      sampleScene(center + cOff) +
      sampleScene(center + cOff + vec2(1.0, 0.0)) +
      sampleScene(center + cOff + vec2(0.0, 1.0)) +
      sampleScene(center + cOff + vec2(1.0, 1.0))
    ) * 0.25;
    vec3 bg = uCobalt == 1 ? vec3(6.0, 18.0, 80.0) / 255.0 : vec3(5.0, 5.0, 7.0) / 255.0;
    float maxR = cell * (uCobalt == 1 ? 0.54 : 0.58);
    float rad;
    vec3 dotCol;
    if (uCobalt == 1) {
      float l = cloudLight(rgb);
      float sh = computeShade(cUv);
      float val = uHasRange > 0.5
        ? l * (1.0 - shadeStrength * sh) + 0.05
        : max(0.0, l * 5.72 - 2.62) * (1.0 - 0.56 * sh) + 0.06;
      float norm = clamp((val - 0.18) / 2.75, 0.0, 1.0);
      rad = maxR * sqrt(max(0.04, pow(norm, 1.12)));
      dotCol = cobaltRamp(0.72 + norm * 2.28);
    } else {
      float lum = dot(rgb, vec3(0.299, 0.587, 0.114));
      rad = maxR * sqrt(min(1.0, lum * 1.12));
      dotCol = min(vec3(1.0), rgb * 1.12);
    }
    float alpha = clamp(rad - dist + 0.65, 0.0, 1.0);
    gl_FragColor = vec4(mix(bg, dotCol, alpha), 1.0);
    return;
  }

  if (uStyle == 2) {
    // 35mm 细腻银盐颗粒与轻柔高光晕影
    vec3 rgb = sampleScene(px + offset);
    if (uCobalt == 1) {
      float l = cloudLight(rgb);
      float sh = computeShade(uv);
      float val = uHasRange > 0.5
        ? l * (1.0 - shadeStrength * sh) + 0.05
        : max(0.0, l * 5.2 - 2.35) * (1.0 - 0.54 * sh) + 0.06;
      rgb = cobaltRamp(min(3.0, val * 0.90));
    }
    vec3 bloom = vec3(0.0);
    if (uCobalt == 0) {
      vec3 b1 = sampleScene(px + offset + vec2(12.0, 0.0));
      vec3 b2 = sampleScene(px + offset + vec2(-12.0, 0.0));
      vec3 b3 = sampleScene(px + offset + vec2(0.0, 12.0));
      vec3 b4 = sampleScene(px + offset + vec2(0.0, -12.0));
      vec3 avg = (b1 + b2 + b3 + b4) * 0.25;
      float bLum = dot(avg, vec3(0.299, 0.587, 0.114));
      bloom = avg * max(0.0, (bLum - 0.52) / 0.48) * 0.22;
    }
    float lum = dot(rgb, vec3(0.299, 0.587, 0.114));
    float grain = (hash12(floor(px) + uGrainSeed * 17.3) - 0.5) * (14.0 / 255.0) * (0.20 + 0.80 * sqrt(max(0.0, lum)));
    vec3 curved = rgb * 0.68 + rgb * rgb * (3.0 - 2.0 * rgb) * 0.32;
    gl_FragColor = vec4(clamp(curved + bloom + grain, 0.0, 1.0), 1.0);
    return;
  }

  // 默认：固定 4×4 Bayer 像素抖动
  float threshold = bayer4(px);
  vec3 rgb = sampleScene(px + offset);
  if (uCobalt == 1) {
    float l = cloudLight(rgb);
    float sh = computeShade(uv);
    float val = uHasRange > 0.5
      ? l * (1.0 - shadeStrength * sh) + 0.07
      : max(0.0, l * 5.72 - 2.62) * (1.0 - 0.56 * sh) + 0.09;
    float idx = clamp(floor(val + threshold), 0.0, 3.0);
    gl_FragColor = vec4(cobaltColor(idx), 1.0);
    return;
  }
  gl_FragColor = vec4(
    quantize7(rgb.r, threshold),
    quantize7(rgb.g, threshold),
    quantize7(rgb.b, threshold),
    1.0
  );
}
`

function compileShader(gl: WebGLRenderingContext, type: number, src: string): WebGLShader {
  const shader = gl.createShader(type)
  if (!shader) throw new Error('WebGL createShader failed')
  gl.shaderSource(shader, src)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) || 'Shader compile error'
    gl.deleteShader(shader)
    throw new Error(log)
  }
  return shader
}

interface FitResult {
  canvas: HTMLCanvasElement
  w: number
  h: number
  pad: number
  stride: number
  padH: number
  portrait: boolean
  eye: [number, number]
  horizon: number
  feather: number
  shore: number
  slope: number
}

/** 按原场景裁切锚点、水面/地平线、风眼中心在离屏画布生成带安全边界的纹理。 */
function fitSceneToCanvas(img: HTMLImageElement, scene: DynamicScene, viewW: number, viewH: number): FitResult {
  // 限制像素预算在 1.1MP 左右，兼顾清晰度与多层 backdrop-filter 合成效率。
  const scale = Math.min(1, Math.sqrt(1_150_000 / Math.max(1, viewW * viewH)))
  const w = Math.max(1, Math.round(viewW * scale))
  const h = Math.max(1, Math.round(viewH * scale))
  const portrait = w < h * 0.87
  const size = Math.max(w * 1.62, h * 1.16)
  const pad = Math.ceil(size * 0.025) + 4
  const stride = w + 2 * pad
  const padH = h + 2 * pad

  const canvas = document.createElement('canvas')
  canvas.width = stride
  canvas.height = padH
  const ctx = canvas.getContext('2d')!
  let horizon = 0
  let shore = 0
  let slope = 0
  let feather = 0
  let cx = w * (portrait ? 0.58 : 0.72)
  let cy = h * (portrait ? 0.54 : 0.56)

  if (scene.anchor) {
    const cover = Math.max(stride / img.naturalWidth, padH / img.naturalHeight)
    const mag = scene.fitDisc
      ? Math.min(cover, (w * 2.05) / img.naturalWidth)
      : cover * (scene.zoom ?? 1)
    if (scene.fitDisc) {
      ctx.fillStyle = '#000'
      ctx.fillRect(0, 0, stride, padH)
    }
    const iw = img.naturalWidth * mag
    const ih = img.naturalHeight * mag
    const left = portrait && scene.eye ? stride / 2 - iw * scene.eye[0] : (stride - iw) * scene.anchor[0]
    const top = scene.keepPeak ? pad * 0.65 : (padH - ih) * scene.anchor[1]
    if (scene.horizon != null) {
      horizon = top + ih * scene.horizon - pad
      feather = ih * 0.045
    }
    if (scene.flow === 'shore' && scene.beach) {
      slope = ((scene.beach[1] - scene.beach[0]) * ih) / iw
      shore = top + ih * scene.beach[0] - pad + slope * (pad - left)
    }
    ctx.drawImage(img, left, top, iw, ih)
    if (scene.fitDisc && ih < padH) {
      const fade = ctx.createLinearGradient(0, top, 0, top + ih)
      fade.addColorStop(0, '#000')
      fade.addColorStop(0.16, 'transparent')
      fade.addColorStop(0.84, 'transparent')
      fade.addColorStop(1, '#000')
      ctx.fillStyle = fade
      ctx.fillRect(0, 0, stride, padH)
    }
    if (scene.eye) {
      cx = left + iw * scene.eye[0] - pad
      cy = top + ih * scene.eye[1] - pad
    }
  } else {
    // 台风「黄蜂」原始构图
    ctx.save()
    ctx.translate(cx + pad, cy + pad)
    ctx.scale(size, size * (portrait ? 0.97 : 0.68))
    ctx.rotate(2.91)
    const ratio = img.naturalHeight / img.naturalWidth
    ctx.drawImage(img, -0.373, -0.455 * ratio, 1, ratio)
    ctx.restore()
  }

  return {
    canvas,
    w,
    h,
    pad,
    stride,
    padH,
    portrait,
    eye: [cx, cy],
    horizon,
    feather,
    shore,
    slope
  }
}

export function DynamicBackdropCanvas({ cs2Running }: { cs2Running: boolean }) {
  const { sceneId, style, paused } = useDynamicBackdropPrefs()
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const stateRef = useRef({
    sceneId,
    style,
    paused,
    cs2Running,
    elapsed: 0,
    fit: null as FitResult | null,
    img: null as HTMLImageElement | null,
    dirtyTexture: false,
    renderOnce: () => {},
    syncLoop: () => {}
  })

  // 同步运行参数到渲染循环引用
  useEffect(() => {
    const s = stateRef.current
    s.style = style
    s.paused = paused
    s.cs2Running = cs2Running
    s.renderOnce()
    s.syncLoop()
  }, [style, paused, cs2Running])

  // 加载当前场景 WebP（仅在切换 sceneId 时触发）
  useEffect(() => {
    let cancelled = false
    const scene = getDynamicScene(sceneId)
    const s = stateRef.current
    s.sceneId = scene.id
    const img = new Image()
    img.decoding = 'async'
    img.src = sceneImageUrl(scene.id)
    img.decode().then(() => {
      if (cancelled) return
      s.img = img
      s.elapsed = 0
      s.dirtyTexture = true
      s.renderOnce()
      s.syncLoop()
    }).catch(() => {
      // 图片缺失时保留上一帧，避免黑屏闪烁。
    })
    return () => {
      cancelled = true
    }
  }, [sceneId])

  // 初始化 WebGL 上下文与动画调度（仅挂载一次）
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return

    const gl = canvas.getContext('webgl', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: true
    })
    const ctx2d = gl ? null : canvas.getContext('2d', { alpha: false })

    let program: WebGLProgram | null = null
    let texture: WebGLTexture | null = null
    let buf: WebGLBuffer | null = null
    let uniforms: Record<string, WebGLUniformLocation | null> = {}

    if (gl) {
      try {
        const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC)
        const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC)
        program = gl.createProgram()!
        gl.attachShader(program, vs)
        gl.attachShader(program, fs)
        gl.linkProgram(program)
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
          throw new Error(gl.getProgramInfoLog(program) || 'Program link failed')
        }
        gl.deleteShader(vs)
        gl.deleteShader(fs)
        gl.useProgram(program)

        buf = gl.createBuffer()
        gl.bindBuffer(gl.ARRAY_BUFFER, buf)
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW)
        const aPos = gl.getAttribLocation(program, 'aPos')
        gl.enableVertexAttribArray(aPos)
        gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0)

        texture = gl.createTexture()
        gl.bindTexture(gl.TEXTURE_2D, texture)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)

        const names = [
          'uTex', 'uRes', 'uTexSize', 'uPadFrac', 'uTime', 'uPeriod',
          'uFlow', 'uStyle', 'uCobalt', 'uRange', 'uGamma', 'uEye',
          'uHorizon', 'uFeather', 'uShore', 'uSlope', 'uPortrait',
          'uHasRange', 'uGrainSeed'
        ]
        for (const n of names) uniforms[n] = gl.getUniformLocation(program, n)
        gl.uniform1i(uniforms.uTex, 0)
      } catch (err) {
        console.warn('[dynamic-backdrop] WebGL init failed, falling back to 2D:', err)
        program = null
      }
    }

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
    const contrast = window.matchMedia('(forced-colors: active)')
    let raf = 0
    let prev = 0
    let resizeTimer = 0

    const s = stateRef.current

    function uploadIfNeeded() {
      if (!s.img) return
      if (!s.dirtyTexture && s.fit) return
      const scene = getDynamicScene(s.sceneId)
      const fit = fitSceneToCanvas(s.img, scene, window.innerWidth, window.innerHeight)
      s.fit = fit
      s.dirtyTexture = false
      canvas!.width = fit.w
      canvas!.height = fit.h
      if (gl && program && texture) {
        gl.viewport(0, 0, fit.w, fit.h)
        gl.bindTexture(gl.TEXTURE_2D, texture)
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, fit.canvas)
      }
    }

    function renderOnce() {
      uploadIfNeeded()
      const fit = s.fit
      if (!fit) return
      const scene = getDynamicScene(s.sceneId)
      if (gl && program) {
        gl.useProgram(program)
        gl.uniform2f(uniforms.uRes, fit.w, fit.h)
        gl.uniform2f(uniforms.uTexSize, fit.stride, fit.padH)
        gl.uniform2f(uniforms.uPadFrac, fit.pad / fit.stride, fit.pad / fit.padH)
        gl.uniform1f(uniforms.uTime, s.elapsed / 1000)
        gl.uniform1f(uniforms.uPeriod, scene.period)
        gl.uniform1i(uniforms.uFlow, FLOW_INDEX[scene.flow])
        gl.uniform1i(uniforms.uStyle, STYLE_INDEX[s.style])
        gl.uniform1i(uniforms.uCobalt, scene.palette === 'cobalt' ? 1 : 0)
        gl.uniform2f(uniforms.uRange, scene.range?.[0] ?? 0, scene.range?.[1] ?? 255)
        gl.uniform1f(uniforms.uGamma, scene.gamma ?? 1)
        gl.uniform2f(uniforms.uEye, fit.eye[0], fit.eye[1])
        gl.uniform1f(uniforms.uHorizon, fit.horizon)
        gl.uniform1f(uniforms.uFeather, fit.feather)
        gl.uniform1f(uniforms.uShore, fit.shore)
        gl.uniform1f(uniforms.uSlope, fit.slope)
        gl.uniform1f(uniforms.uPortrait, fit.portrait ? 1 : 0)
        gl.uniform1f(uniforms.uHasRange, scene.range ? 1 : 0)
        gl.uniform1f(uniforms.uGrainSeed, Math.floor(s.elapsed / (1000 / 24)))
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
      } else if (ctx2d) {
        ctx2d.drawImage(fit.canvas, fit.pad, fit.pad, fit.w, fit.h, 0, 0, fit.w, fit.h)
      }
    }

    function tick(now: number) {
      if (!prev) prev = now
      const delta = now - prev
      if (delta >= 1000 / 24) {
        s.elapsed += Math.min(100, delta)
        prev = now
        renderOnce()
      }
      raf = requestAnimationFrame(tick)
    }

    function syncLoop() {
      cancelAnimationFrame(raf)
      prev = 0
      const shouldRun =
        Boolean(gl && program) &&
        !s.paused &&
        !s.cs2Running &&
        !reduced.matches &&
        !contrast.matches &&
        !document.hidden &&
        Boolean(s.fit)
      if (shouldRun) raf = requestAnimationFrame(tick)
    }

    s.renderOnce = renderOnce
    s.syncLoop = syncLoop

    const onResize = () => {
      window.clearTimeout(resizeTimer)
      resizeTimer = window.setTimeout(() => {
        s.dirtyTexture = true
        renderOnce()
        syncLoop()
      }, 120)
    }
    const onVisibility = () => syncLoop()
    window.addEventListener('resize', onResize)
    document.addEventListener('visibilitychange', onVisibility)
    reduced.addEventListener('change', syncLoop)
    contrast.addEventListener('change', syncLoop)

    if (s.img) {
      s.dirtyTexture = true
      renderOnce()
      syncLoop()
    }

    return () => {
      cancelAnimationFrame(raf)
      window.clearTimeout(resizeTimer)
      window.removeEventListener('resize', onResize)
      document.removeEventListener('visibilitychange', onVisibility)
      reduced.removeEventListener('change', syncLoop)
      contrast.removeEventListener('change', syncLoop)
      s.renderOnce = () => {}
      s.syncLoop = () => {}
      if (gl) {
        if (texture) gl.deleteTexture(texture)
        if (buf) gl.deleteBuffer(buf)
        if (program) gl.deleteProgram(program)
      }
    }
  }, [])

  return (
    <canvas
      ref={canvasRef}
      className="lg-dynamic-canvas"
      data-scene={sceneId}
      data-style={style}
      aria-hidden="true"
    />
  )
}
