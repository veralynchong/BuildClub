import { useState } from 'react'
import type { ReactNode } from 'react'
import type { PlanScript, ScriptLine, Shot } from '../../types'
import { t } from '../../lib/i18n'

// The plan's shots and script as one strip of picture cards (1 Dec 2026, option A without the detail panel).
// Each card: a frame from the reference video at the shot's time, the time, a short title (the shot's first
// sentence) and the line that is said. Click the title or the line to edit it right on the card.

interface Props {
  shots: Shot[]
  script: PlanScript | null
  editable: boolean
  // The reference video file, when it plays locally: each card shows its frame at the shot's start time.
  frameSrc?: string
  // Fallback picture when there is no local file.
  poster?: string
  addedAt: number | null
  comment: (i: number) => ReactNode
  onShot: (i: number, patch: Partial<Shot>) => void
  onLine: (i: number, patch: Partial<ScriptLine>) => void
  onRemove: (i: number) => void
  onAdd: () => void
}

// "0-1.4s" → 0, "1.4–2.6s" → 1.4.
const startOf = (time: string) => {
  const n = parseFloat(time.replace(/s$/, '').split(/[-–]/)[0])
  return Number.isFinite(n) ? n : null
}
// "0.00-1.40s" → "0–1.4s".
const showTime = (time: string) => time.replace(/(\d+(?:\.\d+)?)/g, (n) => String(parseFloat(n))).replace('-', '–')
// The card title: the shot's first sentence ("Tofu reveal."), without the full direction.
const titleOf = (text: string) => {
  const first = text.trim().split(/(?<=[.!?])\s+/)[0] ?? ''
  return first.replace(/[.!?]$/, '')
}
const same = (a: string, b: string) => a.trim().toLowerCase().replace(/\s+/g, ' ') === b.trim().toLowerCase().replace(/\s+/g, ' ')

// Shows the text; a click swaps in a text box. Enter or leaving the box puts the text back.
function InlineEdit({ value, shown, label, placeholder, className, editable, onChange }: {
  value: string; shown: ReactNode; label: string; placeholder: string; className: string; editable: boolean
  onChange: (v: string) => void
}) {
  const [editing, setEditing] = useState(false)
  if (!editable) return <span className={className}>{shown}</span>
  if (editing) {
    return (
      <textarea
        className={`${className} ss-input`}
        aria-label={label}
        placeholder={placeholder}
        rows={3}
        autoFocus
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onBlur={() => setEditing(false)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === 'Escape') {
            e.preventDefault()
            setEditing(false)
          }
        }}
      />
    )
  }
  return (
    <button type="button" className={`${className} ss-edit`} aria-label={label} onClick={() => setEditing(true)}>
      {value.trim() ? shown : <span className="ss-placeholder">{placeholder}</span>}
    </button>
  )
}

export function ShotStrip(p: Props) {
  return (
    <ol className="shot-strip">
      {p.shots.map((s, i) => {
        const start = startOf(s.time)
        const line = p.script?.lines[i]
        // A picked hook (or any line set on the shot itself) wins over the written script's line.
        const fromShot = !!s.line?.trim()
        const say = fromShot ? s.line! : (line?.say ?? '')
        const onScreen = line?.onScreen ?? s.text ?? ''
        return (
          <li key={s.id ?? i} className={`ss-card${i === p.addedAt ? ' shot-added' : ''}`}>
            <div className="ss-frame">
              {p.frameSrc && start !== null ? (
                <video src={`${p.frameSrc}#t=${start + 0.05}`} preload="metadata" muted playsInline tabIndex={-1} aria-hidden="true" />
              ) : s.frameImage ? (
                <img src={s.frameImage} alt="" />
              ) : p.poster ? (
                <img src={p.poster} alt="" />
              ) : null}
              <span className="ss-no" aria-label={t('plan.screen.shotNo', { n: i + 1 })}>{i + 1}</span>
              {s.time && <span className="ss-time">{showTime(s.time)}</span>}
              {p.editable && (
                <button type="button" className="ss-remove" aria-label={t('plan.screen.removeShot', { n: i + 1 })} onClick={() => p.onRemove(i)}>
                  ✕
                </button>
              )}
            </div>
            <div className="ss-body">
              <InlineEdit
                className="ss-title"
                editable={p.editable}
                value={s.shot}
                shown={titleOf(s.shot)}
                label={t('plan.screen.shotWhat', { n: i + 1 })}
                placeholder={t('plan.screen.whatWeFilm')}
                onChange={(v) => p.onShot(i, { shot: v })}
              />
              {(line || fromShot) && (
                <InlineEdit
                  className="ss-say"
                  editable={p.editable}
                  value={say}
                  shown={`“${say}”`}
                  label={t('plan.script.sayAria', { n: i + 1 })}
                  placeholder={t('plan.script.say')}
                  onChange={(v) => (fromShot ? p.onShot(i, { line: v }) : p.onLine(i, { say: v }))}
                />
              )}
              {onScreen.trim() && !same(onScreen, say) && (
                <span className="ss-onscreen">
                  {t('plan.script.onScreen')}: {onScreen}
                </span>
              )}
              {p.comment(i)}
            </div>
          </li>
        )
      })}
      {p.editable && (
        <li className="ss-add-slot" role="none">
          <button type="button" className="ss-add" onClick={p.onAdd}>
            {t('plan.screen.addShot')}
          </button>
        </li>
      )}
    </ol>
  )
}
