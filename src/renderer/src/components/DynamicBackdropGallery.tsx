import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, Eye, X } from 'lucide-react'
import {
  DYNAMIC_CATEGORIES,
  DYNAMIC_SCENES,
  getDynamicScene,
  sceneThumbUrl,
  type DynamicCategory
} from '@shared/dynamicScenes'
import { useT, type TKey } from '@/i18n'
import { setDynamicScene, useDynamicBackdropPrefs } from '@/utils/dynamicBackdropPrefs'

export function DynamicBackdropGallery({
  open,
  onClose,
  onSelectScene
}: {
  open: boolean
  onClose: () => void
  onSelectScene: (sceneId: string) => void
}) {
  const { t, lang } = useT()
  const { sceneId } = useDynamicBackdropPrefs()
  const titleId = useId()
  const [category, setCategory] = useState<'all' | DynamicCategory>('all')
  const [peeking, setPeeking] = useState(false)
  const panelRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [open, onClose])

  useEffect(() => {
    if (!open) setPeeking(false)
  }, [open])

  if (!open) return null

  const activeScene = getDynamicScene(sceneId)
  const filtered = category === 'all'
    ? DYNAMIC_SCENES
    : DYNAMIC_SCENES.filter((s) => s.cat === category)

  function handlePick(id: string) {
    setDynamicScene(id)
    onSelectScene(id)
  }

  return createPortal(
    <div
      className={`dynamic-gallery-overlay${peeking ? ' is-peeking' : ''}`}
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        ref={panelRef}
        className="dynamic-gallery-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <div className="dynamic-gallery-head">
          <div>
            <h2 id={titleId}>{t('backdrop.dynamicTitle')}</h2>
            <p className="dynamic-gallery-sub">{t('backdrop.dynamicSubtitle')}</p>
          </div>
          <div className="dynamic-gallery-head-actions">
            <button
              type="button"
              className="dynamic-peek-btn"
              onPointerDown={() => setPeeking(true)}
              onPointerUp={() => setPeeking(false)}
              onPointerLeave={() => setPeeking(false)}
              onPointerCancel={() => setPeeking(false)}
            >
              <Eye size={15} aria-hidden="true" />
              <span>{t('backdrop.dynamicHold')}</span>
            </button>
            <button
              type="button"
              className="dynamic-close-btn"
              onClick={onClose}
              aria-label={t('common.close')}
            >
              <X size={18} aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="dynamic-gallery-filters" role="group" aria-label={t('backdrop.dynamicTitle')}>
          <button
            type="button"
            className="dynamic-cat-chip"
            aria-pressed={category === 'all'}
            onClick={() => setCategory('all')}
          >
            {t('backdrop.cat.all')} <span>{DYNAMIC_SCENES.length}</span>
          </button>
          {DYNAMIC_CATEGORIES.map((cat) => {
            const count = DYNAMIC_SCENES.filter((s) => s.cat === cat).length
            return (
              <button
                key={cat}
                type="button"
                className="dynamic-cat-chip"
                aria-pressed={category === cat}
                onClick={() => setCategory(cat)}
              >
                {t(`backdrop.cat.${cat}` as TKey)} <span>{count}</span>
              </button>
            )
          })}
        </div>

        <div className="dynamic-gallery-grid">
          {filtered.map((scene) => {
            const selected = scene.id === sceneId
            const label = lang === 'en' ? scene.nameEn : scene.name
            const place = lang === 'en' ? scene.placeEn : scene.place
            return (
              <button
                key={scene.id}
                type="button"
                className="dynamic-gallery-tile"
                aria-pressed={selected}
                title={`${label} · ${place}`}
                onClick={() => handlePick(scene.id)}
              >
                <img
                  src={sceneThumbUrl(scene.id)}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  draggable={false}
                />
                <span className="dynamic-tile-meta">
                  <strong>{label}</strong>
                  <small>{place}</small>
                </span>
                {selected && (
                  <span className="dynamic-tile-check" aria-hidden="true">
                    <Check size={13} strokeWidth={3} />
                  </span>
                )}
              </button>
            )
          })}
        </div>

        <div className="dynamic-gallery-foot">
          <span>
            {lang === 'en' ? activeScene.nameEn : activeScene.name} ·{' '}
            {lang === 'en' ? activeScene.placeEn : activeScene.place}
          </span>
          <span className="dynamic-gallery-credit">
            {t('backdrop.dynamicCredit').replace('{credit}', activeScene.credit)}
          </span>
        </div>
      </div>
    </div>,
    document.body
  )
}
