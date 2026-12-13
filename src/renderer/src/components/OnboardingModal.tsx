import { useEffect, useState } from 'react'
import { Btn, IcCheck, IcFolder, IcRadar, IcShieldCheck, IcSpark, useToast } from './ui'
import { useT } from '@/i18n'
import type { Settings } from '@shared/types'

export function OnboardingModal({
  settings,
  onDone
}: {
  settings: Settings
  onDone: () => void
}) {
  const { t, tf } = useT()
  const toast = useToast()
  const [cs2Path, setCs2Path] = useState(settings.cs2?.installPath ?? '')
  const [rootsCount, setRootsCount] = useState(settings.libraryRoots?.length ?? 0)
  const [busyCs2, setBusyCs2] = useState(false)
  const [busyRoots, setBusyRoots] = useState(false)

  useEffect(() => {
    setCs2Path(settings.cs2?.installPath ?? '')
    setRootsCount(settings.libraryRoots?.length ?? 0)
  }, [settings.cs2?.installPath, settings.libraryRoots])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') void finish()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const detectCs2 = async () => {
    setBusyCs2(true)
    try {
      const found = await window.api.live.locateInstall()
      if (found) {
        setCs2Path(found)
        await window.api.settings.set({ cs2: { ...settings.cs2, installPath: found } })
        toast.push(t('settings.cs2Detected'))
      } else {
        toast.push(t('settings.cs2DetectFailed'), 'warn')
      }
    } finally {
      setBusyCs2(false)
    }
  }

  const pickCs2 = async () => {
    const picked = await window.api.app.pickDirectory()
    if (!picked) return
    setCs2Path(picked)
    await window.api.settings.set({ cs2: { ...settings.cs2, installPath: picked } })
    toast.push(t('settings.cs2PathSet'))
  }

  const autoDetectRoots = async () => {
    setBusyRoots(true)
    try {
      const res = await window.api.library.autoAddPlatformRoots()
      setRootsCount(res.roots.length)
      if (res.added.length > 0) {
        toast.push(tf('library.autoDetectDone', { n: res.added.length }))
      } else {
        toast.push(t('library.autoDetectNone'))
      }
    } catch {
      toast.push(t('common.error'), 'err')
    } finally {
      setBusyRoots(false)
    }
  }

  const addRoot = async () => {
    const roots = await window.api.library.addRoot()
    if (roots.length > 0) {
      setRootsCount(roots.length)
    }
  }

  const finish = async () => {
    await window.api.settings.set({ ui: { ...settings.ui, onboardingDone: true } }).catch(() => {})
    onDone()
  }

  return (
    <div className="modal-overlay" role="dialog" aria-modal="true" aria-label={t('onboarding.title')}>
      <div className="modal-box onboarding-box" onClick={(e) => e.stopPropagation()}>
        <div className="onboarding-head">
          <span className="onboarding-kicker">{t('onboarding.kicker')}</span>
          <h2 className="onboarding-title">{t('onboarding.title')}</h2>
        </div>

        <div className="onboarding-steps">
          <div className={`onboarding-step ${cs2Path ? 'done' : ''}`}>
            <div className="onboarding-step-head">
              <span className="onboarding-step-title">{t('onboarding.step1Title')}</span>
              {cs2Path && (
                <span className="tag ok">
                  <IcCheck size={11} />
                </span>
              )}
            </div>
            <p className="onboarding-step-desc">{t('onboarding.step1Desc')}</p>
            <div className="onboarding-step-status">
              {cs2Path ? tf('onboarding.step1Found', { path: cs2Path }) : t('onboarding.step1Missing')}
            </div>
            <div className="onboarding-step-actions">
              <Btn size="sm" variant="primary" onClick={detectCs2} disabled={busyCs2}>
                <IcRadar size={13} />
                {t('settings.cs2Detect')}
              </Btn>
              <Btn size="sm" variant="ghost" onClick={pickCs2}>
                <IcFolder size={13} />
                {t('settings.cs2Browse')}
              </Btn>
            </div>
          </div>

          <div className={`onboarding-step ${rootsCount > 0 ? 'done' : ''}`}>
            <div className="onboarding-step-head">
              <span className="onboarding-step-title">{t('onboarding.step2Title')}</span>
              {rootsCount > 0 && (
                <span className="tag ok">{tf('onboarding.step2Count', { n: rootsCount })}</span>
              )}
            </div>
            <p className="onboarding-step-desc">{t('onboarding.step2Desc')}</p>
            <div className="onboarding-notice">{t('onboarding.step2Notice')}</div>
            <div className="onboarding-step-actions">
              <Btn size="sm" variant="primary" onClick={autoDetectRoots} disabled={busyRoots}>
                <IcRadar size={13} />
                {t('library.autoDetect')}
              </Btn>
              <Btn size="sm" variant="ghost" onClick={addRoot}>
                <IcFolder size={13} />
                {t('library.addCustomDir')}
              </Btn>
            </div>
          </div>

          <div className="onboarding-step">
            <div className="onboarding-step-head">
              <span className="onboarding-step-title">{t('onboarding.step3Title')}</span>
              <span className="tag">
                <IcShieldCheck size={12} />
                <IcSpark size={12} />
              </span>
            </div>
            <p className="onboarding-step-desc">{t('onboarding.step3Desc')}</p>
          </div>
        </div>

        <div className="onboarding-foot">
          <Btn variant="ghost" onClick={finish}>
            {t('onboarding.skip')}
          </Btn>
          <Btn variant="primary" onClick={finish}>
            {t('onboarding.finish')}
          </Btn>
        </div>
      </div>
    </div>
  )
}
