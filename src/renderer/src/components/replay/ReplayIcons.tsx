import type { SVGProps } from 'react'
import type { GrenadeKind } from '@shared/replay'

type IconProps = SVGProps<SVGSVGElement> & { size?: number }

const base = (size = 14) => ({
  width: size,
  height: size,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.9,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true as const
})

export function IcSmoke({ size = 14, ...p }: IconProps) {
  return <svg {...base(size)} {...p}>
    <rect x="8.5" y="6" width="7" height="14" rx="2.5" fill="currentColor" fillOpacity=".22"/>
    <path d="M9.5 6V4h5v2M10 10h4M10 13h4M10 16h4"/>
    <path d="M12 4V2.5M14.5 3l1.5-.8" strokeWidth={1.5}/>
  </svg>
}

export function IcFlash({ size = 14, ...p }: IconProps) {
  return <svg {...base(size)} {...p}>
    <rect x="9" y="7" width="6" height="12" rx="2" fill="currentColor" fillOpacity=".25"/>
    <path d="M10 7V5h4v2M12 2v1.6M4.8 9.2l1.6.7M19.2 9.2l-1.6.7M5.8 16.2l1.4-.9M18.2 16.2l-1.4-.9"/>
    <path d="M9 12h6" strokeWidth={2.1}/>
  </svg>
}

export function IcHe({ size = 14, ...p }: IconProps) {
  return <svg {...base(size)} {...p}>
    <ellipse cx="12" cy="13.5" rx="5.5" ry="6.2" fill="currentColor" fillOpacity=".26"/>
    <path d="M9.5 7.4V5h5v2.4M14.5 5l2.5 1.4M7.2 12.2h9.6M7.2 15.2h9.6"/>
  </svg>
}

export function IcFire({ size = 14, ...p }: IconProps) {
  return <svg {...base(size)} {...p}>
    <path d="M12 2.8c1.5 3.1 5.6 5.6 5.6 10.6a5.6 5.6 0 1 1-11.2 0c0-2.6 1.5-5 2.7-6.3.1 1.7.9 2.8 1.9 3.1-.3-2.5-.1-5 1-7.4Z"
      fill="currentColor" fillOpacity=".3"/>
    <path d="M12 12.2c1.1 1.5 2.1 2.7 2.1 4.1a2.1 2.1 0 1 1-4.2 0c0-1.4 1-2.6 2.1-4.1Z" fill="currentColor" stroke="none"/>
  </svg>
}

export function IcDecoy({ size = 14, ...p }: IconProps) {
  return <svg {...base(size)} {...p}>
    <rect x="8.5" y="6.5" width="7" height="12.5" rx="2.5" fill="currentColor" fillOpacity=".18"/>
    <path d="M10 6.5V4.5h4v2M4 12a8 8 0 0 1 2-5.3M20 12a8 8 0 0 0-2-5.3" strokeWidth={1.6}/>
  </svg>
}

export function IcC4({ size = 14, ...p }: IconProps) {
  return <svg {...base(size)} {...p}>
    <rect x="3.5" y="6.5" width="17" height="11" rx="2.5" fill="currentColor" fillOpacity=".24"/>
    <rect x="7" y="9" width="6.5" height="3.6" rx=".8" fill="currentColor" stroke="none"/>
    <circle cx="16.8" cy="10.8" r="1.3" fill="currentColor" stroke="none"/>
    <path d="M7.5 15h9"/>
  </svg>
}

export function IcKit({ size = 14, ...p }: IconProps) {
  return <svg {...base(size)} {...p}>
    <path d="M14.5 6.5a4.2 4.2 0 0 0-5.4 5.4L4.2 16.8a1.9 1.9 0 0 0 2.7 2.7l4.9-4.9a4.2 4.2 0 0 0 5.4-5.4l-2.6 2.6-2.4-.5-.5-2.4 2.8-2.4Z"
      fill="currentColor" fillOpacity=".2"/>
  </svg>
}

export function IcArmor({ size = 14, helmet = false, ...p }: IconProps & { helmet?: boolean }) {
  return <svg {...base(size)} {...p}>
    <path d="M12 3.2 19 6v5.2c0 4.8-3 8.1-7 9.6-4-1.5-7-4.8-7-9.6V6l7-2.8Z" fill="currentColor" fillOpacity={helmet ? '.3' : '.12'}/>
    {helmet && <path d="M8.3 10.6a3.7 3.7 0 0 1 7.4 0v1.8H8.3v-1.8Z" fill="currentColor" stroke="none"/>}
  </svg>
}

export function IcBlind({ size = 14, ...p }: IconProps) {
  return <svg {...base(size)} {...p}>
    <path d="M2.5 12S6.5 6 12 6s9.5 6 9.5 6-4 6-9.5 6-9.5-6-9.5-6Z" fill="currentColor" fillOpacity=".2"/>
    <circle cx="12" cy="12" r="2.8" fill="currentColor"/>
    <path d="M4.5 4.5l15 15" strokeWidth={2}/>
  </svg>
}

export function IcGun({ size = 14, ...p }: IconProps) {
  return <svg {...base(size)} {...p}>
    <path d="M3 10.5h15.5l2.5 1.2-2.5 1.3h-6.5l-1.4 3.5H8l1.2-3.5H5.5L4 15.5H2.5L3 10.5Z" fill="currentColor" fillOpacity=".28"/>
  </svg>
}

export function GrenadeGlyph({ kind, size = 13, className }: { kind: GrenadeKind | 'inferno'; size?: number; className?: string }) {
  if (kind === 'smoke') return <IcSmoke size={size} className={className}/>
  if (kind === 'flash') return <IcFlash size={size} className={className}/>
  if (kind === 'he') return <IcHe size={size} className={className}/>
  if (kind === 'decoy') return <IcDecoy size={size} className={className}/>
  return <IcFire size={size} className={className}/>
}

export const GRENADE_COLOR: Record<GrenadeKind | 'inferno', string> = {
  smoke: '#c8d6e0',
  flash: '#fff7c2',
  he: '#ff8a3d',
  molotov: '#ff5f38',
  inc: '#ff7847',
  inferno: '#ff5f38',
  decoy: '#b0bec8'
}

export const GRENADE_LABEL_ZH: Record<GrenadeKind | 'inferno', string> = {
  smoke: '烟雾弹',
  flash: '闪光弹',
  he: '高爆手雷',
  molotov: '燃烧瓶',
  inc: '燃烧弹',
  inferno: '燃烧区',
  decoy: '诱饵弹'
}

export const GRENADE_LABEL_EN: Record<GrenadeKind | 'inferno', string> = {
  smoke: 'Smoke',
  flash: 'Flash',
  he: 'HE',
  molotov: 'Molotov',
  inc: 'Incendiary',
  inferno: 'Fire',
  decoy: 'Decoy'
}

const WEAPON_SHORT: Record<string, string> = {
  ak47: 'AK-47', m4a4: 'M4A4', m4a1s: 'M4A1-S', awp: 'AWP', ssg08: 'SSG08',
  galil: 'Galil', famas: 'FAMAS', sg553: 'SG553', aug: 'AUG', scar20: 'SCAR', g3sg1: 'G3SG1',
  glock: 'Glock', p2000: 'P2000', usps: 'USP-S', p250: 'P250', fiveseven: '5-7',
  tec9: 'Tec-9', cz75: 'CZ75', elite: 'Dual', deagle: 'Deagle', revolver: 'R8',
  mac10: 'MAC-10', mp9: 'MP9', mp7: 'MP7', mp5sd: 'MP5-SD', p90: 'P90', bizon: 'Bizon', ump45: 'UMP',
  xm1014: 'XM1014', nova: 'Nova', sawedoff: 'Sawed', mag7: 'MAG-7', m249: 'M249', negev: 'Negev',
  zeus: 'Zeus', knife: 'Knife', c4: 'C4',
  he: 'HE', hegrenade: 'HE', smoke: 'Smoke', smokegrenade: 'Smoke',
  flash: 'Flash', flashbang: 'Flash', molotov: 'Molo', inc: 'Inc', incgrenade: 'Inc',
  inferno: 'Fire', decoy: 'Decoy'
}

export function weaponLabel(key: string): string {
  return WEAPON_SHORT[key] ?? (key ? key.toUpperCase() : '')
}

export function isUtilityKey(key: string): key is GrenadeKind {
  return key === 'smoke' || key === 'flash' || key === 'he' || key === 'molotov' || key === 'inc' || key === 'decoy'
}
