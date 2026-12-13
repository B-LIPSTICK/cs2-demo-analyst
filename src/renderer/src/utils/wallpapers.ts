import type { WallpaperMode } from '@shared/appearance'
import duet from '../assets/duet.png'
import prism from '../assets/prism.png'

/** 前两张随包离线可用；地图只按需读取本机 CS2。 */
export const wallpapers: Record<WallpaperMode, string> = {
  duet,
  prism,
  nuke: 'cs2-map://local/de_nuke.png?wallpaper=1',
  office: 'cs2-map://local/cs_office.png?wallpaper=1'
}
