import { AudioLines, ListVideo, Settings2, Sparkles, type LucideIcon } from 'lucide-react'
import { useTKey } from '@/i18n'

export type Page = 'library' | 'transcript' | 'ai' | 'settings'

const ITEMS: { id: Page; icon: LucideIcon }[] = [
  { id: 'library', icon: ListVideo },
  { id: 'transcript', icon: AudioLines },
  { id: 'ai', icon: Sparkles },
  { id: 'settings', icon: Settings2 }
]

export function NavRail({
  page,
  onNavigate
}: {
  page: Page
  onNavigate: (p: Page) => void
}) {
  const t = useTKey()
  return (
    <nav className="navrail" aria-label={t('nav.ariaMain')}>
      {ITEMS.map((it) => (
        <button
          key={it.id}
          type="button"
          className={`nav-item ${page === it.id ? 'active' : ''}`}
          title={t(`nav.${it.id}`)}
          onClick={() => onNavigate(it.id)}
          aria-current={page === it.id ? 'page' : undefined}
        >
          <it.icon className="ic" aria-hidden="true" size={18} />
          <span>{t(`nav.${it.id}`)}</span>
        </button>
      ))}
    </nav>
  )
}
