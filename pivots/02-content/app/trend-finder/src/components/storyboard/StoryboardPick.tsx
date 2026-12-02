import type { Format, SavedIdea, Video } from '../../types'
import type { ResearchSlot } from '../../lib/research'
import { planName } from '../plans/moves'
import { t, type Key } from '../../lib/i18n'
import '../../styles/storyboard-pick.css'

// The Storyboard tab's plan picker (1 Dec 2026, option A): one card per Research video (same number and title as
// Research) with a strip of its plan's first 4 shots, the account, the Plans column and the video's length.

interface Props {
  plans: SavedIdea[]
  videoById: Map<string, Video>
  formatById: Map<string, Format>
  // A local copy of the reference video, when there is one: each strip frame is that video at the shot's start.
  playbackOf: (video: Video) => string | undefined
  onPick: (ideaId: string) => void
  // The client's videos as Research lists them (Video 1, 2, …) and which video each reference is filed under.
  slots: ResearchSlot[]
  slotOfVideo: Map<string, string>
  // A Research video with no plan yet goes to Research to add one.
  onOpenResearch: () => void
}

const startOf = (time: string) => {
  const n = parseFloat(time.replace(/s$/, '').split(/[-–]/)[0])
  return Number.isFinite(n) ? n : null
}
const endOf = (time: string) => {
  const n = parseFloat(time.replace(/s$/, '').split(/[-–]/).pop() ?? '')
  return Number.isFinite(n) ? n : null
}
const seconds = (n: number) => `${Math.round(n * 10) / 10}s`

const COLUMN: Record<string, { key: Key; tone: string }> = {
  waiting: { key: 'plan.col.waiting', tone: 'wait' },
  approved: { key: 'plan.col.approved', tone: 'ok' },
}

// The most advanced plan wins when a Research video has more than one.
const RANK: Record<string, number> = { approved: 3, waiting: 2, saved: 1 }
const pickPlan = (plans: SavedIdea[]) => [...plans].sort((a, b) => (RANK[b.status] ?? 0) - (RANK[a.status] ?? 0))[0]

interface Row { key: string; number: number; title?: string; idea?: SavedIdea }

export function StoryboardPick(p: Props) {
  // One card per Research video, in Research's order and with its title (Video 1, Video 2, …), then any plan
  // not filed under a Research video, numbered on from there (1 Dec 2026).
  const slots = [...p.slots].sort((a, b) => a.number - b.number)
  const used = new Set<string>()
  const rows: Row[] = slots.map((slot) => {
    const idea = pickPlan(p.plans.filter((i) => p.slotOfVideo.get(i.videoId) === slot.id))
    for (const i of p.plans) if (p.slotOfVideo.get(i.videoId) === slot.id) used.add(i.id)
    return { key: slot.id, number: slot.number, title: slot.topic.trim() || undefined, idea }
  })
  let next = slots.reduce((n, s) => Math.max(n, s.number), 0)
  for (const idea of p.plans) if (!used.has(idea.id)) rows.push({ key: idea.id, number: ++next, idea })
  return (
    <section className="sbp">
      <header className="sbp-head">
        <h1>{t('shell.storyboardPick.title')}</h1>
        <p>{t('shell.storyboardPick.intro')}</p>
      </header>
      {rows.length === 0 ? (
        <p className="sbp-empty">{t('shell.storyboardPick.empty')}</p>
      ) : (
        <div className="sbp-grid">
          {rows.map((row) => {
            const idea = row.idea
            if (!idea) {
              return (
                <button type="button" className="sbp-card is-empty" key={row.key} onClick={p.onOpenResearch}>
                  <span className="sbp-strip" aria-hidden="true">{[0, 1, 2, 3].map((i) => <span className="sbp-frame" key={i} />)}</span>
                  <span className="sbp-text">
                    <span className="sbp-no">{t('plan.card.videoNo', { n: row.number })}</span>
                    <strong className="sbp-title">{row.title}</strong>
                  </span>
                  <span className="sbp-meta">
                    <span className="sbp-pill sbp-none">{t('shell.storyboardPick.noPlan')}</span>
                    <span>{t('shell.storyboardPick.addInResearch')}</span>
                  </span>
                </button>
              )
            }
            const v = p.videoById.get(idea.videoId)
            const format = v ? p.formatById.get(v.formatId) : undefined
            const shots = idea.shots ?? format?.shotList ?? []
            const src = v ? p.playbackOf(v) : undefined
            const col = COLUMN[idea.status] ?? { key: 'plan.col.planning', tone: 'plan' }
            const last = shots.length ? endOf(shots[shots.length - 1].time) : null
            return (
              <button type="button" className="sbp-card" key={row.key} onClick={() => p.onPick(idea.id)}>
                <span className="sbp-strip" aria-hidden="true">
                  {[0, 1, 2, 3].map((i) => {
                    const s = shots[i]
                    const start = s ? startOf(s.time) : null
                    return (
                      <span className="sbp-frame" key={i}>
                        {s && src && start !== null ? (
                          <video src={`${src}#t=${start + 0.05}`} preload="metadata" muted playsInline tabIndex={-1} />
                        ) : s?.frameImage ? (
                          <img src={s.frameImage} alt="" />
                        ) : v?.thumbnail ? (
                          <img src={v.thumbnail} alt="" />
                        ) : null}
                        {i === 3 && shots.length > 4 && <span className="sbp-more">+{shots.length - 3}</span>}
                      </span>
                    )
                  })}
                </span>
                <span className="sbp-text">
                  <span className="sbp-no">{t('plan.card.videoNo', { n: row.number })}</span>
                  <strong className="sbp-title">{row.title ?? (v ? planName(v, format) : idea.id)}</strong>
                  {v?.handle && <span className="sbp-handle">{v.handle}</span>}
                </span>
                <span className="sbp-meta">
                  <span className={`sbp-pill sbp-${col.tone}`}>{t(col.key)}</span>
                  {/* Only the video's length; the shot count was removed (1 Dec 2026). */}
                  {last !== null && <span>{seconds(last)}</span>}
                </span>
              </button>
            )
          })}
        </div>
      )}
    </section>
  )
}
