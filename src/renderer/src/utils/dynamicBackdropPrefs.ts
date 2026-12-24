import { useSyncExternalStore } from 'react'
import {
  DEFAULT_DYNAMIC_SCENE_ID,
  DEFAULT_DYNAMIC_STYLE,
  DYNAMIC_SCENES,
  isDynamicStyle,
  type DynamicStyle
} from '@shared/dynamicScenes'

const SCENE_KEY = 'appearance.dynamicScene'
const STYLE_KEY = 'appearance.dynamicStyle'
const PAUSED_KEY = 'appearance.dynamicPaused'

export interface DynamicBackdropPrefs {
  sceneId: string
  style: DynamicStyle
  paused: boolean
}

function readPrefs(): DynamicBackdropPrefs {
  let sceneId = DEFAULT_DYNAMIC_SCENE_ID
  let style: DynamicStyle = DEFAULT_DYNAMIC_STYLE
  let paused = false
  try {
    const savedScene = localStorage.getItem(SCENE_KEY)
    if (savedScene && DYNAMIC_SCENES.some((s) => s.id === savedScene)) sceneId = savedScene
    const savedStyle = localStorage.getItem(STYLE_KEY)
    if (isDynamicStyle(savedStyle)) style = savedStyle
    const savedPaused = localStorage.getItem(PAUSED_KEY)
    if (savedPaused === '1') paused = true
  } catch {
    // 存储不可用时保留内存状态。
  }
  return { sceneId, style, paused }
}

let snapshot: DynamicBackdropPrefs = readPrefs()
const listeners = new Set<() => void>()

function emit() {
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getDynamicBackdropPrefs(): DynamicBackdropPrefs {
  return snapshot
}

export function setDynamicScene(sceneId: string): void {
  if (!DYNAMIC_SCENES.some((s) => s.id === sceneId) || snapshot.sceneId === sceneId) return
  snapshot = { ...snapshot, sceneId }
  try {
    localStorage.setItem(SCENE_KEY, sceneId)
  } catch {
    // 保留内存中的选择。
  }
  emit()
}

export function setDynamicStyle(style: DynamicStyle): void {
  if (snapshot.style === style) return
  snapshot = { ...snapshot, style }
  try {
    localStorage.setItem(STYLE_KEY, style)
  } catch {
    // 保留内存中的选择。
  }
  emit()
}

export function setDynamicPaused(paused: boolean): void {
  if (snapshot.paused === paused) return
  snapshot = { ...snapshot, paused }
  try {
    localStorage.setItem(PAUSED_KEY, paused ? '1' : '0')
  } catch {
    // 保留内存中的选择。
  }
  emit()
}

export function useDynamicBackdropPrefs(): DynamicBackdropPrefs {
  return useSyncExternalStore(subscribe, getDynamicBackdropPrefs, getDynamicBackdropPrefs)
}
