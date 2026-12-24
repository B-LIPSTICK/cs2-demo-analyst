import { Component, Fragment, useCallback, useEffect, useLayoutEffect, useState, type ReactNode } from 'react'
import { I18nProvider, type Lang } from './i18n'
import { ToastProvider } from './components/ui'
import { TitleBar } from './components/TitleBar'
import { NavRail, type Page } from './components/NavRail'
import { UpdateDialog, type UpdateInfo } from './components/UpdateDialog'
import { OnboardingModal } from './components/OnboardingModal'
import { LiquidBackdrop } from './components/LiquidBackdrop'
import { GlassOptics } from './components/GlassOptics'
import { LibraryPage } from './pages/LibraryPage'
import { TranscriptPage } from './pages/TranscriptPage'
import { AiPage } from './pages/AiPage'
import { SettingsPage } from './pages/SettingsPage'
import { SOLID_BACKDROP, type BackdropState } from '@shared/appearance'
import type { LiveStatus, Settings } from '@shared/types'
import { zh } from './i18n/zh'
import { en } from './i18n/en'

interface Route {
  page: Page
  demoId?: string
}

/** 渲染错误兜底：任何组件抛错都显示可见信息，而不是黑屏 */
class ErrorBoundary extends Component<
  { children: ReactNode; lang: Lang },
  { error: Error | null; resetKey: number }
> {
  state: { error: Error | null; resetKey: number } = { error: null, resetKey: 0 }
  static getDerivedStateFromError(error: Error) {
    return { error }
  }
  componentDidCatch(error: Error, info: unknown) {
    console.error('[ui] render error', error, info)
  }
  /** resetKey 变化会让子树整体重挂载，而不只是清掉错误状态 */
  private retry = () => {
    this.setState((s) => ({ error: null, resetKey: s.resetKey + 1 }))
  }
  /** 用主进程返回的真实 userData 路径，避免 revealInFolder('') 打开到未知位置 */
  private openDataDir = () => {
    try {
      window.api.app
        .dataDir()
        .then((dir) => window.api.app.revealInFolder(dir))
        .catch(() => {})
    } catch {
      /* preload 未就绪时静默失败 */
    }
  }
  render() {
    const dict = this.props.lang === 'en' ? en : zh
    if (this.state.error) {
      return (
        <div className="app-crash">
          <div className="app-crash-box">
            <div className="app-crash-title">{dict['error.title']}</div>
            <div className="app-crash-msg">{String(this.state.error?.message ?? this.state.error)}</div>
            <div className="app-crash-stack">
              {String(this.state.error?.stack ?? '').split('\n').slice(0, 12).join('\n')}
            </div>
            <div className="flex" style={{ gap: 8 }}>
              <button className="btn primary" onClick={this.retry}>
                {dict['error.retry']}
              </button>
              <button className="btn ghost" onClick={this.openDataDir}>
                {dict['error.openDataDir']}
              </button>
            </div>
          </div>
        </div>
      )
    }
    return <Fragment key={this.state.resetKey}>{this.props.children}</Fragment>
  }
}

/** 开发辅助：从 location.hash 读取初始路由（#library/demoId 等） */
function initialRoute(): Route {
  const hash = window.location.hash.replace(/^#/, '')
  const [page, demoId] = hash.split('/')
  if (page === 'library' || page === 'transcript' || page === 'ai' || page === 'settings') {
    return { page, demoId: demoId || undefined }
  }
  return { page: 'library' }
}

export default function App() {
  const [route, setRoute] = useState<Route>(initialRoute)
  // 导航序号（navigate 每次 +1）：页面常驻下重复跳转同一 demo 时目标页也能感知
  const [navSeq, setNavSeq] = useState(0)
  const [settings, setSettings] = useState<Settings | null>(null)
  const [backdrop, setBackdrop] = useState<BackdropState | null>(null)
  const [live, setLive] = useState<LiveStatus>({
    state: 'idle',
    cs2Running: false,
    vconsoleConnected: false,
    gsiActive: false
  })
  const [version, setVersion] = useState('1.0.0')
  const [maximized, setMaximized] = useState(false)
  const [update, setUpdate] = useState<UpdateInfo | null>(null)
  const [onboardingOpen, setOnboardingOpen] = useState(false)
  const [onboardingAutoChecked, setOnboardingAutoChecked] = useState(false)

  // 初始数据
  useEffect(() => {
    window.api.settings.get().then(setSettings)
    window.api.app.version().then(setVersion)
    window.api.live.getStatus().then(setLive)
  }, [])

  // 最大化状态：初始查询 + 订阅主进程事件（最大化/还原时图标与标题同步）
  useEffect(() => {
    window.api.window.isMaximized().then(setMaximized).catch(() => {})
    const off = window.api.onEvent('window:maximized', (e) => setMaximized(e.maximized))
    return off
  }, [])

  // 先订阅，避免设置读取与系统材质变化并发时，较旧的读取结果覆盖更新。
  useEffect(() => {
    let mounted = true
    let receivedEvent = false
    const off = window.api.onEvent('appearance:backdrop', ({ backdrop: next }) => {
      receivedEvent = true
      setBackdrop(next)
    })
    void window.api.appearance.getBackdrop().then((next) => {
      if (mounted && !receivedEvent) setBackdrop(next)
    }).catch(() => {
      if (mounted && !receivedEvent) {
        setBackdrop({ mode: SOLID_BACKDROP, effective: SOLID_BACKDROP, systemAvailable: false, customAvailable: false })
      }
    })
    return () => {
      mounted = false
      off()
    }
  }, [])

  const theme = settings?.ui?.theme ?? 'dark'
  const effectiveBackdrop = backdrop?.effective ?? SOLID_BACKDROP
  // 只有主进程已切到窗口 Alpha，才移除 HTML 的不透明底色。
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme
    document.documentElement.dataset.backdrop = effectiveBackdrop
  }, [theme, effectiveBackdrop])

  // 新用户首次打开且尚未接入录像目录时自动弹出 3 步引导
  useEffect(() => {
    if (!settings || onboardingAutoChecked) return
    setOnboardingAutoChecked(true)
    if (!settings.ui?.onboardingDone && (settings.libraryRoots?.length ?? 0) === 0) {
      setOnboardingOpen(true)
    }
  }, [settings, onboardingAutoChecked])

  // 事件订阅
  useEffect(() => {
    // 防御：载荷异常时保持原设置（曾经因主进程发裸对象导致 e.settings=undefined → 黑屏）
    const offSettings = window.api.onEvent('settings:changed', (e) => {
      setSettings((s) => e.settings ?? s)
    })
    const offLive = window.api.onEvent('live:status', (e) => setLive(e.status))
    // 这个事件只由「启动自动检查」发出（设置页手动检查走 IPC 返回值，就地展示结果）。
    // 主进程已过滤 checkOnStartup / snoozeUntil / skipVersion，能到这里就该弹窗。
    const offUpd = window.api.onEvent('update:result', (e) => {
      const r = e.result
      if (!r.ok || !r.hasUpdate || !r.version) return
      setUpdate({
        version: r.version,
        url: r.url ?? '',
        assetUrl: r.assetUrl,
        notes: r.notes,
        currentVersion: r.currentVersion
      })
    })
    return () => {
      offSettings()
      offLive()
      offUpd()
    }
  }, [])

  const navigate = useCallback((page: Page, demoId?: string) => {
    setRoute((prev) => {
      const nextDemoId =
        demoId !== undefined ? (demoId || undefined) : page === 'transcript' ? prev.demoId : undefined
      return { page, demoId: nextDemoId }
    })
    // 导航序号：同一 demo 重复导航时也递增，让目标页能感知「再次跳转」并重新同步选中
    setNavSeq((s) => s + 1)
  }, [])

  const onLangChange = useCallback((lang: Lang) => {
    setSettings((s) => (s ? { ...s, language: lang } : s))
    window.api.settings.set({ language: lang }).catch(() => {})
  }, [])

  const onToggleTheme = useCallback(() => {
    setSettings((s) => {
      if (!s) return s
      const theme: 'dark' | 'light' = s.ui.theme === 'dark' ? 'light' : 'dark'
      const next = { ...s, ui: { ...s.ui, theme } }
      window.api.settings.set({ ui: { theme } }).catch(() => {})
      return next
    })
  }, [])

  // 设置未就绪时显示加载壳（而不是 return null 导致黑屏）
  if (!settings) {
    return (
      <div className="app-loading">
        <span className="app-loading-dot" />
        <span>CS2 Demo Analyst</span>
      </div>
    )
  }

  return (
    <ErrorBoundary lang={settings.language}>
      <I18nProvider lang={settings.language} onLangChange={onLangChange}>
        <ToastProvider>
          <div className="app">
            <LiquidBackdrop backdrop={backdrop} cs2Running={live.cs2Running} />
            <GlassOptics />
            {update && <UpdateDialog info={update} onClose={() => setUpdate(null)} />}
            {onboardingOpen && (
              <OnboardingModal settings={settings} onDone={() => setOnboardingOpen(false)} />
            )}
            <TitleBar
              status={live}
              version={version}
              theme={theme}
              backdrop={backdrop}
              lang={settings.language}
              maximized={maximized}
              onToggleTheme={onToggleTheme}
              onToggleLang={() => onLangChange(settings.language === 'zh' ? 'en' : 'zh')}
            >
              <NavRail page={route.page} onNavigate={(p) => navigate(p)} />
            </TitleBar>
            <div className="app-body">
              <main className={`page-scroll ${route.page === 'ai' ? 'no-scroll' : ''}`}>
                {/* 页面常驻（display 显隐而非卸载）：切换页面后保留原页面状态
                    （选中的 demo、筛选、转写进度等不再丢失） */}
                <div className={`page-stage ${route.page === 'library' ? 'active' : ''}`}>
                  <LibraryPage
                    demoId={route.demoId}
                    onOpenDemo={(id) => navigate('library', id)}
                    onGoTranscript={(id) => navigate('transcript', id)}
                  />
                </div>
                <div className={`page-stage ${route.page === 'transcript' ? 'active' : ''}`}>
                  <TranscriptPage initialDemoId={route.demoId} navSeq={navSeq} onOpenDemo={(id) => navigate('transcript', id)} />
                </div>
                <div className={`page-stage page-stage-ai ${route.page === 'ai' ? 'active' : ''}`}>
                  <AiPage onGoSettings={() => navigate('settings')} />
                </div>
                <div className={`page-stage ${route.page === 'settings' ? 'active' : ''}`}>
                  <SettingsPage
                    settings={settings}
                    version={version}
                    onOpenOnboarding={() => setOnboardingOpen(true)}
                  />
                </div>
              </main>
            </div>
          </div>
        </ToastProvider>
      </I18nProvider>
    </ErrorBoundary>
  )
}
