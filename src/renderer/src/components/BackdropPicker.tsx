import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronRight, Image, ImagePlus, Monitor, PanelLeft, Pause, Play } from 'lucide-react'
import {
  DYNAMIC_BACKDROP,
  SOLID_BACKDROP,
  WALLPAPER_MODES,
  type BackdropMode,
  type BackdropState,
  type WallpaperMode
} from '@shared/appearance'
import {
  DYNAMIC_SCENES,
  DYNAMIC_STYLES,
  FEATURED_DYNAMIC_IDS,
  getDynamicScene,
  sceneThumbUrl
} from '@shared/dynamicScenes'
import { useT, useTKey, type TKey } from '@/i18n'
import {
  setDynamicPaused,
  setDynamicScene,
  setDynamicStyle,
  useDynamicBackdropPrefs
} from '@/utils/dynamicBackdropPrefs'
import { wallpapers } from '@/utils/wallpapers'
import { DynamicBackdropGallery } from './DynamicBackdropGallery'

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

export function BackdropPicker({
  backdrop,
  cs2Running = false
}: {
  backdrop: BackdropState
  cs2Running?: boolean
}) {
  const { t, lang } = useT()
  const popoverId = useId()
  const rangeId = useId()
  const popoverRef = useRef<HTMLElement | null>(null)
  const [clarity, setClarity] = useState(savedClarity)
  const [reduced, setReduced] = useState(reduce.matches)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<TKey | null>(null)
  const [tab, setTab] = useState<'static' | 'dynamic'>(
    backdrop.mode === DYNAMIC_BACKDROP ? 'dynamic' : 'static'
  )
  const [galleryOpen, setGalleryOpen] = useState(false)
  const dynamicPrefs = useDynamicBackdropPrefs()

  useLayoutEffect(() => {
    const sync = () => setReduced(reduce.matches)
    reduce.addEventListener('change', sync)
    return () => reduce.removeEventListener('change', sync)
  }, [])

  useLayoutEffect(() => {
    applyClarity(clarity)
  }, [clarity, reduced])

  const quickDynamicScenes = useMemo(() => {
    const featured = FEATURED_DYNAMIC_IDS.map((id) => getDynamicScene(id))
    if (featured.some((s) => s.id === dynamicPrefs.sceneId)) return featured
    return [getDynamicScene(dynamicPrefs.sceneId), ...featured.slice(0, 5)]
  }, [dynamicPrefs.sceneId])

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

  async function chooseDynamicScene(id: string) {
    setDynamicScene(id)
    if (backdrop.mode !== DYNAMIC_BACKDROP) {
      await change(DYNAMIC_BACKDROP)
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

  function openGallery() {
    popoverRef.current?.hidePopover?.()
    setGalleryOpen(true)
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
      <section ref={popoverRef} id={popoverId} popover="auto" className="backdrop-picker" aria-labelledby={`${popoverId}-title`} aria-busy={busy}>
        <div className="backdrop-head">
          <h2 id={`${popoverId}-title`}>{t('backdrop.title')}</h2>
          <div className="backdrop-tabs" role="tablist" aria-label={t('backdrop.title')}>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'static'}
              onClick={() => setTab('static')}
            >
              {t('backdrop.tabStatic')}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'dynamic'}
              onClick={() => setTab('dynamic')}
            >
              {t('backdrop.tabDynamic')}
            </button>
          </div>
        </div>

        {tab === 'static' ? (
          <div className="wallpaper-gallery">
            {WALLPAPER_MODES.map((mode) => (
              <WallpaperTile key={mode} mode={mode} selected={backdrop.mode === mode} busy={busy} onChoose={change} />
            ))}
          </div>
        ) : (
          <div className="dynamic-picker-body">
            <div className="wallpaper-gallery wallpaper-gallery-3">
              {quickDynamicScenes.map((scene) => {
                const selected = backdrop.mode === DYNAMIC_BACKDROP && dynamicPrefs.sceneId === scene.id
                const label = lang === 'en' ? scene.nameEn : scene.name
                return (
                  <button
                    key={scene.id}
                    type="button"
                    className="wallpaper-tile wallpaper-tile-compact"
                    data-backdrop-mode={`dynamic:${scene.id}`}
                    aria-pressed={selected}
                    disabled={busy}
                    title={label}
                    onClick={() => void chooseDynamicScene(scene.id)}
                  >
                    <img src={sceneThumbUrl(scene.id)} alt="" loading="lazy" decoding="async" draggable={false} />
                    <span>{label}</span>
                    {selected && <Check size={14} aria-hidden="true" />}
                  </button>
                )
              })}
            </div>

            <div className="dynamic-style-bar">
              <div className="dynamic-style-pills" role="group" aria-label={t('backdrop.tabDynamic')}>
                {DYNAMIC_STYLES.map((style) => (
                  <button
                    key={style}
                    type="button"
                    aria-pressed={dynamicPrefs.style === style}
                    onClick={() => {
                      setDynamicStyle(style)
                      if (backdrop.mode !== DYNAMIC_BACKDROP) void change(DYNAMIC_BACKDROP)
                    }}
                  >
                    {t(`backdrop.style.${style}` as TKey)}
                  </button>
                ))}
              </div>
              <button
                type="button"
                className="dynamic-play-btn"
                aria-pressed={dynamicPrefs.paused}
                title={
                  cs2Running
                    ? t('backdrop.dynamicCs2Paused')
                    : dynamicPrefs.paused
                      ? t('backdrop.dynamicPlay')
                      : t('backdrop.dynamicPause')
                }
                aria-label={dynamicPrefs.paused ? t('backdrop.dynamicPlay') : t('backdrop.dynamicPause')}
                onClick={() => setDynamicPaused(!dynamicPrefs.paused)}
              >
                {dynamicPrefs.paused || cs2Running ? <Play size={13} aria-hidden="true" /> : <Pause size={13} aria-hidden="true" />}
              </button>
            </div>

            <button type="button" className="dynamic-all-btn" onClick={openGallery}>
              <span>{t('backdrop.dynamicAll').replace('{count}', String(DYNAMIC_SCENES.length))}</span>
              <ChevronRight size={15} aria-hidden="true" />
            </button>
          </div>
        )}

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

      <DynamicBackdropGallery
        open={galleryOpen}
        onClose={() => setGalleryOpen(false)}
        onSelectScene={(id) => {
          void chooseDynamicScene(id)
        }}
      />
    </>
  )
}
