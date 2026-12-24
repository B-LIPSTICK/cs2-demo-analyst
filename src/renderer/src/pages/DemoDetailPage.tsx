import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent
} from 'react'
import {
  Avatar,
  Btn,
  Empty,
  IcBack,
  IcBookmark,
  IcChat,
  IcChevronLeft,
  IcChevronRight,
  IcFileText,
  IcFolder,
  IcJump,
  IcMic,
  IcMicOff,
  IcSpark,
  IcTranscript,
  Panel,
  Tag,
  VoicePlayButton,
  fmtBytes,
  fmtTick,
  fmtTime,
  useToast
} from '@/components/ui'
import { useT, useTKey } from '@/i18n'
import { Radar } from 'lucide-react'
import { ReplayDialog } from '@/components/replay/ReplayDialog'
import { formatMapName } from '@/utils/format'
import {
  createDemoTaskTracker,
  createInitialDetailViewState,
  extractKeyMoments,
  groupPlayersBySide,
  resolveMatchNavigation,
  resolveMatchNavKeyAction,
  type KeyMoment,
  type SpecialKillTag
} from '@/utils/demoDetail'
import {
  copyVoiceMaskCommandToClipboard,
  playOrJumpDemo,
  saveMutedPlayersSetting,
  syncLiveVoiceMask
} from '@/utils/playback'
import { buildBookmarkPlaylist } from '@shared/exportFormats'
import { buildMatchReportHtml } from '@shared/matchReport'
import {
  hasUsableVoiceSlot,
  isPlayerMuted as checkPlayerMuted,
  isTeamAllMuted,
  muteAllPlayersList,
  togglePlayerMuteList,
  toggleTeamMuteList
} from '@shared/voiceMask'
import type {
  BookmarkTag,
  DemoBookmark,
  DemoDetail,
  DemoMeta,
  KillEvent,
  PlayerInfo,
  RoundEndType,
  RoundInfo,
  Settings,
  TeamSide
} from '@shared/types'

/** Enter / Space 激活自定义可点击容器；嵌套按钮自行处理键盘时忽略。 */
function activateOnKey(e: ReactKeyboardEvent<Element>, action: () => void) {
  if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
    e.preventDefault()
    action()
  }
}

/** 跨场切页/返回后仍存活的每场后台任务锁与详情访问代数跟踪器（切场不取消后台任务，按 demoId 隔离）。 */
const detailTasks = createDemoTaskTracker()

function formatDemoNavLabel(demo: DemoMeta): string {
  const map = formatMapName(demo.mapName)
  return map ? `${map} · ${demo.fileName}` : demo.fileName
}

export function DemoDetailPage({
  id,
  orderedDemos = [],
  onSelectDemo,
  onBack,
  onGoTranscript
}: {
  id: string
  orderedDemos?: readonly DemoMeta[]
  onSelectDemo?: (id: string) => void
  onBack: () => void
  onGoTranscript: () => void
}) {
  const { t, tf, lang } = useT()
  const toast = useToast()
  const tRef = useRef(t)
  tRef.current = t
  const toastRef = useRef(toast)
  toastRef.current = toast
  const initialView = useMemo(() => createInitialDetailViewState(), [])
  const pageRef = useRef<HTMLDivElement>(null)
  const visitGenRef = useRef(0)
  const manualPollRef = useRef<{
    interval: ReturnType<typeof setInterval> | null
    timeout: ReturnType<typeof setTimeout> | null
  }>({ interval: null, timeout: null })

  const clearManualPoll = useCallback(() => {
    if (manualPollRef.current.interval) {
      clearInterval(manualPollRef.current.interval)
      manualPollRef.current.interval = null
    }
    if (manualPollRef.current.timeout) {
      clearTimeout(manualPollRef.current.timeout)
      manualPollRef.current.timeout = null
    }
  }, [])

  const makeVisitToast = useCallback(
    (targetId: string, visitGen: number) => ({
      push: (msg: string, tone?: 'ok' | 'warn' | 'err') => {
        if (detailTasks.isCurrentVisit(visitGen, targetId)) {
          toast.push(msg, tone)
        }
      }
    }),
    [toast]
  )

  const [detail, setDetail] = useState<DemoDetail | null>(null)
  const [loadingDetail, setLoadingDetail] = useState(true)
  const [parseError, setParseError] = useState<string | null>(initialView.parseError)
  const [selectedRound, setSelectedRound] = useState<number | 'all'>(initialView.selectedRound)
  const [showReplay, setShowReplay] = useState(initialView.showReplay)
  const [player, setPlayer] = useState<PlayerInfo | null>(initialView.player)
  const [settings, setSettings] = useState<Settings | null>(null)
  const [bookmarks, setBookmarks] = useState<DemoBookmark[]>([])
  const [bmTagFilter, setBmTagFilter] = useState<BookmarkTag | 'all'>(initialView.bmTagFilter)
  const [bottomTab, setBottomTab] = useState<'voice' | 'chat'>(initialView.bottomTab)

  const taskState = useSyncExternalStore(
    detailTasks.subscribe,
    () => detailTasks.getSnapshot(id),
    () => detailTasks.getSnapshot(id)
  )
  const { splitting, transcribing, parsing, exporting: exportingReport, progress } = taskState

  const matchNav = useMemo(() => resolveMatchNavigation(orderedDemos, id), [orderedDemos, id])
  const canNavigatePrev = matchNav.canPrev && Boolean(onSelectDemo)
  const canNavigateNext = matchNav.canNext && Boolean(onSelectDemo)

  const goPrevMatch = useCallback(() => {
    if (matchNav.prev && onSelectDemo) onSelectDemo(matchNav.prev.id)
  }, [matchNav.prev, onSelectDemo])

  const goNextMatch = useCallback(() => {
    if (matchNav.next && onSelectDemo) onSelectDemo(matchNav.next.id)
  }, [matchNav.next, onSelectDemo])

  // 上一场 / 下一场键盘导航（屏蔽输入框、弹窗与非当前页签）
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      const isVisible = Boolean(pageRef.current && pageRef.current.getClientRects().length > 0)
      const hasOpenModal =
        showReplay ||
        player !== null ||
        Boolean(document.querySelector('dialog[open], .modal-overlay'))
      const action = resolveMatchNavKeyAction(
        {
          key: e.key,
          code: e.code,
          altKey: e.altKey,
          ctrlKey: e.ctrlKey,
          metaKey: e.metaKey,
          shiftKey: e.shiftKey,
          isComposing: e.isComposing,
          defaultPrevented: e.defaultPrevented,
          repeat: e.repeat,
          targetTagName: target?.tagName,
          targetIsContentEditable: Boolean(target?.isContentEditable)
        },
        {
          isVisible,
          hasOpenModal,
          canPrev: canNavigatePrev,
          canNext: canNavigateNext
        }
      )
      if (!action) return
      e.preventDefault()
      if (action === 'prev') goPrevMatch()
      else goNextMatch()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [canNavigateNext, canNavigatePrev, goNextMatch, goPrevMatch, player, showReplay])

  // 按 demoId 持续跟踪后台语音/解析事件：切场后不丢进度、不串显、不遗留死锁
  useEffect(() => {
    const hideTimers = new Map<string, ReturnType<typeof setTimeout>>()
    const clearHideTimer = (demoId: string) => {
      const timer = hideTimers.get(demoId)
      if (timer) {
        clearTimeout(timer)
        hideTimers.delete(demoId)
      }
    }

    const offProg = window.api.onEvent('asr:progress', (e) => {
      clearHideTimer(e.demoId)
      if (e.stage === 'done') {
        detailTasks.setProgress(e.demoId, null)
        return
      }
      const nextProg = { stage: e.stage, done: e.done, total: e.total, message: e.message }
      detailTasks.setProgress(e.demoId, nextProg)
      if (e.total > 0 && e.done >= e.total) {
        const timer = setTimeout(() => {
          hideTimers.delete(e.demoId)
          detailTasks.clearProgressIfSame(e.demoId, nextProg)
        }, 1200)
        hideTimers.set(e.demoId, timer)
      }
    })

    const offDone = window.api.onEvent('asr:done', (e) => {
      clearHideTimer(e.demoId)
      detailTasks.setProgress(e.demoId, null)
      const active = detailTasks.getActiveVisit()
      if (active && active.demoId === e.demoId) {
        const { demoId: curId, visitGen: curGen } = active
        window.api.library
          .detail(curId)
          .then((d) => {
            if (d && detailTasks.isCurrentVisit(curGen, curId)) {
              setDetail(d)
              setParseError(null)
              setLoadingDetail(false)
            }
          })
          .catch(() => {})
      }
    })

    const offDetail = window.api.onEvent('library:detail', (e) => {
      detailTasks.clearTask(e.id, 'parse')
      const active = detailTasks.getActiveVisit()
      if (e.detail && active && active.demoId === e.id) {
        clearManualPoll()
        setDetail(e.detail)
        setParseError(null)
        setLoadingDetail(false)
      }
    })

    const offItem = window.api.onEvent('library:item', (e) => {
      if (e.meta.status === 'ready') {
        detailTasks.clearTask(e.id, 'parse')
      } else if (e.meta.status === 'error') {
        detailTasks.clearTask(e.id, 'parse')
        const active = detailTasks.getActiveVisit()
        if (active && active.demoId === e.id) {
          clearManualPoll()
          setParseError(e.meta.error || tRef.current('library.error'))
          setLoadingDetail(false)
        }
      }
    })

    return () => {
      for (const timer of hideTimers.values()) clearTimeout(timer)
      hideTimers.clear()
      offProg()
      offDone()
      offDetail()
      offItem()
    }
  }, [clearManualPoll])

  const runSplit = async () => {
    const targetId = id
    const visitGen = visitGenRef.current
    const lock = detailTasks.tryStartTask(targetId, 'split', visitGen)
    if (!lock.acquired) return
    const { taskKey } = lock.entry
    const visitToast = makeVisitToast(targetId, visitGen)
    detailTasks.setProgress(
      targetId,
      { stage: 'voice-extract', done: 0, total: 1, message: t('detail.extractingVoice') },
      taskKey
    )
    try {
      const n = await window.api.voice.split(targetId)
      visitToast.push(tf('detail.splitDoneToast', { n }))
      const active = detailTasks.getActiveVisit()
      if (active && active.demoId === targetId) {
        const refreshGen = active.visitGen
        const d = await window.api.library.detail(targetId).catch(() => null)
        if (d && detailTasks.isCurrentVisit(refreshGen, targetId)) setDetail(d)
      }
    } catch (err) {
      visitToast.push(err instanceof Error ? err.message : String(err), 'err')
    } finally {
      detailTasks.finishTask(targetId, 'voice', taskKey)
    }
  }

  const runTranscribe = async () => {
    const targetId = id
    const visitGen = visitGenRef.current
    const lock = detailTasks.tryStartTask(targetId, 'transcribe', visitGen)
    if (!lock.acquired) return
    const { taskKey } = lock.entry
    const visitToast = makeVisitToast(targetId, visitGen)
    detailTasks.setProgress(
      targetId,
      { stage: 'voice-extract', done: 0, total: 1, message: t('detail.transcribingVoice') },
      taskKey
    )
    try {
      await window.api.asr.transcribe(targetId)
      visitToast.push(t('library.transcribeDone'))
      const active = detailTasks.getActiveVisit()
      if (active && active.demoId === targetId) {
        const refreshGen = active.visitGen
        const d = await window.api.library.detail(targetId).catch(() => null)
        if (d && detailTasks.isCurrentVisit(refreshGen, targetId)) setDetail(d)
      }
    } catch (err) {
      visitToast.push(err instanceof Error ? err.message : String(err), 'err')
    } finally {
      detailTasks.finishTask(targetId, 'voice', taskKey)
    }
  }

  useEffect(() => {
    window.api.settings.get().then(setSettings).catch(() => {})
    const off = window.api.onEvent('settings:changed', (e) => {
      if (e.settings) setSettings(e.settings)
    })
    return off
  }, [])

  const mutedSet = useMemo(() => new Set(settings?.overlay?.mutedPlayers ?? []), [settings?.overlay?.mutedPlayers])

  const isPlayerMuted = useCallback(
    (p?: { steamId?: string; name: string } | null) => checkPlayerMuted(p, mutedSet),
    [mutedSet]
  )

  const syncVoiceMaskToLive = useCallback(
    async (nextMutedKeys: string[], targetId = id, visitGen = visitGenRef.current) => {
      if (!detail) return
      await syncLiveVoiceMask({
        players: detail.meta.players ?? [],
        mutedKeys: nextMutedKeys,
        toast: makeVisitToast(targetId, visitGen),
        t
      })
    },
    [detail, id, makeVisitToast, t]
  )

  const copyVoiceMaskCommand = useCallback(async () => {
    if (!detail) return
    const targetId = id
    const visitGen = visitGenRef.current
    await copyVoiceMaskCommandToClipboard({
      players: detail.meta.players ?? [],
      muted: mutedSet,
      toast: makeVisitToast(targetId, visitGen),
      t
    })
  }, [detail, id, makeVisitToast, mutedSet, t])

  const addBookmark = useCallback(
    async (item: {
      tick: number
      timeSec: number
      roundNum?: number
      tag: BookmarkTag
      label: string
      playerName?: string
    }) => {
      const targetId = id
      const visitGen = visitGenRef.current
      const visitToast = makeVisitToast(targetId, visitGen)
      try {
        const created = await window.api.bookmarks.add({ demoId: targetId, ...item })
        if (detailTasks.isCurrentVisit(visitGen, targetId)) {
          setBookmarks((prev) => [...prev, created].sort((a, b) => a.tick - b.tick))
        }
        visitToast.push(t('bookmarks.added'))
      } catch {
        visitToast.push(t('common.error'), 'err')
      }
    },
    [id, makeVisitToast, t]
  )

  const updateBookmark = useCallback(
    async (bmId: string, patch: Partial<Pick<DemoBookmark, 'tag' | 'note'>>) => {
      const targetId = id
      const visitGen = visitGenRef.current
      const updated = await window.api.bookmarks.update(bmId, patch).catch(() => null)
      if (updated && detailTasks.isCurrentVisit(visitGen, targetId)) {
        setBookmarks((prev) => prev.map((b) => (b.id === bmId ? updated : b)))
      }
    },
    [id]
  )

  const removeBookmark = useCallback(
    async (bmId: string) => {
      const targetId = id
      const visitGen = visitGenRef.current
      const visitToast = makeVisitToast(targetId, visitGen)
      const ok = await window.api.bookmarks.remove(bmId).catch(() => false)
      if (ok) {
        if (detailTasks.isCurrentVisit(visitGen, targetId)) {
          setBookmarks((prev) => prev.filter((b) => b.id !== bmId))
        }
        visitToast.push(t('bookmarks.removed'))
      }
    },
    [id, makeVisitToast, t]
  )

  const copyBookmarkPlaylist = useCallback(async () => {
    if (!detail || bookmarks.length === 0) return
    const targetId = id
    const visitGen = visitGenRef.current
    const visitToast = makeVisitToast(targetId, visitGen)
    const count = bookmarks.length
    const text = buildBookmarkPlaylist(bookmarks, {
      mapName: formatMapName(detail.meta.mapName) || detail.meta.fileName,
      leadInTicks: Math.round((detail.meta.tickRate ?? 64) * 4)
    })
    try {
      await navigator.clipboard.writeText(text)
      visitToast.push(tf('bookmarks.playlistCopied', { n: count }))
    } catch {
      visitToast.push(t('playback.copyFailed'), 'err')
    }
  }, [bookmarks, detail, id, makeVisitToast, t, tf])

  const exportMatchReport = useCallback(async () => {
    if (!detail) return
    const targetId = id
    const visitGen = visitGenRef.current
    const lock = detailTasks.tryStartTask(targetId, 'export', visitGen)
    if (!lock.acquired) return
    const { taskKey } = lock.entry
    const visitToast = makeVisitToast(targetId, visitGen)
    const snapDetail = detail
    const snapBookmarks = bookmarks
    try {
      const chats = await window.api.ai.listChats().catch(() => [])
      const matchedChat = chats.find((c) => c.demoId === snapDetail.meta.id)
      let aiSummary = ''
      if (matchedChat) {
        for (let i = matchedChat.messages.length - 1; i >= 0; i--) {
          if (matchedChat.messages[i].role === 'assistant' && matchedChat.messages[i].text.trim()) {
            aiSummary = matchedChat.messages[i].text.trim()
            break
          }
        }
      }
      const html = buildMatchReportHtml({
        detail: snapDetail,
        bookmarks: snapBookmarks,
        aiSummary,
        lang
      })
      const base = (snapDetail.meta.mapName ?? 'demo').replace(/[^A-Za-z0-9_-]+/g, '_')
      const res = await window.api.app.saveTextFile({
        defaultName: `${base}_match_report.html`,
        content: html,
        filters: [{ name: 'HTML Report (*.html)', extensions: ['html'] }],
        openAfterSave: true
      })
      if (res.ok) visitToast.push(t('export.reportSuccess'))
      else if (!res.canceled && res.error) visitToast.push(tf('export.reportFailed', { msg: res.error }), 'err')
    } catch (err) {
      visitToast.push(
        tf('export.reportFailed', { msg: err instanceof Error ? err.message : String(err) }),
        'err'
      )
    } finally {
      detailTasks.finishTask(targetId, 'export', taskKey)
    }
  }, [bookmarks, detail, id, lang, makeVisitToast, t, tf])

  const togglePlayerMute = useCallback(
    async (p: { steamId?: string; name: string; slot?: number }) => {
      const targetId = id
      const visitGen = visitGenRef.current
      const visitToast = makeVisitToast(targetId, visitGen)
      const curList = settings?.overlay?.mutedPlayers ?? []
      const outcome = togglePlayerMuteList(curList, p)
      if (!outcome.ok) {
        if (outcome.reason === 'unknown-slot') {
          visitToast.push(tf('detail.slotUnknownCannotMute', { name: p.name }), 'warn')
        }
        return
      }

      const updated = await saveMutedPlayersSetting(settings, outcome.nextList)
      setSettings(updated)
      void syncVoiceMaskToLive(outcome.nextList, targetId, visitGen)
      if (outcome.action === 'unmuted') {
        visitToast.push(tf('detail.playerUnmuted', { name: p.name }))
      } else {
        visitToast.push(tf('detail.playerMuted', { name: p.name }), 'warn')
      }
    },
    [id, makeVisitToast, settings, syncVoiceMaskToLive, tf]
  )

  const muteAll = useCallback(async () => {
    if (!detail) return
    const targetId = id
    const visitGen = visitGenRef.current
    const visitToast = makeVisitToast(targetId, visitGen)
    const outcome = muteAllPlayersList(detail.meta.players ?? [])
    if (!outcome.ok) {
      visitToast.push(t('detail.allSlotsUnknown'), 'warn')
      return
    }
    const updated = await saveMutedPlayersSetting(settings, outcome.nextList)
    setSettings(updated)
    void syncVoiceMaskToLive(outcome.nextList, targetId, visitGen)
    visitToast.push(
      outcome.skippedCount > 0
        ? tf('detail.mutedPartial', { muted: outcome.mutedCount, skipped: outcome.skippedCount })
        : tf('detail.mutedAll', { muted: outcome.mutedCount }),
      'warn'
    )
  }, [detail, id, makeVisitToast, settings, syncVoiceMaskToLive, t, tf])

  const unmuteAll = useCallback(async () => {
    const targetId = id
    const visitGen = visitGenRef.current
    const visitToast = makeVisitToast(targetId, visitGen)
    const updated = await saveMutedPlayersSetting(settings, [])
    setSettings(updated)
    void syncVoiceMaskToLive([], targetId, visitGen)
    visitToast.push(t('detail.unmutedAll'))
  }, [id, makeVisitToast, settings, syncVoiceMaskToLive, t])

  const isTeamMuted = useCallback(
    (team: 'T' | 'CT') => isTeamAllMuted(detail?.meta.players ?? [], team, mutedSet),
    [detail, mutedSet]
  )

  const toggleTeamMute = useCallback(
    async (team: 'T' | 'CT') => {
      if (!detail) return
      const targetId = id
      const visitGen = visitGenRef.current
      const visitToast = makeVisitToast(targetId, visitGen)
      const cur = settings?.overlay?.mutedPlayers ?? []
      const outcome = toggleTeamMuteList(cur, detail.meta.players ?? [], team)
      const teamLabel = team === 'T' ? t('detail.teamTName') : t('detail.teamCTName')
      if (!outcome.ok) {
        if (outcome.reason === 'all-unknown-slots') {
          visitToast.push(tf('detail.teamSlotsUnknown', { team: teamLabel }), 'warn')
        }
        return
      }
      if (outcome.action === 'unmuted') {
        visitToast.push(tf('detail.teamUnmuted', { team: teamLabel }))
      } else {
        visitToast.push(
          outcome.skippedCount > 0
            ? tf('detail.teamMutedPartial', { team: teamLabel, skipped: outcome.skippedCount })
            : tf('detail.teamMuted', { team: teamLabel }),
          'warn'
        )
      }
      const updated = await saveMutedPlayersSetting(settings, outcome.nextList)
      setSettings(updated)
      void syncVoiceMaskToLive(outcome.nextList, targetId, visitGen)
    },
    [detail, id, makeVisitToast, settings, syncVoiceMaskToLive, t, tf]
  )

  // 更改 demo ID 时递增访问代数、彻底重置内部临时状态、清理旧轮询，防止 A→B→A 陈旧回写
  useEffect(() => {
    const visit = detailTasks.beginVisit(id)
    const targetId = visit.demoId
    const visitGen = visit.visitGen
    visitGenRef.current = visitGen
    clearManualPoll()

    const fresh = createInitialDetailViewState()
    setSelectedRound(fresh.selectedRound)
    setShowReplay(fresh.showReplay)
    setPlayer(fresh.player)
    setBmTagFilter(fresh.bmTagFilter)
    setBottomTab(fresh.bottomTab)
    setParseError(fresh.parseError)
    setBookmarks([])
    setDetail(null)
    setLoadingDetail(true)

    const scroller = pageRef.current?.closest('.page-scroll')
    if (scroller) scroller.scrollTop = 0

    let alive = true
    let pollTimer: ReturnType<typeof setInterval> | null = null
    let stopPollTimer: ReturnType<typeof setTimeout> | null = null
    const clearAutoPoll = () => {
      if (pollTimer) {
        clearInterval(pollTimer)
        pollTimer = null
      }
      if (stopPollTimer) {
        clearTimeout(stopPollTimer)
        stopPollTimer = null
      }
    }

    const startAutoPoll = (ownedParseTaskKey?: number) => {
      clearAutoPoll()
      pollTimer = setInterval(async () => {
        if (!alive || !detailTasks.isCurrentVisit(visitGen, targetId)) {
          clearAutoPoll()
          return
        }
        const nd = await window.api.library.detail(targetId).catch(() => null)
        if (!alive || !detailTasks.isCurrentVisit(visitGen, targetId)) {
          clearAutoPoll()
          return
        }
        if (nd) {
          clearAutoPoll()
          if (ownedParseTaskKey !== undefined) {
            detailTasks.finishTask(targetId, 'parse', ownedParseTaskKey)
          } else {
            detailTasks.clearTask(targetId, 'parse')
          }
          setDetail(nd)
          setParseError(null)
          setLoadingDetail(false)
          return
        }
        const curList = await window.api.library.list().catch(() => [])
        if (!alive || !detailTasks.isCurrentVisit(visitGen, targetId)) {
          clearAutoPoll()
          return
        }
        const curMeta = curList.find((item) => item.id === targetId)
        if (curMeta?.status === 'error') {
          clearAutoPoll()
          if (ownedParseTaskKey !== undefined) {
            detailTasks.finishTask(targetId, 'parse', ownedParseTaskKey)
          } else {
            detailTasks.clearTask(targetId, 'parse')
          }
          setParseError(curMeta.error || tRef.current('library.error'))
          setLoadingDetail(false)
        }
      }, 500)

      stopPollTimer = setTimeout(() => {
        clearAutoPoll()
        if (ownedParseTaskKey !== undefined) {
          detailTasks.finishTask(targetId, 'parse', ownedParseTaskKey)
        } else {
          detailTasks.clearTask(targetId, 'parse')
        }
        if (alive && detailTasks.isCurrentVisit(visitGen, targetId)) {
          setParseError(tRef.current('detail.parseTimeout'))
          setLoadingDetail(false)
        }
      }, 60000)
    }

    window.api.bookmarks
      .list(targetId)
      .then((list) => {
        if (alive && detailTasks.isCurrentVisit(visitGen, targetId)) setBookmarks(list)
      })
      .catch(() => {
        if (alive && detailTasks.isCurrentVisit(visitGen, targetId)) setBookmarks([])
      })

    window.api.library
      .detail(targetId)
      .then(async (d) => {
        if (!alive || !detailTasks.isCurrentVisit(visitGen, targetId)) return
        if (d) {
          detailTasks.clearTask(targetId, 'parse')
          setDetail(d)
          setParseError(null)
          setLoadingDetail(false)
          return
        }
        // 详情缓存失效（解析器升级）→ 检查 index 中 meta 状态并自动重新解析
        const list = await window.api.library.list().catch(() => [])
        if (!alive || !detailTasks.isCurrentVisit(visitGen, targetId)) return
        const m = list.find((item) => item.id === targetId)
        if (m?.status === 'error') {
          detailTasks.clearTask(targetId, 'parse')
          setParseError(m.error || tRef.current('library.error'))
          setLoadingDetail(false)
        } else if (m?.status === 'ready') {
          const lock = detailTasks.tryStartTask(targetId, 'parse', visitGen)
          if (lock.acquired) {
            const { taskKey } = lock.entry
            window.api.library
              .parse(targetId)
              .then(() => {
                if (!alive || !detailTasks.isCurrentVisit(visitGen, targetId)) return
                startAutoPoll(taskKey)
              })
              .catch((err) => {
                clearAutoPoll()
                detailTasks.finishTask(targetId, 'parse', taskKey)
                if (alive && detailTasks.isCurrentVisit(visitGen, targetId)) {
                  const msg = err instanceof Error && err.message ? err.message : tRef.current('library.error')
                  setParseError(msg)
                  setLoadingDetail(false)
                  toastRef.current.push(msg, 'err')
                }
              })
          } else {
            startAutoPoll()
          }
        } else if (m?.status === 'parsing' || detailTasks.getSnapshot(targetId).parsing) {
          startAutoPoll()
        } else {
          setLoadingDetail(false)
        }
      })
      .catch((err) => {
        clearAutoPoll()
        if (alive && detailTasks.isCurrentVisit(visitGen, targetId)) {
          const msg = err instanceof Error && err.message ? err.message : tRef.current('library.error')
          setParseError(msg)
          setLoadingDetail(false)
        }
      })

    return () => {
      alive = false
      clearAutoPoll()
      clearManualPoll()
      detailTasks.endVisit(visitGen)
    }
  }, [clearManualPoll, id])

  /** 局外一键启动或局内跳转（三页统一：CS2 未运行直接拉起定位，运行中复制指令） */
  const playFromTick = async (tick?: number) => {
    if (!detail) return
    const targetId = id
    const visitGen = visitGenRef.current
    await playOrJumpDemo({
      demoId: detail.meta.id,
      demoPath: detail.meta.path,
      tick,
      toast: makeVisitToast(targetId, visitGen),
      t
    })
  }

  const jump = async (tick: number) => {
    await playFromTick(tick)
  }

  /** 播放：调用 CS2 原生内置播放器（+exec cfg）稳定原画质播放 */
  const playInCs2 = async () => {
    await playFromTick(round ? round.startTick : undefined)
  }

  const parseAndWait = async () => {
    const targetId = id
    const visitGen = visitGenRef.current
    const lock = detailTasks.tryStartTask(targetId, 'parse', visitGen)
    if (!lock.acquired) return
    const { taskKey } = lock.entry
    const visitToast = makeVisitToast(targetId, visitGen)
    clearManualPoll()
    setParseError(null)
    setLoadingDetail(true)
    try {
      await window.api.library.parse(targetId)
    } catch (err) {
      clearManualPoll()
      detailTasks.finishTask(targetId, 'parse', taskKey)
      if (detailTasks.isCurrentVisit(visitGen, targetId)) {
        const msg = err instanceof Error && err.message ? err.message : tRef.current('library.error')
        setParseError(msg)
        setLoadingDetail(false)
        visitToast.push(msg, 'err')
      }
      return
    }

    if (!detailTasks.isCurrentVisit(visitGen, targetId)) return
    visitToast.push(t('library.parseStart'))

    manualPollRef.current.interval = setInterval(async () => {
      if (!detailTasks.isCurrentVisit(visitGen, targetId)) {
        clearManualPoll()
        return
      }
      const d = await window.api.library.detail(targetId).catch(() => null)
      if (!detailTasks.isCurrentVisit(visitGen, targetId)) {
        clearManualPoll()
        return
      }
      if (d) {
        clearManualPoll()
        detailTasks.finishTask(targetId, 'parse', taskKey)
        setDetail(d)
        setParseError(null)
        setLoadingDetail(false)
        return
      }
      const curList = await window.api.library.list().catch(() => [])
      if (!detailTasks.isCurrentVisit(visitGen, targetId)) {
        clearManualPoll()
        return
      }
      const curMeta = curList.find((item) => item.id === targetId)
      if (curMeta?.status === 'error') {
        clearManualPoll()
        detailTasks.finishTask(targetId, 'parse', taskKey)
        setParseError(curMeta.error || tRef.current('library.error'))
        setLoadingDetail(false)
      }
    }, 500)

    manualPollRef.current.timeout = setTimeout(() => {
      clearManualPoll()
      detailTasks.finishTask(targetId, 'parse', taskKey)
      if (detailTasks.isCurrentVisit(visitGen, targetId)) {
        setParseError(tRef.current('detail.parseTimeout'))
        setLoadingDetail(false)
      }
    }, 60000)
  }

  // 保证所有 Hook 在组件顶层无条件执行（严禁放在 if (!detail) 之后，避免 React Error #310）
  const allKills = useMemo(() => (detail ? detail.rounds.flatMap((r) => r.kills) : []), [detail])
  const round = useMemo(
    () =>
      detail && selectedRound !== 'all'
        ? detail.rounds.find((r) => r.roundNum === selectedRound) ?? null
        : null,
    [detail, selectedRound]
  )
  const feedKills = round ? round.kills : allKills
  // 击杀流按时间正序：比赛开始 → 结束
  const sortedKills = useMemo(() => [...feedKills].sort((a, b) => a.tick - b.tick), [feedKills])

  // 局内语音：联动 selectedRound 对局筛选，并按时间正序排列
  const filteredVoice = useMemo(() => {
    if (!detail) return []
    const list =
      selectedRound === 'all'
        ? detail.voice
        : detail.voice.filter((v) => {
            if (v.roundNum !== undefined) return v.roundNum === selectedRound
            const r = detail.rounds.find((x) => x.roundNum === selectedRound)
            return r ? v.tick >= r.startTick && v.tick <= r.endTick : false
          })
    return [...list].sort((a, b) => a.tick - b.tick)
  }, [detail, selectedRound])

  // 局内文字：联动 selectedRound 对局筛选，并按时间正序排列
  const filteredChat = useMemo(() => {
    if (!detail) return []
    const list =
      selectedRound === 'all'
        ? detail.chat
        : detail.chat.filter((c) => {
            if (c.roundNum !== undefined) return c.roundNum === selectedRound
            const r = detail.rounds.find((x) => x.roundNum === selectedRound)
            return r ? c.tick >= r.startTick && c.tick <= r.endTick : false
          })
    return [...list].sort((a, b) => a.tick - b.tick)
  }, [detail, selectedRound])

  const playerGroups = useMemo(
    () => groupPlayersBySide(detail?.meta.players ?? []),
    [detail]
  )
  const keyMoments = useMemo(
    () =>
      detail
        ? extractKeyMoments(detail, {
            hideFiveVFiveEconomy: (detail.meta.players ?? []).length !== 10
          })
        : [],
    [detail]
  )

  const matchNavControls = (
    <div className="detail-match-nav" role="group" aria-label={t('detail.matchNavAria')}>
      <button
        type="button"
        className="step-btn detail-match-nav-btn"
        disabled={!canNavigatePrev}
        onClick={goPrevMatch}
        aria-keyshortcuts="Alt+ArrowLeft BracketLeft"
        title={
          matchNav.prev
            ? tf('detail.prevMatchTip', { name: formatDemoNavLabel(matchNav.prev) })
            : matchNav.index < 0
              ? t('detail.matchNavOutOfList')
              : t('detail.prevMatchDisabled')
        }
      >
        <IcChevronLeft size={12} />
        <span>{t('detail.prevMatch')}</span>
      </button>
      {matchNav.index >= 0 && (
        <span
          className="detail-match-nav-pos"
          aria-live="polite"
          title={tf('detail.matchNavPos', { cur: matchNav.index + 1, total: matchNav.total })}
        >
          {matchNav.index + 1} / {matchNav.total}
        </span>
      )}
      <button
        type="button"
        className="step-btn detail-match-nav-btn"
        disabled={!canNavigateNext}
        onClick={goNextMatch}
        aria-keyshortcuts="Alt+ArrowRight BracketRight"
        title={
          matchNav.next
            ? tf('detail.nextMatchTip', { name: formatDemoNavLabel(matchNav.next) })
            : matchNav.index < 0
              ? t('detail.matchNavOutOfList')
              : t('detail.nextMatchDisabled')
        }
      >
        <span>{t('detail.nextMatch')}</span>
        <IcChevronRight size={12} />
      </button>
    </div>
  )

  if (!detail) {
    const currentOrdered = orderedDemos.find((d) => d.id === id)
    return (
      <div className="page detail-page" ref={pageRef}>
        <div className="detail-empty-nav">
          <Btn variant="ghost" size="sm" onClick={onBack}>
            <IcBack size={12} />
            {t('common.back')}
          </Btn>
          {matchNavControls}
          {currentOrdered && (
            <span className="muted detail-empty-file" title={currentOrdered.path}>
              {formatDemoNavLabel(currentOrdered)}
            </span>
          )}
        </div>
        {loadingDetail || parsing ? (
          <Empty ghost="DEMO" hint={t('detail.loadingDetail')} />
        ) : parseError ? (
          <Empty ghost={t('detail.parseFailedTitle')} hint={parseError}>
            <Btn variant="danger" onClick={parseAndWait} disabled={parsing} style={{ marginTop: 8 }}>
              {t('library.retry')}
            </Btn>
          </Empty>
        ) : (
          <Empty ghost="DEMO" hint={t('library.notParsed')}>
            <Btn variant="accent" onClick={parseAndWait} disabled={parsing} style={{ marginTop: 8 }}>
              {t('library.parseNow')}
            </Btn>
          </Empty>
        )}
      </div>
    )
  }

  const { meta, rounds, chat, voice } = detail

  // ★保守模式检测：Rush 等非 5v5 模式通常不是 10 人。无法可靠读取 GameRules 时，
  //   至少用 players.length !== 10 提示，并隐藏 5v5/MR12 专属统计，避免伪造。
  const playerCount = (meta.players ?? []).length
  const unsupportedMode = playerCount !== 10
  // 只统计有有效槽位且已静音的选手；槽位未知的旧设置不计入“已静音”人数。
  const mutedPlayerCount = (meta.players ?? []).filter(
    (p) => hasUsableVoiceSlot(p) && isPlayerMuted(p)
  ).length

  // 已转写：用转写段累计时长；未转写：回退用解析时检测到的语音时长（meta.voiceSec）
  const voiceSecs =
    voice.length > 0 ? voice.reduce((s, v) => s + (v.endSec - v.timeSec), 0) : (meta.voiceSec ?? 0)

  return (
    <div className="page detail-page" ref={pageRef}>
      {showReplay && (
        <ReplayDialog
          detail={detail}
          initialRound={round?.roundNum}
          onClose={() => setShowReplay(false)}
        />
      )}
      {unsupportedMode && (
        <div
          style={{
            marginBottom: 12,
            padding: '10px 14px',
            borderRadius: 8,
            border: '1px solid rgba(255, 159, 10, 0.35)',
            background: 'rgba(255, 159, 10, 0.10)',
            color: '#ffb340',
            fontSize: 12.5,
            lineHeight: 1.6
          }}
        >
          <b>{t('detail.unsupportedModeTitle')}</b>
          <span style={{ marginLeft: 8 }}>
            {tf('detail.unsupportedModeDesc', { count: playerCount })}
          </span>
        </div>
      )}
      {/* HUD 头部 */}
      <Panel className="hud-accent detail-hero" raised>
        <div className="detail-hero-body">
          <div className="detail-hero-head">
            <div className="detail-hero-title">
              <div className="flex gap-8 detail-map-heading">
                <Btn variant="ghost" size="sm" onClick={onBack}>
                  <IcBack size={12} />
                  {t('common.back')}
                </Btn>
                {matchNavControls}
                <span className="map detail-map">
                  {formatMapName(meta.mapName) || '—'}
                </span>
                {meta.hasVoice === true && (
                  <Tag tone="voice" dot>
                    {t('library.voice')}
                  </Tag>
                )}
              </div>
              <div className="file muted detail-file" title={meta.path}>
                {meta.fileName} · {fmtBytes(meta.sizeBytes)}
              </div>
            </div>
            <div className="detail-hero-actions">
              <Btn
                size="sm"
                className="detail-replay-button"
                variant="accent"
                title={t('replay.intro')}
                aria-haspopup="dialog"
                onClick={() => setShowReplay(true)}
              >
                <Radar size={15} aria-hidden="true" />
                {t('replay.open')}
              </Btn>
              <Btn
                size="sm"
                variant="accent"
                onClick={playInCs2}
                title={
                  round
                    ? tf('detail.playRoundTitle', { round: round.roundNum })
                    : t('detail.playFullTitle')
                }
              >
                <IcJump size={12} />
                {round ? t('detail.playRound').replace('{round}', String(round.roundNum)) : t('detail.playInCs2')}
              </Btn>
              <Btn
                size="sm"
                variant="primary"
                onClick={() => onGoTranscript()}
                title={t('detail.goTranscriptHint')}
              >
                <IcTranscript size={12} />
                {t('detail.goTranscript')}
              </Btn>
              <Btn
                size="sm"
                variant="ghost"
                onClick={exportMatchReport}
                disabled={exportingReport}
                title={t('export.reportTip')}
              >
                <IcFileText size={12} />
                {t('export.reportBtn')}
              </Btn>
              <Btn
                size="sm"
                variant="ghost"
                className="detail-icon-btn"
                onClick={() => window.api.app.revealInFolder(meta.path)}
                title={t('detail.revealFileTitle')}
                aria-label={t('detail.revealFileTitle')}
              >
                <IcFolder size={12} />
              </Btn>
            </div>
          </div>

          {/* 比分条 */}
          <div className="detail-score-row">
            <div className="detail-matchup">
              <div className="detail-side t">
                <span className="detail-side-label" title={meta.teamT}>T{meta.teamT && meta.teamT !== 'T' ? ` · ${meta.teamT}` : ''}</span>
                <span className="detail-score">{meta.scoreT ?? '—'}</span>
              </div>
              <span className="detail-score-sep">:</span>
              <div className="detail-side ct">
                <span className="detail-side-label" title={meta.teamCT}>CT{meta.teamCT && meta.teamCT !== 'CT' ? ` · ${meta.teamCT}` : ''}</span>
                <span className="detail-score">{meta.scoreCT ?? '—'}</span>
              </div>
            </div>
            <div className="detail-meta">
              {[
                [t('library.duration'), fmtTime(meta.durationSec ?? 0)],
                [t('library.rounds'), String(meta.roundCount ?? 0)],
                [t('detail.voice'), `${voice.length} · ${Math.round(voiceSecs)}s`],
                [t('detail.chat'), String(chat.length)]
              ].map(([k, v]) => (
                <div key={k} className="detail-meta-item">
                  <div className="detail-meta-label">{k}</div>
                  <div className="detail-meta-value">{v}</div>
                </div>
              ))}
            </div>
          </div>

          {/* 回合胜负走势图（CS:GO / CS2 官方比赛计分板风格） */}
          {!unsupportedMode && (
            <div className="detail-timeline">
              <MatchTimelineBar
                rounds={rounds}
                selectedRound={selectedRound === 'all' ? undefined : selectedRound}
                onSelectRound={(r) => setSelectedRound((cur) => (cur === r ? 'all' : r))}
              />
            </div>
          )}
        </div>
      </Panel>

      {/* 选手数据计分板（全宽展示，空间宽敞清晰） */}
      <Panel
        raised
        className="detail-players"
        hd={
          <div className="flex between" style={{ alignItems: 'center', width: '100%', flexWrap: 'wrap', gap: 8 }}>
            <div className="flex detail-players-title" style={{ alignItems: 'center', gap: 8 }}>
              <span className="detail-panel-title">{t('detail.players')}</span>
              {mutedPlayerCount > 0 ? (
                <span
                  className="tag alert"
                  style={{
                    fontSize: 11.5,
                    padding: '2px 8px',
                    borderRadius: 999,
                    height: 'auto',
                    background: 'rgba(255, 69, 58, 0.15)',
                    color: '#ff453a',
                    borderColor: 'rgba(255, 69, 58, 0.35)'
                  }}
                >
                  {tf('detail.mutedCount', { n: mutedPlayerCount })}
                </span>
              ) : (
                <span className="muted" style={{ fontSize: 11.5, fontWeight: 'normal' }}>
                  {t('detail.allUnmutedBadge')}
                </span>
              )}
            </div>
            <div className="flex" style={{ alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              {mutedPlayerCount > 0 ? (
                <Btn size="sm" variant="ghost" onClick={unmuteAll}>
                  {t('detail.unmuteAllBtn')}
                </Btn>
              ) : (
                <Btn size="sm" variant="ghost" onClick={muteAll}>
                  {t('detail.muteAllBtn')}
                </Btn>
              )}
              <Btn
                size="sm"
                variant={isTeamMuted('T') ? 'secondary' : 'ghost'}
                onClick={() => toggleTeamMute('T')}
                title={isTeamMuted('T') ? t('detail.unmuteTTip') : t('detail.muteTTip')}
              >
                {isTeamMuted('T') ? t('detail.unmuteTBtn') : t('detail.muteTBtn')}
              </Btn>
              <Btn
                size="sm"
                variant={isTeamMuted('CT') ? 'secondary' : 'ghost'}
                onClick={() => toggleTeamMute('CT')}
                title={isTeamMuted('CT') ? t('detail.unmuteCTTip') : t('detail.muteCTTip')}
              >
                {isTeamMuted('CT') ? t('detail.unmuteCTBtn') : t('detail.muteCTBtn')}
              </Btn>
              <Btn
                size="sm"
                variant="ghost"
                onClick={copyVoiceMaskCommand}
                title={t('detail.copyMuteCmdTip')}
              >
                {t('detail.copyMuteCmd')}
              </Btn>
            </div>
          </div>
        }
      >
        {playerGroups.length === 0 ? (
          <div className="muted detail-empty">{t('detail.noPlayers')}</div>
        ) : (
          <div className="tbl-wrap detail-table-wrap">
            <table className="tbl detail-table">
            <thead>
              <tr>
                <th>#</th>
                <th>{t('detail.players')}</th>
                <th style={{ textAlign: 'center' }}>{t('detail.colMic')}</th>
                <th>{t('detail.hud.rating')}</th>
                <th>{t('detail.hud.adr')}</th>
                <th>{t('detail.hud.kast')}</th>
                <th>{t('detail.hud.kills')}</th>
                <th>{t('detail.hud.deaths')}</th>
                <th>{t('detail.hud.hs')}</th>
                <th>{t('detail.hud.fkfd')}</th>
                <th>{t('detail.hud.ud')}</th>
                <th>{t('detail.hud.fa')}</th>
                <th>{t('detail.hud.mvp')}</th>
              </tr>
            </thead>
            {playerGroups.map((group) => {
              const sideKey = group.side.toLowerCase()
              const sideTitle =
                group.side === 'T'
                  ? t('detail.groupSideT')
                  : group.side === 'CT'
                    ? t('detail.groupSideCT')
                    : t('detail.groupSideUnknown')
              const sideNote =
                group.side === 'UNKNOWN'
                  ? t('detail.groupUnknownHint')
                  : t('detail.groupStartingSide')
              return (
                <tbody key={group.side} className={`detail-team-tbody side-${sideKey}`}>
                  <tr className={`detail-team-group-row side-${sideKey}`}>
                    <td colSpan={13}>
                      <div className="detail-team-group-bar">
                        <div className="detail-team-group-id">
                          <span className={`detail-team-chip ${sideKey}`}>{group.side}</span>
                          <span className="detail-team-group-name">{sideTitle}</span>
                          <span className="detail-team-group-count">
                            {tf('detail.groupCount', { n: group.players.length })}
                          </span>
                          {sideNote && <span className="detail-team-group-note">{sideNote}</span>}
                        </div>
                        <div className="detail-team-group-stats">
                          <span>
                            {tf('detail.groupSummaryKd', {
                              kills: group.totalKills,
                              deaths: group.totalDeaths
                            })}
                          </span>
                          {group.avgAdr !== null && (
                            <span>{tf('detail.groupSummaryAdr', { adr: group.avgAdr.toFixed(1) })}</span>
                          )}
                          {group.avgRating !== null && (
                            <span>
                              {tf('detail.groupSummaryRating', { rating: group.avgRating.toFixed(2) })}
                            </span>
                          )}
                        </div>
                      </div>
                    </td>
                  </tr>
                  {group.players.map((p, i) => {
                    const muted = isPlayerMuted(p)
                    const slotKnown = hasUsableVoiceSlot(p)
                    return (
                      <tr
                        key={p.steamId || `${group.side}-${p.name}-${i}`}
                        className={`player-row ${muted ? 'player-muted' : ''}`}
                        onClick={() => setPlayer(p)}
                        title={t('detail.playerDetail')}
                      >
                        <td className="num muted">{i + 1}</td>
                        <td>
                          <button
                            type="button"
                            className="player-name-btn"
                            aria-label={tf('detail.viewPlayerAria', { name: p.name })}
                            onClick={(e) => {
                              e.stopPropagation()
                              setPlayer(p)
                            }}
                          >
                            <Avatar name={p.name} team={p.team} size={24} avatar={p.avatar} muted={muted} />
                            <span
                              className={`nm detail-player-name ${p.team === 'T' ? 't' : p.team === 'CT' ? 'ct' : ''}${muted ? ' is-muted' : ''}`}
                            >
                              {p.name}
                            </span>
                            {p.team === 'T' || p.team === 'CT' ? (
                              <span className={`detail-team-chip ${p.team === 'T' ? 't' : 'ct'}`}>{p.team}</span>
                            ) : (
                              <span className="detail-team-chip unknown">
                                {p.team === 'SPEC' ? 'SPEC' : 'UNKNOWN'}
                              </span>
                            )}
                          </button>
                        </td>
                        <td onClick={(e) => e.stopPropagation()} style={{ textAlign: 'center' }}>
                          <button
                            type="button"
                            className={`btn-mic-toggle ${!slotKnown ? 'unknown' : muted ? 'muted' : 'active'}`}
                            onClick={() => togglePlayerMute(p)}
                            disabled={!slotKnown && !muted}
                            title={
                              !slotKnown
                                ? t('detail.slotUnknownTip')
                                : muted
                                  ? tf('detail.clickUnmutePlayer', {
                                      name: p.name,
                                      slot: typeof p.slot === 'number' ? ` (Slot ${p.slot})` : ''
                                    })
                                  : tf('detail.clickMutePlayer', {
                                      name: p.name,
                                      slot: typeof p.slot === 'number' ? ` (Slot ${p.slot})` : ''
                                    })
                            }
                          >
                            {muted ? <IcMicOff size={12} /> : <IcMic size={12} />}
                            <span>
                              {!slotKnown
                                ? t('detail.slotUnknownShort')
                                : muted
                                  ? t('detail.micMutedShort')
                                  : t('detail.micOpenShort')}
                            </span>
                          </button>
                          {!slotKnown && (
                            <div className="detail-slot-warn">
                              {t('detail.slotUnknownTip')}
                            </div>
                          )}
                        </td>
                        <td
                          className={`num ${p.rating && p.rating >= 1.2 ? 'win-rating' : p.rating && p.rating < 0.85 ? 'low-rating' : ''}`}
                          style={{ fontWeight: 700 }}
                        >
                          {p.rating !== undefined ? p.rating.toFixed(2) : '—'}
                        </td>
                        <td className="num" style={{ fontWeight: 600 }}>{p.adr !== undefined ? p.adr : '—'}</td>
                        <td className="num">{p.kast !== undefined ? `${p.kast}%` : '—'}</td>
                        <td className="num">{p.kills}</td>
                        <td className="num">{p.deaths}</td>
                        <td className="num">{p.hsp}%</td>
                        <td className="num">{p.firstKills !== undefined ? `${p.firstKills}/${p.firstDeaths ?? 0}` : '—'}</td>
                        <td
                          className="num"
                          title={tf('detail.utilDamageTip', {
                            total: p.utilityDamage ?? 0,
                            avg: p.utilityDamagePerRound ?? 0
                          })}
                        >
                          {p.utilityDamage ?? 0}
                        </td>
                        <td className="num">{p.flashAssists ?? 0}</td>
                        <td className="num">{p.mvp}</td>
                      </tr>
                    )
                  })}
                </tbody>
              )
            })}
            </table>
          </div>
        )}
      </Panel>

      {/* 真实数据驱动：本场关键瞬间速览（多杀 / 特殊击杀 / 经济翻盘 / 语音最密回合） */}
      {keyMoments.length > 0 && (
        <KeyMomentsStrip
          moments={keyMoments}
          selectedRound={selectedRound}
          tickRate={meta.tickRate ?? 64}
          onSelectMoment={(m) => {
            setSelectedRound((cur) => (cur === m.roundNum ? 'all' : m.roundNum))
            if (m.kind === 'voice-peak') setBottomTab('voice')
          }}
          onJump={(tick) => void jump(tick)}
          onBookmark={(item) => void addBookmark(item)}
        />
      )}

      {/* 回合简报 */}
      {round && (
        <RoundStrip
          round={round}
          tickRate={meta.tickRate ?? 64}
          onJump={jump}
          onBookmark={() =>
            void addBookmark({
              tick: round.startTick,
              timeSec: round.startTick / (meta.tickRate ?? 64),
              roundNum: round.roundNum,
              tag: 'tactic',
              label: `${tf('detail.roundLabel', { r: round.roundNum })} (${round.winner})`
            })
          }
        />
      )}

      {/* 精彩瞬间书签 / 待剪辑清单 */}
      <Panel
        className="detail-bookmarks-panel"
        hd={
          <div className="flex between" style={{ alignItems: 'center', width: '100%', gap: 8, flexWrap: 'wrap' }}>
            <div className="flex" style={{ alignItems: 'center', gap: 8 }}>
              <IcBookmark size={13} />
              <span>{t('bookmarks.title')}</span>
              <Tag tone="ghost">{bookmarks.length}</Tag>
            </div>
            <div className="flex" style={{ alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              {(['all', 'highlight', 'clutch', 'voice', 'mistake', 'tactic'] as const).map((tag) => (
                <button
                  key={tag}
                  type="button"
                  className={`bm-filter-chip ${bmTagFilter === tag ? 'on' : ''}`}
                  onClick={() => setBmTagFilter(tag)}
                >
                  {tag === 'all' ? t('common.all') : t(`bookmarks.tag.${tag}`)}
                </button>
              ))}
              {bookmarks.length > 0 && (
                <Btn size="sm" variant="ghost" onClick={copyBookmarkPlaylist}>
                  {t('bookmarks.copyPlaylist')}
                </Btn>
              )}
            </div>
          </div>
        }
      >
        <div className="panel-bd detail-bookmarks-body">
          {bookmarks.length === 0 ? (
            <div className="muted detail-bookmarks-empty">{t('bookmarks.empty')}</div>
          ) : (
            <div className="bm-list">
              {bookmarks
                .filter((b) => bmTagFilter === 'all' || b.tag === bmTagFilter)
                .map((b) => (
                  <div key={b.id} className="bm-item">
                    <select
                      className="bm-tag-select"
                      aria-label={t('bookmarks.title')}
                      value={b.tag}
                      onChange={(e) => void updateBookmark(b.id, { tag: e.target.value as BookmarkTag })}
                    >
                      {(['highlight', 'clutch', 'voice', 'mistake', 'tactic', 'note'] as const).map((tg) => (
                        <option key={tg} value={tg}>
                          {t(`bookmarks.tag.${tg}`)}
                        </option>
                      ))}
                    </select>
                    <span className="mono muted bm-time">
                      {b.roundNum ? `R${b.roundNum} · ` : ''}
                      {fmtTick(b.tick, meta.tickRate ?? 64)}
                    </span>
                    <span className="bm-label" title={b.label}>
                      {b.label}
                    </span>
                    <input
                      className="input bm-note-input"
                      placeholder={t('bookmarks.notePlaceholder')}
                      defaultValue={b.note ?? ''}
                      onBlur={(e) => {
                        if (e.target.value !== (b.note ?? '')) {
                          void updateBookmark(b.id, { note: e.target.value })
                        }
                      }}
                    />
                    <button
                      type="button"
                      className="icon-btn jump"
                      title={t('transcript.jump')}
                      onClick={() => jump(Math.max(0, b.tick - Math.round((meta.tickRate ?? 64) * 4)))}
                    >
                      <IcJump size={13} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      title={t('common.delete')}
                      aria-label={t('common.delete')}
                      onClick={() => void removeBookmark(b.id)}
                    >
                      ✕
                    </button>
                  </div>
                ))}
            </div>
          )}
        </div>
      </Panel>

      {/* 底部两栏：击杀战报 + 局内通信（语音 & 聊天，随选定回合联动） */}
      <div className="grid-2 demo-bottom-grid detail-bottom">
        {/* 左栏：击杀战报 */}
        <Panel
          className="detail-kill-panel"
          hd={
            <div className="flex" style={{ alignItems: 'center', justifyContent: 'space-between', width: '100%' }}>
              <span>{`${t('detail.killfeed')} · ${selectedRound === 'all' ? t('common.all') : tf('detail.roundLabel', { r: selectedRound })}`}</span>
              {rounds.length > 0 && (
                <div className="header-steppers">
                  <button
                    type="button"
                    className="step-btn"
                    disabled={selectedRound === 'all'}
                    onClick={() => {
                      if (selectedRound !== 'all') {
                        const idx = rounds.findIndex((r) => r.roundNum === selectedRound)
                        if (idx > 0) setSelectedRound(rounds[idx - 1].roundNum)
                        else setSelectedRound('all')
                      }
                    }}
                    title={t('detail.prevRoundTip')}
                  >
                    <IcChevronLeft size={11} />
                    <span>{t('detail.prevRound')}</span>
                  </button>
                  <button
                    type="button"
                    className="step-btn"
                    disabled={selectedRound === rounds[rounds.length - 1]?.roundNum}
                    onClick={() => {
                      if (selectedRound === 'all') {
                        if (rounds.length > 0) setSelectedRound(rounds[0].roundNum)
                      } else {
                        const idx = rounds.findIndex((r) => r.roundNum === selectedRound)
                        if (idx >= 0 && idx < rounds.length - 1) {
                          setSelectedRound(rounds[idx + 1].roundNum)
                        }
                      }
                    }}
                    title={t('detail.nextRoundTip')}
                  >
                    <span>{t('detail.nextRound')}</span>
                    <IcChevronRight size={11} />
                  </button>
                </div>
              )}
            </div>
          }
        >
          <div style={{ padding: '10px 0' }}>
            <RoundFilterBar
              rounds={rounds}
              selectedRound={selectedRound}
              onSelectRound={setSelectedRound}
              allLabel={t('common.all')}
            />
            <div className="kill-list detail-kill-list" style={{ maxHeight: 440, overflowY: 'auto' }}>
              {sortedKills.map((k, i) => {
                const roundObj = rounds.find((r) => r.roundNum === k.roundNum)
                return (
                  <KillRow
                    key={`${k.tick}-${i}`}
                    kill={k}
                    tickRate={meta.tickRate ?? 64}
                    roundStartTick={roundObj?.startTick}
                    onJump={jump}
                    onBookmark={() =>
                      void addBookmark({
                        tick: k.tick,
                        timeSec: k.timeSec,
                        roundNum: k.roundNum,
                        tag: 'highlight',
                        label: `${k.attackerName ?? '—'} [${k.weapon}] ${k.victimName ?? '—'}`,
                        playerName: k.attackerName
                      })
                    }
                  />
                )
              })}
              {sortedKills.length === 0 && (
                <div className="muted detail-empty">
                  {selectedRound === 'all'
                    ? t('detail.noKillsAll')
                    : tf('detail.noKillsRound', { r: selectedRound })}
                </div>
              )}
            </div>
          </div>
        </Panel>

        {/* 右栏：局内通信与语音（随选定回合变动联动展示） */}
        <Panel
          className="detail-comm-panel"
          hd={
            <div className="flex between" style={{ alignItems: 'center', width: '100%', gap: 8 }}>
              <div className="seg" role="tablist" aria-label={t('detail.commsAria')}>
                <button
                  type="button"
                  id="detail-tab-voice"
                  role="tab"
                  aria-selected={bottomTab === 'voice'}
                  aria-controls="detail-comm-panel"
                  className={`seg-item ${bottomTab === 'voice' ? 'on' : ''}`}
                  onClick={() => setBottomTab('voice')}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
                >
                  <IcMic size={12} />
                  <span>{t('detail.tabVoice')}</span>
                  <span className="detail-tab-count">({filteredVoice.length})</span>
                </button>
                <button
                  type="button"
                  id="detail-tab-chat"
                  role="tab"
                  aria-selected={bottomTab === 'chat'}
                  aria-controls="detail-comm-panel"
                  className={`seg-item ${bottomTab === 'chat' ? 'on' : ''}`}
                  onClick={() => setBottomTab('chat')}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
                >
                  <IcChat size={12} />
                  <span>{t('detail.tabChat')}</span>
                  <span className="detail-tab-count">({filteredChat.length})</span>
                </button>
              </div>
              <Btn
                size="sm"
                variant="ghost"
                onClick={onGoTranscript}
                title={t('detail.goTranscriptTip')}
              >
                <span>{t('detail.goTranscriptBtn')}</span>
                <span>→</span>
              </Btn>
            </div>
          }
        >
          <div
            className="panel-bd"
            id="detail-comm-panel"
            role="tabpanel"
            aria-labelledby={bottomTab === 'voice' ? 'detail-tab-voice' : 'detail-tab-chat'}
            style={{ padding: '10px 14px' }}
          >
            {/* 进度条（仅在切分/转写运行中展示） */}
            {progress && (
              <div style={{ marginBottom: 12, padding: '10px 14px', background: 'var(--bg-2)', border: '1px solid var(--line-1)', borderRadius: 8 }}>
                <div className="flex" style={{ alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
                  <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--text-1)' }}>
                    {progress.message ||
                      (progress.stage === 'voice-extract'
                        ? t('detail.stageExtract')
                        : progress.stage === 'voice-split'
                          ? t('detail.stageSplit')
                          : t('detail.stageRecognize'))}
                  </span>
                  <span className="mono muted" style={{ fontSize: 11.5 }}>
                    {progress.total > 0 ? `${progress.done}/${progress.total}` : '…'}
                  </span>
                </div>
                <div style={{ height: 4, background: 'var(--bg-3)', position: 'relative', overflow: 'hidden', borderRadius: 2 }}>
                  <div
                    style={{
                      position: 'absolute',
                      inset: 0,
                      width: `${progress.total ? Math.min(100, Math.max(0, (progress.done / progress.total) * 100)) : 0}%`,
                      background: 'linear-gradient(90deg, var(--accent), var(--ct))',
                      transition: 'width .2s var(--ease-out)'
                    }}
                  />
                </div>
              </div>
            )}

            {bottomTab === 'voice' ? (
              voice.length === 0 ? (
                <div
                  style={{
                    padding: '36px 16px',
                    textAlign: 'center',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: 12
                  }}
                >
                  {meta.hasVoice ? (
                    <>
                      <div style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--text-0)' }}>
                        {tf('detail.voiceDetectedBanner', { sec: Math.round(voiceSecs) })}
                      </div>
                      <div className="flex" style={{ gap: 10, marginTop: 4, flexWrap: 'wrap', justifyContent: 'center' }}>
                        <Btn
                          variant="secondary"
                          size="sm"
                          disabled={splitting || transcribing}
                          onClick={runSplit}
                          title={t('detail.quickSplitTip')}
                          style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 14px' }}
                        >
                          <IcMic size={13} />
                          <span>{splitting ? t('detail.quickSplitting') : t('detail.quickSplit')}</span>
                        </Btn>
                        <Btn
                          variant="accent"
                          size="sm"
                          disabled={splitting || transcribing}
                          onClick={runTranscribe}
                          title={t('detail.smartTranscribeTip')}
                          style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 14px' }}
                        >
                          <IcTranscript size={13} />
                          <span>{transcribing ? t('detail.smartTranscribing') : t('detail.smartTranscribe')}</span>
                        </Btn>
                      </div>
                    </>
                  ) : (
                    <div className="muted" style={{ fontSize: 12, lineHeight: 1.6 }}>
                      {t('detail.noVoiceRecorded')}
                    </div>
                  )}
                </div>
              ) : filteredVoice.length === 0 ? (
                <div className="muted detail-empty">
                  {selectedRound === 'all'
                    ? t('detail.noVoiceAll')
                    : tf('detail.noVoiceRound', { r: selectedRound })}
                </div>
              ) : (
                <div style={{ maxHeight: 440, overflowY: 'auto' }}>
                  {filteredVoice.map((v, i) => {
                    const vMuted = isPlayerMuted({ steamId: v.steamId, name: v.playerName })
                    return (
                      <div
                        key={`${v.tick}-${i}`}
                        className={`tline ${vMuted ? 'muted-line' : ''}`}
                        role="button"
                        tabIndex={0}
                        aria-label={tf('detail.jumpVoiceAria', {
                          time: fmtTick(v.tick, meta.tickRate ?? 64),
                          name: v.playerName
                        })}
                        onClick={() => jump(v.tick)}
                        onKeyDown={(e) => {
                          if (e.target !== e.currentTarget) return
                          activateOnKey(e, () => jump(v.tick))
                        }}
                      >
                        <span className="tm">{fmtTick(v.tick, meta.tickRate ?? 64)}</span>
                        <span className="who">
                          <Avatar
                            name={v.playerName}
                            team={v.team}
                            size={18}
                            avatar={(meta.players ?? []).find((x) => x.name === v.playerName)?.avatar}
                            muted={vMuted}
                          />
                          <span className={`nm ${v.team === 'T' ? 't' : v.team === 'CT' ? 'ct' : ''}`}>
                            {v.playerName}
                            {vMuted && (
                              <span style={{ fontSize: 11.5, color: '#ff453a', marginLeft: 4 }}>
                                ({t('ui.mutedSuffix')})
                              </span>
                            )}
                          </span>
                          {selectedRound === 'all' && v.roundNum !== undefined && (
                            <Tag tone="ghost" style={{ fontSize: 11.5, padding: '1px 5px' }}>R{v.roundNum}</Tag>
                          )}
                        </span>
                        <span className={`txt ${vMuted ? 'muted' : ''}`} style={vMuted ? { opacity: 0.6 } : undefined}>
                          {v.text || ''}
                        </span>
                        <span className="row-actions">
                          <VoicePlayButton
                            demoId={id}
                            seg={{ steamId: v.steamId, playerName: v.playerName, startSec: v.timeSec, endSec: v.endSec }}
                            size={13}
                          />
                          <button
                            type="button"
                            className="icon-btn"
                            title={t('bookmarks.addTip')}
                            aria-label={t('bookmarks.addTip')}
                            onClick={(e) => {
                              e.stopPropagation()
                              void addBookmark({
                                tick: v.tick,
                                timeSec: v.timeSec,
                                roundNum: v.roundNum,
                                tag: 'voice',
                                label: v.text ? `${v.playerName}: ${v.text}` : `${v.playerName} (${t('detail.tabVoice')})`,
                                playerName: v.playerName
                              })
                            }}
                          >
                            <IcBookmark size={13} />
                          </button>
                          <button
                            type="button"
                            className="icon-btn jump"
                            title={t('transcript.jump')}
                            aria-label={t('transcript.jump')}
                            onClick={(e) => {
                              e.stopPropagation()
                              jump(v.tick)
                            }}
                          >
                            <IcJump size={13} />
                          </button>
                        </span>
                      </div>
                    )
                  })}
                </div>
              )
            ) : (
              /* Chat tab */
              filteredChat.length === 0 ? (
                <div className="muted detail-empty">
                  {selectedRound === 'all'
                    ? t('detail.noChatAll')
                    : tf('detail.noChatRound', { r: selectedRound })}
                </div>
              ) : (
                <div style={{ maxHeight: 440, overflowY: 'auto' }}>
                  {filteredChat.map((c, i) => (
                    <div
                      key={i}
                      className="tline"
                      role="button"
                      tabIndex={0}
                      aria-label={tf('detail.jumpChatAria', {
                        time: fmtTick(c.tick, meta.tickRate ?? 64),
                        name: c.playerName
                      })}
                      onClick={() => jump(c.tick)}
                      onKeyDown={(e) => {
                        if (e.target !== e.currentTarget) return
                        activateOnKey(e, () => jump(c.tick))
                      }}
                    >
                      <span className="tm">{fmtTick(c.tick, meta.tickRate ?? 64)}</span>
                      <span className="who">
                        <Avatar
                          name={c.playerName}
                          team={playerTeam(c, meta.players)}
                          size={18}
                          avatar={(meta.players ?? []).find((p) => p.name === c.playerName)?.avatar}
                        />
                        <span className="nm">{c.playerName}</span>
                        {selectedRound === 'all' && c.roundNum !== undefined && (
                          <Tag tone="ghost" style={{ fontSize: 11.5, padding: '1px 5px' }}>R{c.roundNum}</Tag>
                        )}
                        <Tag tone={c.channel === 'T' ? 't' : c.channel === 'CT' ? 'ct' : 'ghost'}>
                          {c.channel}
                        </Tag>
                      </span>
                      <span className="txt">{c.text}</span>
                      <button
                        type="button"
                        className="icon-btn jump"
                        title={t('transcript.jump')}
                        aria-label={t('transcript.jump')}
                        onClick={(e) => {
                          e.stopPropagation()
                          jump(c.tick)
                        }}
                      >
                        <IcJump size={13} />
                      </button>
                    </div>
                  ))}
                </div>
              )
            )}
          </div>
        </Panel>
      </div>

      {/* 选手详情弹窗 */}
      {player && (
        <PlayerModal
          player={player}
          kills={allKills}
          tickRate={meta.tickRate ?? 64}
          rounds={rounds}
          isMuted={isPlayerMuted(player)}
          onToggleMute={() => togglePlayerMute(player)}
          onJump={jump}
          onClose={() => setPlayer(null)}
        />
      )}
    </div>
  )
}

/** 击杀标记图标：爆头（CS2经典红骷髅）+ 闪光助攻（闪电）+ 穿烟（烟雾）+ 穿墙（穿透矢量）+ 盲狙（十字准星划线）+ 致盲反杀（高辨识眼睛划线） */
function KillIcons({ kill }: { kill: KillEvent }) {
  const t = useTKey()
  return (
    <span className="kill-icons">
      {kill.headshot && (
        <span title={t('detail.iconHs')} className="kill-icon hs">
          <svg viewBox="0 0 512 512" fill="currentColor">
            <path d="M256 32C150 32 64 118 64 224c0 62 29.6 117.2 75.8 152.2V448c0 17.7 14.3 32 32 32h168.4c17.7 0 32-14.3 32-32v-71.8C418.4 341.2 448 286 448 224 448 118 362 32 256 32zm-64 160c22.1 0 40 17.9 40 40s-17.9 40-40 40-40-17.9-40-40 17.9-40 40-40zm128 0c22.1 0 40 17.9 40 40s-17.9 40-40 40-40-17.9-40-40 17.9-40 40-40zm-96 144h64v32h-64v-32zm-32 48h128v32H192v-32z" />
          </svg>
        </span>
      )}
      {kill.flashAssist && (
        <span title={t('detail.iconFlash')} className="kill-icon flash">
          <svg viewBox="0 0 24 24" fill="currentColor">
            <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
          </svg>
        </span>
      )}
      {kill.throughSmoke && (
        <span title={t('detail.iconSmoke')} className="kill-icon smoke">
          <svg viewBox="0 0 24 24" fill="currentColor">
            <path d="M19.35 10.04C18.67 6.59 15.64 4 12 4 9.11 4 6.6 5.64 5.35 8.04 2.34 8.36 0 10.91 0 14c0 3.31 2.69 6 6 6h13c2.76 0 5-2.24 5-5 0-2.64-2.05-4.78-4.65-4.96z" />
          </svg>
        </span>
      )}
      {kill.penetrated && (
        <span title={t('detail.iconWallbang')} className="kill-icon wallbang">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <rect x="10" y="3" width="4" height="18" rx="1" fill="currentColor" fillOpacity="0.3" />
            <line x1="2" y1="12" x2="22" y2="12" strokeWidth="2.2" />
            <polyline points="17 7 22 12 17 17" strokeWidth="2.2" />
          </svg>
        </span>
      )}
      {kill.noScope && (
        <span title={t('detail.iconNoScope')} className="kill-icon noscope">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="7.5" />
            <line x1="12" y1="1" x2="12" y2="5.5" />
            <line x1="12" y1="18.5" x2="12" y2="23" />
            <line x1="1" y1="12" x2="5.5" y2="12" />
            <line x1="18.5" y1="12" x2="23" y2="12" />
            <line x1="4" y1="4" x2="20" y2="20" strokeWidth="2.2" />
          </svg>
        </span>
      )}
      {kill.attackerBlind && (
        <span title={t('detail.iconBlindKill')} className="kill-icon blindkill">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7z" fill="currentColor" fillOpacity="0.15" />
            <circle cx="12" cy="12" r="3" fill="currentColor" />
            <line x1="3" y1="3" x2="21" y2="21" strokeWidth="2.4" />
          </svg>
        </span>
      )}
    </span>
  )
}

/** 5 种官方 CS:GO / CS2 胜负方式精细矢量 SVG 图标 */
function SkullIcon() {
  return (
    <svg viewBox="0 0 16 16" width="13" height="13" fill="currentColor">
      <path d="M8 1a6 6 0 0 0-6 6c0 1.8.8 3.4 2.1 4.5V13c0 .6.4 1 1 1h5.8c.6 0 1-.4 1-1v-1.5C13.2 10.4 14 8.8 14 7a6 6 0 0 0-6-6zm-2.5 6a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3zm5 0a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3zM6 11.5v1.5h1v-1.5H6zm2 0v1.5h1v-1.5H8zm2 0v1.5h1v-1.5h-1z" />
    </svg>
  )
}

function BombExplodedIcon() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor">
      <path d="M8 1l1.5 3 3.5-.8-1.5 3.3 3 2-3 2 1.5 3.3-3.5-.8L8 15l-1.5-3-3.5.8 1.5-3.3-3-2 3-2-1.5-3.3 3.5.8L8 1z" />
    </svg>
  )
}

function DefuseKitIcon() {
  return (
    <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M6 2L7.5 5.5M10 2L8.5 5.5" />
      <circle cx="8" cy="6" r="1.2" fill="currentColor" />
      <path d="M7 7C5 9 4 11 4 14M9 7C11 9 12 11 12 14" />
    </svg>
  )
}

function TimeoutIcon() {
  return (
    <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="8" cy="9" r="5.5" />
      <path d="M8 2v2M6 2h4M8 6.5V9l1.8 1.8M12.5 4.5l1 1" />
    </svg>
  )
}

function TrophyIcon() {
  return (
    <svg viewBox="0 0 16 16" width="13" height="13" fill="currentColor">
      <path d="M3 2h10v3c0 2.5-1.8 4.6-4.2 4.9.4.6.9 1.4 1.2 2.1H11a1 1 0 0 1 1 1v1H4v-1a1 1 0 0 1 1-1h1c.3-.7.8-1.5 1.2-2.1C4.8 9.6 3 7.5 3 5V2zm-1 1h1v2c0 1.5 1 2.8 2.3 3.3C4.5 7.6 4 6.6 4 5.5V3zm12 0h-1v2.5c0 1.1-.5 2.1-1.3 2.8 1.3-.5 2.3-1.8 2.3-3.3V3z" />
    </svg>
  )
}

function RoundVictoryIcon({ type, isTrophy }: { type: RoundEndType; isTrophy?: boolean }) {
  if (isTrophy) return <TrophyIcon />
  switch (type) {
    case 'bomb_exploded':
      return <BombExplodedIcon />
    case 'bomb_defused':
      return <DefuseKitIcon />
    case 'elimination':
      return <SkullIcon />
    case 'timeout':
      return <TimeoutIcon />
    default:
      return null
  }
}

/** 击杀流对局快速筛选条（支持左右导航步进按钮、普通/水平滚轮滑动与居中高亮） */
function RoundFilterBar({
  rounds,
  selectedRound,
  onSelectRound,
  allLabel
}: {
  rounds: RoundInfo[]
  selectedRound: number | 'all'
  onSelectRound: (r: number | 'all') => void
  allLabel: string
}) {
  const t = useTKey()
  const scrollRef = useRef<HTMLDivElement>(null)
  const [canScrollLeft, setCanScrollLeft] = useState(false)
  const [canScrollRight, setCanScrollRight] = useState(false)

  const checkScroll = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    setCanScrollLeft(el.scrollLeft > 2)
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 2)
  }, [])

  useEffect(() => {
    checkScroll()
    const el = scrollRef.current
    if (!el) return
    const ro = new ResizeObserver(checkScroll)
    ro.observe(el)
    return () => ro.disconnect()
  }, [checkScroll, rounds])

  // 鼠标滚轮在筛选栏上方平滑横向滚动（支持普通鼠标 deltaY 与左右滚轮 deltaX）
  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (scrollRef.current) {
      if (e.deltaY !== 0) {
        scrollRef.current.scrollLeft += e.deltaY
      } else if (e.deltaX !== 0) {
        scrollRef.current.scrollLeft += e.deltaX
      }
      checkScroll()
    }
  }

  const scrollStep = (dir: 'left' | 'right') => {
    if (!scrollRef.current) return
    const step = dir === 'left' ? -150 : 150
    scrollRef.current.scrollBy({ left: step, behavior: 'smooth' })
    setTimeout(checkScroll, 200)
  }

  // 选中特定回合时自动平滑滚动至视口中央
  useEffect(() => {
    if (selectedRound !== 'all' && scrollRef.current) {
      const activeBtn = scrollRef.current.querySelector('.rf-item.on') as HTMLElement
      if (activeBtn) {
        activeBtn.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' })
      }
    }
    checkScroll()
  }, [selectedRound, checkScroll])

  return (
    <div className="round-filter-wrap">
      <button
        type="button"
        className="rf-nav-btn prev"
        disabled={!canScrollLeft}
        onClick={() => scrollStep('left')}
        title={t('timeline.scrollLeft')}
      >
        <IcChevronLeft size={12} />
      </button>

      <div
        className="round-filter-scroll"
        ref={scrollRef}
        onScroll={checkScroll}
        onWheel={handleWheel}
      >
        <button
          type="button"
          className={`rf-item all-btn ${selectedRound === 'all' ? 'on' : ''}`}
          onClick={() => onSelectRound('all')}
        >
          {allLabel}
        </button>
        {rounds.map((r) => {
          const isWinnerT = r.winner === 'T'
          const isWinnerCT = r.winner === 'CT'
          return (
            <button
              key={r.roundNum}
              type="button"
              className={`rf-item ${selectedRound === r.roundNum ? 'on' : ''}`}
              onClick={() => onSelectRound(r.roundNum)}
              title={`R${r.roundNum} · ${isWinnerT ? t('timeline.winT') : isWinnerCT ? t('timeline.winCT') : ''}`}
            >
              <span className="rf-num">{r.roundNum}</span>
              {(isWinnerT || isWinnerCT) && (
                <span className={`rf-dot ${isWinnerT ? 't' : 'ct'}`} />
              )}
            </button>
          )
        })}
      </div>

      <button
        type="button"
        className="rf-nav-btn next"
        disabled={!canScrollRight}
        onClick={() => scrollStep('right')}
        title={t('timeline.scrollRight')}
      >
        <IcChevronRight size={12} />
      </button>
    </div>
  )
}

function SurvivorBars({
  count,
  teamColor,
  direction
}: {
  count: number
  teamColor: 't' | 'ct'
  direction: 'up' | 'down'
}) {
  const slots = direction === 'up' ? [5, 4, 3, 2, 1] : [1, 2, 3, 4, 5]
  return (
    <div className="survivor-bars">
      {slots.map((slot) => {
        const isAlive = slot <= count
        return <div key={slot} className={`s-bar ${isAlive ? `alive ${teamColor}` : ''}`} />
      })}
    </div>
  )
}

/**
 * CS:GO / CS2 官方比赛回合走势图（Match Round Timeline Bar）
 * - 双轨对决：上半区（Team 1：上半场T / 下半场CT） vs 下半区（Team 2：上半场CT / 下半场T）
 * - 5格幸存者指示槽（Survivor Bars）
 * - 5种官方矢量图标（全歼💀、引爆💥、拆弹✂、超时⏱、胜赛点🏆）
 * - 中轴刻度线与半场换边分隔线
 */
function MatchTimelineBar({
  rounds,
  selectedRound,
  onSelectRound
}: {
  rounds: RoundInfo[]
  selectedRound?: number
  onSelectRound: (roundNum: number) => void
}) {
  const { t, tf } = useT()
  if (!rounds || rounds.length === 0) return null

  // ★CS2 固定 MR12：R1-12 上半场，R13-24 下半场，R25+ 为加时。
  //   不再用 rounds.length > 26 猜 MR15（加时会被误判成 15 回合半场）。
  const halfRound = 12
  const regulationRounds = halfRound * 2
  const half1 = rounds.filter((r) => r.roundNum <= halfRound)
  const half2 = rounds.filter((r) => r.roundNum > halfRound && r.roundNum <= regulationRounds)
  const overtime = rounds.filter((r) => r.roundNum > regulationRounds)

  const renderCol = (r: RoundInfo) => {
    const isHalf2 = r.roundNum > halfRound
    const topTeam = isHalf2 ? 'CT' : 'T'
    const bottomTeam = isHalf2 ? 'T' : 'CT'

    const isTopWinner = r.winner === topTeam
    const isBottomWinner = r.winner === bottomTeam

    const topColor = topTeam === 'T' ? 't' : 'ct'
    const bottomColor = bottomTeam === 'T' ? 't' : 'ct'

    // 计算获胜方存活人数
    const winningDeaths = (r.kills ?? []).filter((k) => k.victimTeam === r.winner).length
    const survivors = Math.max(0, Math.min(5, 5 - winningDeaths))
    // 冠军点奖杯只在第二半场/加时的最后一回合显示。
    const isLastRound = r.roundNum === rounds.length && r.roundNum > halfRound

    const endTypeName = (() => {
      switch (r.endType) {
        case 'bomb_exploded': return t('timeline.endExploded')
        case 'bomb_defused': return t('timeline.endDefused')
        case 'elimination': return t('timeline.endElim')
        case 'timeout': return t('timeline.endTimeout')
        default: return t('timeline.endGeneric')
      }
    })()
    const winTeamName =
      r.winner === 'T' ? t('timeline.teamTFull') : r.winner === 'CT' ? t('timeline.teamCTFull') : t('timeline.teamUnknown')
    const tooltip = tf('timeline.roundTooltip', {
      r: r.roundNum,
      team: winTeamName,
      end: endTypeName,
      alive: survivors,
      kills: r.kills?.length ?? 0
    })

    const showAxisNum = r.roundNum === 1 || r.roundNum % 5 === 0

    return (
      <div
        key={r.roundNum}
        className={`round-col ${selectedRound === r.roundNum ? 'active' : ''}`}
        role="button"
        tabIndex={0}
        aria-label={tooltip}
        aria-pressed={selectedRound === r.roundNum}
        onClick={() => onSelectRound(r.roundNum)}
        onKeyDown={(e) => activateOnKey(e, () => onSelectRound(r.roundNum))}
        title={tooltip}
      >
        <div className="track-row top">
          {isTopWinner && (
            <>
              <SurvivorBars count={survivors} teamColor={topColor} direction="up" />
              <div className={`win-icon ${topColor}`}>
                <RoundVictoryIcon type={r.endType} isTrophy={isLastRound && isTopWinner} />
              </div>
            </>
          )}
        </div>

        <div className="axis-center">
          <div className="axis-line" />
          {showAxisNum ? (
            <span className="axis-label">{r.roundNum}</span>
          ) : (
            <span className="axis-dot" />
          )}
        </div>

        <div className="track-row bottom">
          {isBottomWinner && (
            <>
              <div className={`win-icon ${bottomColor}`}>
                <RoundVictoryIcon type={r.endType} isTrophy={isLastRound && isBottomWinner} />
              </div>
              <SurvivorBars count={survivors} teamColor={bottomColor} direction="down" />
            </>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="timeline-wrap">
      <div className="match-timeline">
        <div className="timeline-half">
          {half1.map(renderCol)}
        </div>

        {half2.length > 0 && (
          <div className="halftime-divider" title={t('timeline.halftime')}>
            <div className="halftime-line" />
            <div className="halftime-tag">HT</div>
          </div>
        )}

        {half2.length > 0 && (
          <div className="timeline-half">
            {half2.map(renderCol)}
          </div>
        )}

        {overtime.length > 0 && (
          <div className="halftime-divider" title={t('timeline.overtime')}>
            <div className="halftime-line" />
            <div className="halftime-tag">OT</div>
          </div>
        )}

        {overtime.length > 0 && (
          <div className="timeline-half">
            {overtime.map(renderCol)}
          </div>
        )}
      </div>
    </div>
  )
}

/**
 * 计算击杀跳转的目标 tick：提前 4 秒缓冲（64-tick 下约为 256 ticks），方便完整观看击杀前架枪、搜点及交火对枪全过程
 */
export function getKillJumpTick(killTick: number, tickRate = 64, roundStartTick?: number): number {
  const leadSeconds = 4
  const offset = Math.round((tickRate || 64) * leadSeconds)
  const target = killTick - offset
  if (typeof roundStartTick === 'number' && roundStartTick > 0) {
    return Math.max(roundStartTick, target)
  }
  return Math.max(1, target)
}

/** 武器名展示规范化（兼容旧缓存中带皮肤后缀的 hkp2000_txz04 等未解析原始字段） */
export function displayWeapon(raw?: string): string {
  if (!raw) return '—'
  const s = raw.toLowerCase().trim()
  if (s.startsWith('weapon_')) {
    return displayWeapon(s.slice(7))
  }
  if (s.includes('hkp2000') || s.includes('p2000')) return 'P2000'
  if (s.includes('usp_silencer')) return 'USP-S'
  if (s.includes('m4a1_silencer')) return 'M4A1-S'
  if (s.includes('ak47')) return 'AK-47'
  if (s.includes('deagle')) return 'Desert Eagle'
  if (s.includes('ssg08')) return 'SSG 08'
  if (s.includes('taser') || s.includes('zeus')) return 'Zeus x27'
  if (s.includes('cz75')) return 'CZ75-A'
  if (s.includes('knife') || s.includes('bayonet')) return 'Knife'
  // 剥除 5E 等对战平台前后缀
  const cleaned = raw
    .replace(/^weapon_/i, '')
    .replace(/^5e_\w+_/i, '')
    .replace(/_(txz?\d*|fm\d*|vip|gold|blood|dawn|volt|emerald|chroma|prem|elite|s\d+)$/i, '')
  return cleaned || raw
}

/** 自杀判定：两个 UID 都必须存在且相等；缺 UID 时绝不能把 undefined === undefined 当自杀。 */
function isSuicideKill(kill: KillEvent): boolean {
  return (
    kill.attackerUid !== undefined &&
    kill.victimUid !== undefined &&
    kill.attackerUid === kill.victimUid
  )
}

/** 世界/环境击杀：attackerUid === 65535 时显示“环境”，而不是“自杀”。 */
function isEnvironmentKill(kill: KillEvent): boolean {
  return kill.attackerUid === 65535
}

/** 击杀原因标签：环境 > 自杀 > 武器名（65535 边界优先按环境处理）。 */
function killCauseLabel(kill: KillEvent, envLabel: string, suicideLabel: string): string {
  if (isEnvironmentKill(kill)) return envLabel
  if (isSuicideKill(kill)) return suicideLabel
  return displayWeapon(kill.weapon)
}

function KillRow({
  kill,
  tickRate,
  roundStartTick,
  onJump,
  onBookmark
}: {
  kill: KillEvent
  tickRate: number
  roundStartTick?: number
  onJump: (tick: number) => void
  onBookmark?: () => void
}) {
  const { t, tf } = useT()
  // ★环境击杀（65535）与自杀分开：环境优先；自杀要求两个 UID 都存在且相等。
  const isEnvironment = isEnvironmentKill(kill)
  const isSuicide = !isEnvironment && isSuicideKill(kill)
  const attackerLabel = isSuicide || isEnvironment ? '' : (kill.attackerName ?? '—')
  const victimLabel = isSuicide ? (kill.attackerName ?? kill.victimName ?? '—') : (kill.victimName ?? '—')

  const handleJump = () => {
    const target = getKillJumpTick(kill.tick, tickRate, roundStartTick)
    onJump(target)
  }

  return (
    <div
      className="kill-row"
      role="button"
      tabIndex={0}
      aria-label={tf('detail.jumpKillAria', { time: fmtTick(kill.tick, tickRate) })}
      onClick={handleJump}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return
        activateOnKey(e, handleJump)
      }}
      title={t('transcript.jumpKill')}
    >
      <span className="tk">{fmtTick(kill.tick, tickRate)}</span>
      <span
        className={`nm atk ${kill.attackerTeam === 'T' ? 't' : kill.attackerTeam === 'CT' ? 'ct' : ''}`}
        title={attackerLabel}
      >
        {attackerLabel}
      </span>
      <span className="wp">
        <span className="wp-name">{killCauseLabel(kill, t('detail.killEnv'), t('detail.killSuicide'))}</span>
        <KillIcons kill={kill} />
      </span>
      <span
        className={`nm vic ${kill.victimTeam === 'T' ? 't' : kill.victimTeam === 'CT' ? 'ct' : ''}`}
        title={victimLabel}
      >
        {victimLabel}
      </span>
      <span className="rn">R{kill.roundNum}</span>
      <span className="row-actions">
        {onBookmark && (
          <button
            type="button"
            className="icon-btn"
            title={t('bookmarks.addTip')}
            aria-label={t('bookmarks.addTip')}
            onClick={(e) => {
              e.stopPropagation()
              onBookmark()
            }}
          >
            <IcBookmark size={13} />
          </button>
        )}
        <button
          type="button"
          className="icon-btn jump"
          title={t('transcript.jumpKill')}
          aria-label={t('transcript.jumpKill')}
          onClick={(e) => {
            e.stopPropagation()
            handleJump()
          }}
        >
          <IcJump size={13} />
        </button>
      </span>
    </div>
  )
}

/** 选手详情弹窗：个人数据 + 武器击杀统计 + 击杀列表（可跳转） */
function PlayerModal({
  player,
  kills,
  tickRate,
  rounds,
  isMuted,
  onToggleMute,
  onJump,
  onClose
}: {
  player: PlayerInfo
  kills: KillEvent[]
  tickRate: number
  rounds?: RoundInfo[]
  isMuted?: boolean
  onToggleMute?: () => void
  onJump: (tick: number) => void
  onClose: () => void
}) {
  const { t, tf } = useT()
  const [activeTick, setActiveTick] = useState<number | null>(null)

  // 弹窗内按 Esc 关闭，键盘用户无需先移出内容区
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  const myKills = useMemo(
    () =>
      kills.filter((k) =>
        k.attackerSteamId ? k.attackerSteamId === player.steamId : k.attackerName === player.name
      ),
    [kills, player]
  )
  const byWeapon = useMemo(() => {
    const map = new Map<string, number>()
    for (const k of myKills) {
      const w = displayWeapon(k.weapon)
      map.set(w, (map.get(w) ?? 0) + 1)
    }
    return [...map.entries()].sort((a, b) => b[1] - a[1])
  }, [myKills])

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        className="modal player-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="player-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="pm-head">
          <Avatar name={player.name} team={player.team} size={46} avatar={player.avatar} muted={isMuted} />
          <div style={{ minWidth: 0 }}>
            <div className="pm-name" id="player-modal-title" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span>{player.name}</span>
              {isMuted && (
                <span
                  style={{
                    fontSize: 11.5,
                    color: '#ff453a',
                    background: 'rgba(255, 69, 58, 0.12)',
                    padding: '1px 6px',
                    borderRadius: 4,
                    fontWeight: 500
                  }}
                >
                  {t('ui.mutedSuffix')}
                </span>
              )}
            </div>
            <div className="pm-sub" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span>
                {player.team === 'T'
                  ? t('detail.teamTShort')
                  : player.team === 'CT'
                    ? t('detail.teamCTShort')
                    : t('detail.teamUnknownShort')}
              </span>
              {hasUsableVoiceSlot(player) ? (
                <span style={{ color: 'var(--text-2)', fontSize: 11.5, fontFamily: 'monospace' }}>
                  CS2 Slot: {player.slot}
                </span>
              ) : (
                <span style={{ color: '#ff9f0a', fontSize: 11.5 }}>{t('detail.slotUnknownTip')}</span>
              )}
            </div>
          </div>
          <div className="grow" />
          {onToggleMute && (
            <Btn
              variant={isMuted ? 'danger' : 'secondary'}
              size="sm"
              onClick={onToggleMute}
              disabled={!hasUsableVoiceSlot(player) && !isMuted}
              title={
                !hasUsableVoiceSlot(player)
                  ? t('detail.slotUnknownTip')
                  : isMuted
                    ? tf('detail.clickUnmutePlayer', {
                        name: player.name,
                        slot: typeof player.slot === 'number' ? ` (Slot ${player.slot})` : ''
                      })
                    : tf('detail.clickMutePlayer', {
                        name: player.name,
                        slot: typeof player.slot === 'number' ? ` (Slot ${player.slot})` : ''
                      })
              }
              style={{ display: 'inline-flex', alignItems: 'center', gap: 5, marginRight: 6 }}
            >
              {isMuted ? <IcMicOff size={13} /> : <IcMic size={13} />}
              <span>
                {!hasUsableVoiceSlot(player)
                  ? t('detail.slotUnknownShort')
                  : isMuted
                    ? t('detail.micMutedShort')
                    : t('detail.mutePlayerBtn')}
              </span>
            </Btn>
          )}
          <Btn variant="ghost" size="sm" onClick={onClose} aria-label={t('detail.closePlayerModal')}>
            ✕
          </Btn>
        </div>

        <div className="pm-stats" style={{ gridTemplateColumns: 'repeat(4, 1fr)' }}>
          <div className="pm-stat">
            <span>{t('detail.hud.rating')}</span>
            <b style={{ color: player.rating && player.rating >= 1.2 ? '#34c759' : 'inherit' }}>
              {player.rating !== undefined ? player.rating.toFixed(2) : '—'}
            </b>
          </div>
          <div className="pm-stat">
            <span>{t('detail.hud.adr')}</span>
            <b>{player.adr !== undefined ? player.adr : '—'}</b>
          </div>
          <div className="pm-stat">
            <span>{t('detail.hud.kast')}</span>
            <b>{player.kast !== undefined ? `${player.kast}%` : '—'}</b>
          </div>
          <div className="pm-stat">
            <span>{t('detail.hud.fkfd')}</span>
            <b>{player.firstKills !== undefined ? `${player.firstKills}/${player.firstDeaths ?? 0}` : '—'}</b>
          </div>
          <div className="pm-stat">
            <span>{t('detail.hud.kills')}</span>
            <b>{player.kills}</b>
          </div>
          <div className="pm-stat">
            <span>{t('detail.hud.deaths')}</span>
            <b>{player.deaths}</b>
          </div>
          <div className="pm-stat">
            <span>{t('detail.hud.hs')}</span>
            <b>{player.hsp}%</b>
          </div>
          <div className="pm-stat">
            <span>{t('detail.hud.mvp')}</span>
            <b>{player.mvp}</b>
          </div>
          <div className="pm-stat">
            <span>{t('detail.hud.ud')}</span>
            <b>
              {player.utilityDamage ?? 0}
              {player.utilityDamagePerRound !== undefined && (
                <span className="muted" style={{ fontSize: 11.5, fontWeight: 'normal', marginLeft: 4 }}>
                  {tf('detail.utilPerRound', { avg: player.utilityDamagePerRound })}
                </span>
              )}
            </b>
          </div>
          <div className="pm-stat">
            <span>{t('detail.hud.fa')}</span>
            <b>{player.flashAssists ?? 0}</b>
          </div>
          <div className="pm-stat">
            <span>{t('detail.hud.blindEnemy')}</span>
            <b>
              {player.enemiesBlinded ?? 0}
              <span className="muted" style={{ fontSize: 11.5, fontWeight: 'normal', marginLeft: 4 }}>
                ({player.enemyBlindDuration ?? 0}s)
              </span>
            </b>
          </div>
          <div className="pm-stat">
            <span>{t('detail.hud.blindTeam')}</span>
            <b>
              {player.teammatesBlinded ?? 0}
              <span className="muted" style={{ fontSize: 11.5, fontWeight: 'normal', marginLeft: 4 }}>
                ({player.teamBlindDuration ?? 0}s)
              </span>
            </b>
          </div>
        </div>

        <div className="pm-section">{t('detail.playerWeapons')}</div>
        <div className="pm-weapons">
          {byWeapon.map(([w, n]) => (
            <span key={w} className="pm-weapon">
              <b>{n}</b> {w}
            </span>
          ))}
          {byWeapon.length === 0 && <span className="muted">—</span>}
        </div>

        <div className="pm-section">
          {t('detail.playerKills')}（{myKills.length}）
        </div>
        <div className="pm-kills">
          {[...myKills]
            .sort((a, b) => a.tick - b.tick)
            .map((k, i) => {
              const roundObj = rounds?.find((r) => r.roundNum === k.roundNum)
              const handleJump = () => {
                const target = getKillJumpTick(k.tick, tickRate, roundObj?.startTick)
                setActiveTick(k.tick)
                onJump(target)
              }
              const isJumpActive = activeTick === k.tick
              return (
                <div
                  key={`${k.tick}-${i}`}
                  className={`pm-kill ${isJumpActive ? 'active' : ''}`}
                  role="button"
                  tabIndex={0}
                  aria-label={tf('detail.jumpKillAria', { time: fmtTick(k.tick, tickRate) })}
                  aria-pressed={isJumpActive}
                  onClick={handleJump}
                  onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) return
                    activateOnKey(e, handleJump)
                  }}
                  title={t('transcript.jumpKill')}
                >
                  <span className="tm">{fmtTick(k.tick, tickRate)}</span>
                  <span className="wp">
                    {killCauseLabel(k, t('detail.killEnv'), t('detail.killSuicide'))}
                    <KillIcons kill={k} />
                  </span>
                  <span className="vic">{k.victimName ?? '—'}</span>
                  <span className="rn">R{k.roundNum}</span>
                  <button
                    type="button"
                    className={`icon-btn jump ${isJumpActive ? 'active' : ''}`}
                    title={t('transcript.jumpKill')}
                    aria-label={t('transcript.jumpKill')}
                    onClick={(e) => {
                      e.stopPropagation()
                      handleJump()
                    }}
                  >
                    <IcJump size={13} />
                  </button>
                </div>
              )
            })}
        </div>
      </div>
    </div>
  )
}

function RoundStrip({
  round,
  tickRate,
  onJump,
  onBookmark
}: {
  round: RoundInfo
  tickRate: number
  onJump: (tick: number) => void
  onBookmark?: () => void
}) {
  const { t, tf } = useT()
  const endLabel = (() => {
    switch (round.endType) {
      case 'bomb_exploded':
        return t('detail.bombExploded')
      case 'bomb_defused':
        return t('detail.bombDefused')
      case 'elimination':
        return t('detail.elimination')
      case 'timeout':
        return t('detail.timeout')
      case 'surrender':
        return t('detail.surrender')
      default:
        return t('detail.unknownEnd')
    }
  })()
  const buyTypeLabel = (bt?: string) => {
    if (bt === 'full') return t('detail.buyType.full')
    if (bt === 'force') return t('detail.buyType.force')
    if (bt === 'semi') return t('detail.buyType.semi')
    if (bt === 'eco') return t('detail.buyType.eco')
    return ''
  }

  return (
    <Panel raised className="detail-round-strip">
      <div className="panel-bd flex detail-round-strip-body" style={{ alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
        <Tag tone={round.winner === 'T' ? 't' : 'ct'} dot>
          R{round.roundNum} · {round.winner === 'T' ? 'T' : round.winner === 'CT' ? 'CT' : '—'}
        </Tag>
        <span className="muted detail-round-end">
          {endLabel} · {round.kills.length} kills
        </span>
        <span className="mono muted detail-round-time">
          {fmtTick(round.startTick, tickRate)} → {fmtTick(round.endTick, tickRate)}
        </span>

        {/* 首杀 */}
        {round.firstKill && (
          <span className="flex gap-4 detail-round-firstkill">
            <span className="muted">{t('detail.firstKill')}:</span>
            <span className={round.firstKill.attackerTeam === 'T' ? 't' : 'ct'} style={{ fontWeight: 600 }}>
              {round.firstKill.attackerName}
            </span>
            <span className="muted">({round.firstKill.weapon})</span>
          </span>
        )}

        {/* 经济与买枪 */}
        {round.economy && (
          <span className="flex gap-8 detail-round-economy">
            <span
              className="tag t"
              title={tf('detail.econSpentTip', {
                team: 'T',
                spent: round.economy.t.spentCash,
                start: round.economy.t.startCash
              })}
            >
              T: {buyTypeLabel(round.economy.t.buyType)} (${round.economy.t.spentCash})
            </span>
            <span
              className="tag ct"
              title={tf('detail.econSpentTip', {
                team: 'CT',
                spent: round.economy.ct.spentCash,
                start: round.economy.ct.startCash
              })}
            >
              CT: {buyTypeLabel(round.economy.ct.buyType)} (${round.economy.ct.spentCash})
            </span>
          </span>
        )}
        {onBookmark && (
          <Btn size="sm" variant="ghost" onClick={onBookmark} title={t('bookmarks.addTip')}>
            <IcBookmark size={12} />
            {t('bookmarks.addCurrentRound')}
          </Btn>
        )}

        {round.bombPlantedTick && (
          <Btn size="sm" variant="ghost" onClick={() => onJump(round.bombPlantedTick!)}>
            {t('detail.bombPlanted')} {fmtTick(round.bombPlantedTick, tickRate)}
          </Btn>
        )}
        {round.bombDefusedTick && (
          <Btn size="sm" variant="ghost" onClick={() => onJump(round.bombDefusedTick!)}>
            {t('detail.bombDefused')} {fmtTick(round.bombDefusedTick, tickRate)}
          </Btn>
        )}
        {round.bombExplodedTick && (
          <Btn size="sm" variant="ghost" onClick={() => onJump(round.bombExplodedTick!)}>
            {t('detail.bombExploded')} {fmtTick(round.bombExplodedTick, tickRate)}
          </Btn>
        )}
        <Btn size="sm" variant="accent" onClick={() => onJump(round.startTick)}>
          <IcJump size={12} />
          R{round.roundNum}
        </Btn>
      </div>
    </Panel>
  )
}

function KeyMomentsStrip({
  moments,
  selectedRound,
  tickRate,
  onSelectMoment,
  onJump,
  onBookmark
}: {
  moments: readonly KeyMoment[]
  selectedRound: number | 'all'
  tickRate: number
  onSelectMoment: (m: KeyMoment) => void
  onJump: (tick: number) => void
  onBookmark: (item: {
    tick: number
    timeSec: number
    roundNum?: number
    tag: BookmarkTag
    label: string
    playerName?: string
  }) => void
}) {
  const { t, tf } = useT()

  const specialTagLabel = (tag: SpecialKillTag): string => {
    switch (tag) {
      case 'noScope':
        return t('detail.hud.noscope')
      case 'attackerBlind':
        return t('detail.hud.attackerBlind')
      case 'throughSmoke':
        return t('detail.hud.smoke')
      case 'penetrated':
        return t('detail.hud.wallbang')
    }
  }

  return (
    <Panel
      className="detail-moments-panel"
      hd={
        <div className="detail-moments-hd">
          <div className="flex" style={{ alignItems: 'center', gap: 8 }}>
            <IcSpark size={13} />
            <span>{t('detail.momentsTitle')}</span>
            <Tag tone="ghost">{moments.length}</Tag>
          </div>
          <span className="muted detail-moments-hint">{t('detail.momentsHint')}</span>
        </div>
      }
    >
      <div className="detail-moments-grid">
        {moments.map((m) => {
          const isSelected = selectedRound === m.roundNum
          const sideTone = m.team === 'T' ? 't' : m.team === 'CT' ? 'ct' : 'accent'

          let badge = ''
          let headline = ''
          let sub = ''
          let bmTag: BookmarkTag = 'highlight'

          if (m.kind === 'multikill') {
            badge = (m.killCount ?? 3) >= 5 ? 'ACE' : `${m.killCount}K`
            headline = m.playerName ?? '—'
            const parts: string[] = []
            if (m.weapon) parts.push(displayWeapon(m.weapon))
            if ((m.headshots ?? 0) > 0) parts.push(tf('detail.momentMultiKillHs', { n: m.headshots ?? 0 }))
            sub = parts.join(' · ')
            bmTag = 'highlight'
          } else if (m.kind === 'econ-upset') {
            badge = m.buyType === 'eco' ? t('detail.momentEconEco') : t('detail.momentEconForce')
            headline = m.team === 'T' ? t('detail.teamTName') : t('detail.teamCTName')
            sub = `$${(m.winnerSpent ?? 0).toLocaleString()} vs $${(m.loserSpent ?? 0).toLocaleString()}`
            bmTag = 'tactic'
          } else if (m.kind === 'special-kill') {
            badge = (m.specialTags ?? []).map(specialTagLabel).join(' + ')
            headline = m.playerName ?? '—'
            sub = m.weapon ? displayWeapon(m.weapon) : fmtTick(m.tick, tickRate)
            bmTag = 'highlight'
          } else {
            badge = t('detail.momentVoicePeakBadge')
            headline = tf('detail.momentVoicePeakDesc', { n: m.voiceCount ?? 0 })
            sub = fmtTick(m.tick, tickRate)
            bmTag = 'voice'
          }

          const bookmarkLabel = sub ? `${badge} · ${headline} (${sub})` : `${badge} · ${headline}`

          return (
            <div
              key={m.key}
              className={`detail-moment-card tone-${sideTone}${isSelected ? ' active' : ''}`}
            >
              <button
                type="button"
                className="detail-moment-main"
                aria-pressed={isSelected}
                title={tf('detail.momentSelectRoundTip', { r: m.roundNum })}
                onClick={() => onSelectMoment(m)}
              >
                <span className="detail-moment-top">
                  <span className={`detail-moment-badge tone-${sideTone}`}>{badge}</span>
                  <span className="detail-moment-round">R{m.roundNum}</span>
                </span>
                <span className="detail-moment-title" title={headline}>
                  {headline}
                </span>
                {sub && (
                  <span className="detail-moment-sub" title={sub}>
                    {sub}
                  </span>
                )}
              </button>
              <div className="detail-moment-actions">
                <button
                  type="button"
                  className="icon-btn"
                  title={t('bookmarks.addTip')}
                  aria-label={`${t('bookmarks.addTip')} · ${bookmarkLabel}`}
                  onClick={() =>
                    onBookmark({
                      tick: m.tick,
                      timeSec: m.tick / tickRate,
                      roundNum: m.roundNum,
                      tag: bmTag,
                      label: bookmarkLabel,
                      playerName: m.playerName
                    })
                  }
                >
                  <IcBookmark size={12} />
                </button>
                <button
                  type="button"
                  className="icon-btn jump"
                  title={m.kind === 'multikill' || m.kind === 'special-kill' ? t('transcript.jumpKill') : t('transcript.jump')}
                  aria-label={`${t('transcript.jump')} · R${m.roundNum} ${bookmarkLabel}`}
                  onClick={() => onJump(m.jumpTick)}
                >
                  <IcJump size={12} />
                </button>
              </div>
            </div>
          )
        })}
      </div>
    </Panel>
  )
}

function playerTeam(
  c: { playerName: string; steamId?: string },
  players?: DemoDetail['meta']['players']
): TeamSide {
  const p = players?.find((x) => x.steamId === c.steamId || x.name === c.playerName)
  return p?.team ?? 'NONE'
}
