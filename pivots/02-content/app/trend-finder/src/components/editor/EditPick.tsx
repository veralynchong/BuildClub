import type { Format, SavedIdea, Video } from '../../types'
import type { ResearchSlot } from '../../lib/research'
import { planName } from '../plans/moves'
import { t } from '../../lib/i18n'
import '../../styles/storyboard-pick.css'
import '../../styles/edit-pick.css'
import { EditPickTimeline } from './EditPickTimeline'

// The Video edit tab's picker (2 Dec 2026, option A in docs/design-review/video-edit-pick-options): the same cards as
// the Storyboards picker, one per Research video, a "Ready to edit" pill, the length and an "Open editor" button.
// A Research video with no plan yet stays visible and leads to Research. The top of each card is a mini timeline, not
// the Storyboard's even film strip (2 Dec 2026, option A in docs/design-review/video-edit-card-visuals).

interface Props {
  plans: SavedIdea[]
  videoById: Map<string, Video>
  formatById: Map<string, Format>
  playbackOf: (video: Video) => string | undefined
  onPick: (ideaId: string) => void
  slots: ResearchSlot[]
  slotOfVideo: Map<string, string>
  onOpenResearch: () => void
}

const FRAMES = 6
const startOf = (time: string) => {
  const n = parseFloat(time.replace(/s$/, '').split(/[-–]/)[0])
  return Number.isFinite(n) ? n : null
}
const endOf = (time: string) => {
  const n = parseFloat(time.replace(/s$/, '').split(/[-–]/).pop() ?? '')
  return Number.isFinite(n) ? n : null
}
const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, '0')}`

// The most advanced plan wins when a Research video has more than one (same rule as the Storyboards picker).
const RANK: Record<string, number> = { approved: 3, waiting: 2, saved: 1 }
const pickPlan = (plans: SavedIdea[]) => [...plans].sort((a, b) => (RANK[b.status] ?? 0) - (RANK[a.status] ?? 0))[0]

interface Row { key: string; number: number; title?: string; idea?: SavedIdea }

export function EditPick(p: Props) {
  const slots = [...p.slots].sort((a, b) => a.number - b.number)
  const used = new Set<string>()
  const rows: Row[] = slots.map((slot) => {
    const mine = p.plans.filter((i) => p.slotOfVideo.get(i.videoId) === slot.id)
    for (const i of mine) used.add(i.id)
    return { key: slot.id, number: slot.number, title: slot.topic.trim() || undefined, idea: pickPlan(mine) }
  })
  // Plans not filed under a Research video: one card per reference video, numbered on from Research's.
  let next = slots.reduce((n, s) => Math.max(n, s.number), 0)
  const loose = new Map<string, SavedIdea[]>()
  for (const idea of p.plans) if (!used.has(idea.id)) loose.set(idea.videoId, [...(loose.get(idea.videoId) ?? []), idea])
  for (const [videoId, ideas] of loose) rows.push({ key: videoId, number: ++next, idea: pickPlan(ideas) })

  return (
    <section className="sbp edp">
      <header className="sbp-head">
        <h1>{t('shell.editPick.title')}</h1>
        <p>{t('shell.editPick.intro')}</p>
      </header>
      {rows.length === 0 ? (
        <p className="sbp-empty">{t('shell.editPick.empty')}</p>
      ) : (
        <div className="sbp-grid">
          {rows.map((row) => {
            const idea = row.idea
            if (!idea) {
              return (
                <article className="sbp-card edp-card is-empty" key={row.key}>
                  <span className="edp-tl is-empty" aria-hidden="true">
                    <span className="edp-ruler" />
                    <span className="edp-track edp-video">{Array.from({ length: FRAMES }, (_, i) => <span className="edp-clip" key={i} />)}</span>
                    <span className="edp-track edp-cap is-off" />
                    <span className="edp-track edp-music is-off" />
                  </span>
                  <span className="sbp-text">
                    <span className="sbp-no">{t('plan.card.videoNo', { n: row.number })}</span>
                    <strong className="sbp-title">{row.title}</strong>
                    <span className="sbp-handle">{t('shell.storyboardPick.noPlan')}</span>
                  </span>
                  <span className="sbp-meta">
                    <span className="sbp-pill sbp-none">{t('shell.storyboardPick.noPlan')}</span>
                    <button type="button" className="edp-btn edp-btn-line" onClick={p.onOpenResearch}>{t('shell.storyboardPick.addInResearch')}</button>
                  </span>
                </article>
              )
            }
            const v = p.videoById.get(idea.videoId)
            const format = v ? p.formatById.get(v.formatId) : undefined
            const shots = idea.shots ?? format?.shotList ?? []
            const src = v ? p.playbackOf(v) : undefined
            const last = shots.length ? endOf(shots[shots.length - 1].time) : null
            const title = row.title ?? (v ? planName(v, format) : idea.id)
            return (
              <article className="sbp-card edp-card" key={row.key}>
                <EditPickTimeline
                  ideaId={idea.id}
                  shots={shots}
                  frameOf={(s) => {
                    const start = startOf(s.time)
                    if (src && start !== null) return { video: `${src}#t=${start + 0.05}` }
                    const image = s.frameImage ?? v?.thumbnail
                    return image ? { image } : undefined
                  }}
                />
                <span className="sbp-text">
                  <span className="sbp-no">{t('plan.card.videoNo', { n: row.number })}</span>
                  <strong className="sbp-title">{title}</strong>
                  {v?.handle && <span className="sbp-handle">{v.handle}</span>}
                </span>
                <span className="sbp-meta">
                  <span className="edp-facts">
                    <span className="sbp-pill sbp-ok">{t('shell.editPick.ready')}</span>
                    {last !== null && <span className="edp-len">{clock(last)}</span>}
                  </span>
                  <button type="button" className="edp-btn edp-btn-blue" onClick={() => p.onPick(idea.id)} aria-label={t('shell.editPick.openAria', { title })}>
                    {t('shell.editPick.open')}
                  </button>
                </span>
              </article>
            )
          })}
        </div>
      )}
    </section>
  )
}
