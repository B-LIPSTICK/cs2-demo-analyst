/**
 * Preload：以 contextBridge 暴露类型化 API（见 @shared/types ApiWithEvents）。
 */
import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { ApiWithEvents, HudMode, MainEvent, MainEventType, MuteHudMode, Settings } from '@shared/types'

const api: ApiWithEvents = {
  window: {
    minimize: () => ipcRenderer.invoke('window:minimize'),
    toggleMaximize: () => ipcRenderer.invoke('window:toggleMaximize'),
    close: () => ipcRenderer.invoke('window:close'),
    isMaximized: () => ipcRenderer.invoke('window:isMaximized')
  },
  appearance: {
    getBackdrop: () => ipcRenderer.invoke('appearance:getBackdrop'),
    setBackdrop: (mode) => ipcRenderer.invoke('appearance:setBackdrop', mode),
    pickWallpaper: () => ipcRenderer.invoke('appearance:pickWallpaper')
  },
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    set: (patch: Partial<Settings>) => ipcRenderer.invoke('settings:set', patch),
    encryptionStatus: () => ipcRenderer.invoke('settings:encryptionStatus')
  },
  library: {
    list: () => ipcRenderer.invoke('library:list'),
    detail: (id: string) => ipcRenderer.invoke('library:detail', id),
    addRoot: () => ipcRenderer.invoke('library:addRoot'),
    removeRoot: (root: string) => ipcRenderer.invoke('library:removeRoot', root),
    rescan: () => ipcRenderer.invoke('library:rescan'),
    remove: (id: string, opts?: { deleteFile?: boolean }) =>
      ipcRenderer.invoke('library:remove', id, opts),
    parse: (id: string, force?: boolean) => ipcRenderer.invoke('library:parse', id, force),
    parseAll: () => ipcRenderer.invoke('library:parseAll'),
    detectPlatformRoots: () => ipcRenderer.invoke('library:detectPlatformRoots'),
    autoAddPlatformRoots: () => ipcRenderer.invoke('library:autoAddPlatformRoots'),
    importPaths: (paths: string[]) => ipcRenderer.invoke('library:importPaths', paths)
  },
  favorites: {
    list: () => ipcRenderer.invoke('favorites:list'),
    add: (id: string) => ipcRenderer.invoke('favorites:add', id),
    remove: (id: string) => ipcRenderer.invoke('favorites:remove', id),
    reveal: () => ipcRenderer.invoke('favorites:reveal')
  },
  bookmarks: {
    list: (demoId?: string) => ipcRenderer.invoke('bookmarks:list', demoId),
    add: (item) => ipcRenderer.invoke('bookmarks:add', item),
    update: (id, patch) => ipcRenderer.invoke('bookmarks:update', id, patch),
    remove: (id: string) => ipcRenderer.invoke('bookmarks:remove', id)
  },
  voice: {
    detect: (id: string) => ipcRenderer.invoke('voice:detect', id),
    extract: (id: string) => ipcRenderer.invoke('voice:extract', id),
    split: (id: string) => ipcRenderer.invoke('voice:split', id),
    play: (demoId: string, seg: { steamId?: string; playerName: string; startSec: number; endSec: number }) =>
      ipcRenderer.invoke('voice:play', demoId, seg),
    revealSplitFolder: (demoId: string) => ipcRenderer.invoke('voice:revealSplitFolder', demoId)
  },
  asr: {
    transcribe: (id: string, opts?: { players?: string[] }) =>
      ipcRenderer.invoke('asr:transcribe', id, opts),
    cancel: () => ipcRenderer.invoke('asr:cancel')
  },
  ai: {
    ask: (
      id: string,
      question: string,
      history?: { role: 'user' | 'assistant'; text: string }[],
      sessionId?: string,
      requestId?: string
    ) => ipcRenderer.invoke('ai:ask', id, question, history, sessionId, requestId),
    cancel: () => ipcRenderer.invoke('ai:cancel'),
    listModels: () => ipcRenderer.invoke('ai:listModels'),
    listChats: () => ipcRenderer.invoke('ai:listChats'),
    saveChat: (session) => ipcRenderer.invoke('ai:saveChat', session),
    removeChat: (id: string) => ipcRenderer.invoke('ai:removeChat', id)
  },
  live: {
    replay: (demoId: string) => ipcRenderer.invoke('live:replay', demoId),
    getStatus: () => ipcRenderer.invoke('live:getStatus'),
    connect: () => ipcRenderer.invoke('live:connect'),
    sendCommand: (cmd: string) => ipcRenderer.invoke('live:sendCommand', cmd),
    jumpTick: (tick: number) => ipcRenderer.invoke('live:jumpTick', tick),
    pause: () => ipcRenderer.invoke('live:pause'),
    resume: () => ipcRenderer.invoke('live:resume'),
    setTimescale: (x: number) => ipcRenderer.invoke('live:setTimescale', x),
    specNext: () => ipcRenderer.invoke('live:specNext'),
    specPrev: () => ipcRenderer.invoke('live:specPrev'),
    specGoto: (userid: number) => ipcRenderer.invoke('live:specGoto', userid),
    launch: (opts?: {
      demoId?: string
      playDemoPath?: string
      hudMode?: HudMode
      muteHudMode?: MuteHudMode
      startTick?: number
      tvVoiceIndices?: { low: number; high: number }
    }) => ipcRenderer.invoke('live:launch', opts),
    setVoiceMask: (mask: { low: number; high: number }) =>
      ipcRenderer.invoke('live:setVoiceMask', mask),
    locateInstall: () => ipcRenderer.invoke('live:locateInstall'),
    steamSafety: () => ipcRenderer.invoke('live:steamSafety'),
    restoreCleanFiles: () => ipcRenderer.invoke('live:restoreCleanFiles')
  },
  overlay: {
    setEnabled: (enabled: boolean, demoId?: string) =>
      ipcRenderer.invoke('overlay:setEnabled', enabled, demoId),
    setPosition: (pos: string) => ipcRenderer.invoke('overlay:setPosition', pos),
    setClickThrough: (on: boolean) => ipcRenderer.invoke('overlay:setClickThrough', on),
    getState: () => ipcRenderer.invoke('overlay:getState'),
    setFullPanel: (enabled: boolean, demoId?: string) =>
      ipcRenderer.invoke('overlay:setFullPanel', enabled, demoId),
    command: (cmd: string, arg?: number) => ipcRenderer.invoke('overlay:command', cmd, arg)
  },
  engines: {
    status: () => ipcRenderer.invoke('engines:status'),
    ensure: (kind: string) => ipcRenderer.invoke('engines:ensure', kind),
    cancel: (kind: string) => ipcRenderer.invoke('engines:cancel', kind),
    openFolder: () => ipcRenderer.invoke('engines:openFolder')
  },
  app: {
    version: () => ipcRenderer.invoke('app:version'),
    revealInFolder: (path: string) => ipcRenderer.invoke('app:revealInFolder', path),
    openFolder: (path: string) => ipcRenderer.invoke('app:openFolder', path),
    pickDirectory: () => ipcRenderer.invoke('app:pickDirectory'),
    openUrl: (url: string) => ipcRenderer.invoke('app:openUrl', url),
    dataDir: () => ipcRenderer.invoke('app:dataDir'),
    saveTextFile: (opts) => ipcRenderer.invoke('app:saveTextFile', opts),
    exportDiagnostics: () => ipcRenderer.invoke('app:exportDiagnostics'),
    getPathForFile: (file: File) => {
      try {
        return webUtils.getPathForFile(file)
      } catch {
        return ''
      }
    }
  },
  update: {
    check: (opts?: { force?: boolean }) => ipcRenderer.invoke('update:check', opts),
    snooze: (hours: number) => ipcRenderer.invoke('update:snooze', hours),
    skip: (version: string) => ipcRenderer.invoke('update:skip', version),
    install: (assetUrl: string, version: string) =>
      ipcRenderer.invoke('update:install', assetUrl, version)
  },
  onEvent: <T extends MainEventType>(
    type: T,
    cb: (e: Extract<MainEvent, { type: T }>) => void
  ) => {
    const listener = (_e: Electron.IpcRendererEvent, payload: Extract<MainEvent, { type: T }>) =>
      cb(payload)
    ipcRenderer.on(type, listener)
    return () => ipcRenderer.removeListener(type, listener)
  }
}

contextBridge.exposeInMainWorld('api', api)
