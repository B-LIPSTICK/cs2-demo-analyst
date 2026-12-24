import { useState } from 'react'
import { DYNAMIC_BACKDROP, isWallpaperMode, type BackdropState } from '@shared/appearance'
import { wallpapers } from '@/utils/wallpapers'
import { DynamicBackdropCanvas } from './DynamicBackdropCanvas'

function Wallpaper({ src, fallback }: { src: string; fallback?: string }) {
  const [current, setCurrent] = useState<string | undefined>(src)
  if (!current) return null
  return <img className="lg-wallpaper" src={current} alt="" decoding="async" draggable={false}
    onError={() => setCurrent(current === fallback ? undefined : fallback)} />
}

export function LiquidBackdrop({
  backdrop,
  cs2Running = false
}: {
  backdrop: BackdropState | null
  cs2Running?: boolean
}) {
  const mode = backdrop?.effective
  if (mode === DYNAMIC_BACKDROP) {
    return (
      <div className="lg-backdrop" aria-hidden="true">
        <DynamicBackdropCanvas cs2Running={cs2Running} />
      </div>
    )
  }
  const image = isWallpaperMode(mode) ? wallpapers[mode] : mode === 'custom' ? backdrop?.customImage : undefined
  const fallback = mode === 'nuke' || mode === 'office' ? wallpapers.duet : undefined
  return (
    <div className="lg-backdrop" aria-hidden="true">
      {image && <Wallpaper key={image} src={image} fallback={fallback} />}
    </div>
  )
}
