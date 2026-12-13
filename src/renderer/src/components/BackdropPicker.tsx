import { useId, useLayoutEffect, useState } from 'react'
import { Check, Image, ImagePlus, Monitor, PanelLeft } from 'lucide-react'
import { SOLID_BACKDROP, WALLPAPER_MODES, type BackdropMode, type BackdropState, type WallpaperMode } from '@shared/appearance'
import { useTKey, type TKey } from '@/i18n'
import { wallpapers } from '@/utils/wallpapers'

const CLARITY_KEY = 'appearance.glassClarity'
const reduce = window.matchMedia('(prefers-reduced-transparency: reduce), (forced-colors: active)')

function savedClarity(): number {
  try {
    const value = localStorage.getItem(CLARITY_KEY)
    if (value !== null && /^(?:\d{1,2}|100)$/.test(value)) return Number(value)
  } catch {
    // 存储不可用时仍可在当前窗口内调节。
  }
  return 70
}

function applyClarity(percent: number) {
  document.documentElement.style.setProperty('--glass-clarity', reduce.matches ? '0' : String(percent / 100))
}

// 标题栏要等背景配置返回才挂载选择器；首帧先应用本地偏好。
applyClarity(savedClarity())

function WallpaperTile({ mode, selected, busy, onChoose }: {
  mode: WallpaperMode
  selected: boolean
  busy: boolean
  onChoose: (id: WallpaperMode) => void
}) {
  const t = useTKey()
  const [unavailable, setUnavailable] = useState(false)
  const label = t(`backdrop.${mode}`)
  return (
    <button type="button" className="wallpaper-tile" data-backdrop-mode={mode} aria-pressed={selected}
      disabled={busy || unavailable} title={unavailable ? t('backdrop.gameMissing') : label}
      onClick={() => onChoose(mode)}>
      {!unavailable && <img src={wallpapers[mode]} alt="" loading="lazy" decoding="async" draggable={false}
        onError={() => setUnavailable(true)} />}
      <span>{label}</span>
      {unavailable && <small>{t('backdrop.unavailable')}</small>}
      {selected && <Check size={15} aria-hidden="true" />}
    </button>
  )
}

export function BackdropPicker({ backdrop }: { backdrop: BackdropState }) {
  const t = useTKey()
  const popoverId = useId()
  const rangeId = useId()
  const [clarity, setClarity] = useState(savedClarity)
  const [reduced, setReduced] = useState(reduce.matches)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<TKey | null>(null)

  useLayoutEffect(() => {
    const sync = () => setReduced(reduce.matches)
    reduce.addEventListener('change', sync)
    return () => reduce.removeEventListener('change', sync)
  }, [])

  useLayoutEffect(() => {
    applyClarity(clarity)
  }, [clarity, reduced])

  function changeClarity(percent: number) {
    setClarity(percent)
    try {
      localStorage.setItem(CLARITY_KEY, String(percent))
    } catch {
      // 保留内存中的选择。
    }
  }

  async function change(mode: BackdropMode) {
    setNotice(null)
    setBusy(true)
    try {
      await window.api.appearance.setBackdrop(mode)
    } catch {
      setNotice('backdrop.failed')
    } finally {
      setBusy(false)
    }
  }

  async function chooseImage() {
    setNotice(null)
    setBusy(true)
    try {
      const result = await window.api.appearance.pickWallpaper()
      if (result === 'invalid') setNotice('backdrop.invalid')
      if (result === 'too-large') setNotice('backdrop.tooLarge')
      if (result === 'failed') setNotice('backdrop.failed')
    } catch {
      setNotice('backdrop.failed')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <button
        type="button"
        className="theme-btn backdrop-trigger"
        popoverTarget={popoverId}
        title={t('backdrop.title')}
        aria-label={t('backdrop.title')}
      >
        <Image size={17} strokeWidth={1.7} aria-hidden="true" />
      </button>
      <section id={popoverId} popover="auto" className="backdrop-picker" aria-labelledby={`${popoverId}-title`} aria-busy={busy}>
        <h2 id={`${popoverId}-title`}>{t('backdrop.title')}</h2>
        <div className="wallpaper-gallery">
          {WALLPAPER_MODES.map((mode) => (
            <WallpaperTile key={mode} mode={mode} selected={backdrop.mode === mode} busy={busy} onChoose={change} />
          ))}
        </div>
        <button
          type="button"
          className="backdrop-source"
          data-backdrop-mode="system"
          aria-pressed={backdrop.mode === 'system'}
          disabled={busy}
          onClick={() => void change('system')}
        >
          <Monitor size={17} aria-hidden="true" />
          <span>
            <span className="backdrop-source-label">{t('backdrop.system')}</span>
            <span className="backdrop-note">{t(backdrop.systemAvailable ? 'backdrop.systemHint' : 'backdrop.systemUnavailable')}</span>
          </span>
          <Check className="backdrop-check" aria-hidden="true" />
        </button>

        <button
          type="button"
          className="backdrop-source"
          data-backdrop-mode={SOLID_BACKDROP}
          aria-pressed={backdrop.mode === SOLID_BACKDROP}
          disabled={busy}
          onClick={() => void change(SOLID_BACKDROP)}
        >
          <PanelLeft size={17} aria-hidden="true" />
          <span>
            <span className="backdrop-source-label">{t('backdrop.solid')}</span>
            <span className="backdrop-note">{t('backdrop.solidHint')}</span>
          </span>
          <Check className="backdrop-check" aria-hidden="true" />
        </button>

        <div className="backdrop-custom">
          {backdrop.customAvailable && (
            <button
              type="button"
              className="backdrop-source backdrop-custom-select"
              data-backdrop-mode="custom"
              aria-pressed={backdrop.mode === 'custom'}
              disabled={busy}
              onClick={() => void change('custom')}
            >
              <Image size={17} aria-hidden="true" />
              {t('backdrop.custom')}
              <Check className="backdrop-check" aria-hidden="true" />
            </button>
          )}
          <button type="button" className="backdrop-pick-file" disabled={busy} onClick={() => void chooseImage()}>
            <ImagePlus size={17} aria-hidden="true" />
            {t(backdrop.customAvailable ? 'backdrop.replace' : 'backdrop.choose')}
          </button>
        </div>
        {backdrop.mode === 'custom' && !backdrop.customAvailable && (
          <p className="backdrop-note backdrop-feedback">{t('backdrop.customMissing')}</p>
        )}
        {!reduced && (
          <div className="glass-range">
            <div className="glass-range-label">
              <label htmlFor={rangeId}>{t('backdrop.clarity')}</label>
              <output htmlFor={rangeId} aria-hidden="true">{clarity}%</output>
            </div>
            <input
              id={rangeId}
              type="range"
              min={0}
              max={100}
              step={1}
              value={clarity}
              aria-valuetext={`${clarity}%`}
              onChange={(e) => changeClarity(e.currentTarget.valueAsNumber)}
            />
          </div>
        )}
        {notice && <p className="backdrop-note backdrop-feedback" role="status">{t(notice)}</p>}
      </section>
    </>
  )
}
