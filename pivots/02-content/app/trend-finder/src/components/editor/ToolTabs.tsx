import { t } from '../../lib/i18n'
import type { Key } from '../../lib/i18n'
import { EDITOR_TABS as TOOLS, type Tool } from '../../lib/editor/steps'
import { Icon, type IconName } from './icons'

export type { Tool }

const ICON: Record<Tool, IconName> = { footage: 'grid', clips: 'film', ai: 'sparkles', text: 'text', captions: 'captions', voice: 'mic', music: 'music', brand: 'brand', transcript: 'transcript' }

export const LABEL: Record<Tool, Key> = {
  footage: 'editor.tab.footage',
  clips: 'editor.tab.clips',
  ai: 'editor.tab.ai',
  text: 'editor.tab.text',
  captions: 'editor.tab.captions',
  voice: 'editor.tab.voice',
  music: 'editor.tab.music',
  brand: 'editor.tab.brand',
  transcript: 'editor.tr.title',
}

// The right column's tabs: small icons along the top, the label as tooltip and accessible name. A tab carries a tick once it was
// opened and its part is done (tabsDone). Arrow keys move between them.
export function ToolTabs({ tool, onTool, done }: { tool: Tool; onTool: (tool: Tool) => void; done: Partial<Record<Tool, boolean>> }) {
  const move = (e: React.KeyboardEvent, i: number) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    if (!step) return
    e.preventDefault()
    const next = TOOLS[(i + step + TOOLS.length) % TOOLS.length]
    onTool(next)
    document.getElementById(`cv-ed-tab-${next}`)?.focus()
  }
  return (
    <div className="cv-ed-tabs" role="tablist" aria-label={t('editor.tabs')}>
      {TOOLS.map((id, i) => (
        <button
          key={id}
          id={`cv-ed-tab-${id}`}
          type="button"
          role="tab"
          className="cv-ed-tab"
          aria-selected={tool === id}
          aria-controls={`cv-ed-panel-${id}`}
          tabIndex={tool === id ? 0 : -1}
          title={t(LABEL[id])}
          data-done={done[id] || undefined}
          onClick={() => onTool(id)}
          onKeyDown={(e) => move(e, i)}
        >
          <Icon name={ICON[id]} />
          <span className="cv-ed-tab-label">{t(LABEL[id])}</span>
          {done[id] && <span className="cv-ed-tab-tick" aria-hidden="true"><Icon name="check" size={10} /></span>}
          {done[id] && <span className="sr-only"> ({t('editor.step.done')})</span>}
        </button>
      ))}
    </div>
  )
}
