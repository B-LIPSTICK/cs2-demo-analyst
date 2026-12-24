import logoUrl from '../assets/logo.png'
import type { ReactNode } from 'react'
import { BackdropPicker } from './BackdropPicker'
import { Led, IcGithub } from './ui'
import type { BackdropState } from '@shared/appearance'
import type { LiveStatus } from '@shared/types'
import { useTKey, type Lang } from '@/i18n'

export function TitleBar({
  children,
  status,
  version,
  theme,
  backdrop,
  lang,
  maximized,
  onToggleTheme,
  onToggleLang
}: {
  children: ReactNode
  status: LiveStatus
  version: string
  theme: 'dark' | 'light'
  backdrop: BackdropState | null
  lang: Lang
  maximized: boolean
  onToggleTheme: () => void
  onToggleLang: () => void
}) {
  const t = useTKey()
  return (
    <header className="titlebar">
      <button
        type="button" className="brand"
        onClick={() => window.api.app.openUrl('https://space.bilibili.com/3632307015518585')}
        title={`${t('nav.credit')} · ${t('nav.authorTip')}`}
        aria-label={`Demo Analyst ${version} · ${t('nav.authorTip')}`}
      >
        <img src={logoUrl} alt="" className="brand-logo" />
        <span className="wordmark">
          Demo Analyst
          <span className="ver">{t('titlebar.version')}{version}</span>
        </span>
      </button>
      {children}
      <div className="status-cluster">
        <Led state={status.cs2Running ? 'on' : 'off'} label={t('status.cs2')} />
        <button
          type="button"
          className="lang-pill-btn"
          onClick={onToggleLang}
          title={lang === 'zh' ? 'Switch to English' : '切换为中文'}
          aria-label={lang === 'zh' ? 'Switch to English' : '切换为中文'}
        >
          {lang === 'zh' ? 'EN' : '中文'}
        </button>
        <button
          className="theme-btn"
          onClick={() => window.api.app.openUrl('https://github.com/B-LIPSTICK')}
          title="GitHub: B-LIPSTICK"
          aria-label="GitHub: B-LIPSTICK"
        >
          <IcGithub size={15} />
        </button>
        {backdrop && <BackdropPicker backdrop={backdrop} cs2Running={status.cs2Running} />}
        <button
          className="theme-btn"
          onClick={onToggleTheme}
          title={t('titlebar.themeToggle')}
          aria-label={t('titlebar.themeToggle')}
        >
          {theme === 'dark' ? (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round">
              <circle cx="12" cy="12" r="4.2" />
              <path d="M12 3v2.2M12 18.8V21M3 12h2.2M18.8 12H21M5.6 5.6l1.6 1.6M16.8 16.8l1.6 1.6M18.4 5.6l-1.6 1.6M7.2 16.8l-1.6 1.6" />
            </svg>
          ) : (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round">
              <path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z" />
            </svg>
          )}
        </button>
      </div>
      {/* 窗口操作独立于导航，不参与拖动。 */}
      <div className="win-btns">
        <button
          className="win-btn min"
          onClick={() => window.api.window.minimize()}
          title={t('titlebar.minimize')}
          aria-label={t('titlebar.minimize')}
        >
          <span className="dot">
            <svg viewBox="0 0 12 12">
              <path d="M2 6h8" />
            </svg>
          </span>
        </button>
        <button
          className="win-btn max"
          onClick={() => window.api.window.toggleMaximize()}
          title={maximized ? t('titlebar.restore') : t('titlebar.maximize')}
          aria-label={maximized ? t('titlebar.restore') : t('titlebar.maximize')}
        >
          <span className="dot">
            {maximized ? (
              <svg viewBox="0 0 12 12">
                <rect x="3.2" y="2.4" width="6.2" height="6.2" rx="0.6" />
                <path d="M2.6 4.6v4.6h4.6" />
              </svg>
            ) : (
              <svg viewBox="0 0 12 12">
                <rect x="2.6" y="2.6" width="6.8" height="6.8" rx="0.6" />
              </svg>
            )}
          </span>
        </button>
        <button
          className="win-btn close"
          onClick={() => window.api.window.close()}
          title={t('titlebar.close')}
          aria-label={t('titlebar.close')}
        >
          <span className="dot">
            <svg viewBox="0 0 12 12">
              <path d="M3 3l6 6M9 3L3 9" />
            </svg>
          </span>
        </button>
      </div>
    </header>
  )
}
