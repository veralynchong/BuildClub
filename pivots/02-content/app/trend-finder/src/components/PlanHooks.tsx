import { useEffect, useRef, useState } from 'react'
import type { Client, Format, Shot, Video } from '../types'
import { pickHook, suggestedHooks } from '../lib/hooks'
import { t } from '../lib/i18n'
import { emotionKey, hookEmotion } from '../lib/hookEmotion'
import type { HookEmotion } from '../lib/hookEmotion'

interface Props {
  ideaId: string
  // True when the plan has its own saved shots (idea.shots); the writer route reads the saved plan.
  saved: boolean
  video: Video
  format: Format
  client: Client
  shots: Shot[]
  // False when the plan is waiting or approved: the openings show, nothing changes.
  editable: boolean
  // Saves the shots through the plan's normal save path.
  onShots: (next: Shot[]) => void
  // Shot 1's frame for the preview: the local reference video, or a picture.
  frameSrc?: string
  poster?: string
}

// What the viewer feels: a fixed label, not a control (no hover, pointer or focus). Screen readers hear
// "Viewer feels: Curiosity"; the screen shows the word only.
function EmotionTag({ emotion }: { emotion: HookEmotion }) {
  return (
    <span className={`hook-emo emo-${emotion}`}>
      <span className="sr-only">{t('plan.hooks.emotionLead')}</span>
      {t(emotionKey(emotion))}
    </span>
  )
}

// The first section of the plan screen: suggested hooks for the client's version. Picking one sets shot 1's line.
// "Write new ways to start" was removed (1 Dec 2026); ideaId and saved stay in Props for callers.
export function PlanHooks({ video, format, client, shots, editable, onShots, frameSrc, poster }: Props) {
  const ideas = suggestedHooks(shots, format, video, client)
  const current = shots[0]?.line?.trim() ?? ''
  // "Write your own hook…": the user's own first line, typed into the last row.
  const [draft, setDraft] = useState('')
  const sameText = (a: string, b: string) => a.trim().toLowerCase().replace(/\s+/g, ' ') === b.trim().toLowerCase().replace(/\s+/g, ' ')
  // A picked line that isn't one of the suggestions is the user's own: it gets a card of its own.
  const own = current && !ideas.some((h) => sameText(h.text, current)) ? current : ''
  const addOwn = () => {
    if (!draft.trim()) return
    pick(draft)
    setDraft('')
  }

  // Always the newest shots, so an answer that arrives late merges into what is on screen now.
  const latest = useRef(shots)
  useEffect(() => {
    latest.current = shots
  }, [shots])

  const pick = (text: string) => {
    onShots(pickHook(latest.current, text))
  }

  // Pick-one list (1 Dec 2026, option A): one row per hook with its feeling tag; clicking a row picks it (blue ✓).
  // The last row is a box to write your own. On the right, the picked hook over shot 1's frame.
  const pickedText = current
  const preview = frameSrc || poster
  return (
    <section className="plan-sec hook-ideas" aria-labelledby="hook-ideas-title">
      <header className="plan-sec-head">
        <h2 id="hook-ideas-title">{t('plan.hooks.ideasTitle', { client: client.name })}</h2>
      </header>
      {editable || ideas.length > 0 || current ? (
        <div className={`hook-pick${preview ? ' has-preview' : ''}`}>
          <div className="hook-rows" role="radiogroup" aria-labelledby="hook-ideas-title">
            {ideas.map((h) => {
              const picked = !!current && sameText(current, h.text)
              return (
                <button
                  key={h.text}
                  type="button"
                  role="radio"
                  aria-checked={picked}
                  disabled={!editable}
                  className={`hook-row${picked ? ' is-picked' : ''}`}
                  onClick={() => pick(h.text)}
                >
                  <span className="hook-check" aria-hidden="true" />
                  <span className="hook-row-main">
                    <EmotionTag emotion={hookEmotion(h)} />
                    <span className="hook-row-text">{h.text}</span>
                  </span>
                </button>
              )
            })}
            {own && (
              <button type="button" role="radio" aria-checked="true" disabled={!editable} className="hook-row is-picked">
                <span className="hook-check" aria-hidden="true" />
                <span className="hook-row-main">
                  <span className="hook-emo hook-own-tag">{t('plan.hooks.ownTag')}</span>
                  <span className="hook-row-text">{own}</span>
                </span>
              </button>
            )}
            {editable && (
              <label className="hook-row hook-row-own">
                <span className="hook-check" aria-hidden="true" />
                <input
                  className="hook-own-input"
                  aria-label={t('plan.hooks.addLabel')}
                  placeholder={t('plan.hooks.addPlaceholder')}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      addOwn()
                    }
                    if (e.key === 'Escape') setDraft('')
                  }}
                />
                {draft.trim() && (
                  <button type="button" className="btn btn-primary btn-sm" onClick={addOwn}>
                    {t('plan.hooks.use')}
                  </button>
                )}
              </label>
            )}
          </div>
          {preview && (
            <figure className="hook-preview">
              <div className="hook-preview-frame">
                {frameSrc ? (
                  <video src={`${frameSrc}#t=0.05`} preload="metadata" muted playsInline tabIndex={-1} aria-hidden="true" />
                ) : (
                  <img src={poster} alt="" />
                )}
                {pickedText && <span className="hook-preview-text">{pickedText}</span>}
              </div>
              <figcaption>{t('plan.hooks.previewCap')}</figcaption>
            </figure>
          )}
        </div>
      ) : (
        <p className="hook-yours">
          <span>{t('plan.hooks.none')}</span>
        </p>
      )}
    </section>
  )
}
