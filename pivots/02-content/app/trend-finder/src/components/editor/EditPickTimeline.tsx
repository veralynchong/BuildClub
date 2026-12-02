import { useEffect, useState } from 'react'
import type { Shot } from '../../types'
import type { EditProject, SourceInfo } from '../../lib/editor/types'
import { getProject, getSources } from '../../lib/editor/api'

// The Video edit card's mini timeline (2 Dec 2026, option A in docs/design-review/video-edit-card-visuals): a small
// copy of the editor's timeline. A time ruler, the video track with each clip as wide as it runs and a frame inside,
// a captions track, a music track and the red playhead. It reads the plan's saved edit; until that loads, or when it
// can't, the clips come from the plan's shots. The captions (yellow) and music (green) tracks are always drawn, as in
// the mockup: the edit's own caption lines when it has them, otherwise three even caption bars (2 Dec 2026).

interface Props {
  ideaId: string
  shots: Shot[]
  // A frame for a planned shot (the reference video at the shot's start), when there is one.
  frameOf: (shot: Shot) => { video?: string; image?: string } | undefined
}

interface Seg { key: string; label: string; length: number; video?: string; image?: string }
interface Lanes { segs: Seg[]; captions: { start: number; end: number }[] }

const range = (time: string) => {
  const [a, b] = time.replace(/s$/, '').split(/[-–]/).map(parseFloat)
  return Number.isFinite(a) && Number.isFinite(b) && b > a ? { start: a, end: b } : null
}

function fromShots(shots: Shot[], frameOf: Props['frameOf']): Lanes {
  const segs = shots.map((s, i) => {
    const r = range(s.time)
    const f = frameOf(s)
    return { key: s.id ?? String(i), label: `S${i + 1}`, length: r ? r.end - r.start : 1, video: f?.video, image: f?.image }
  })
  return { segs, captions: [] }
}

function fromProject(project: EditProject, sources: SourceInfo[], shots: Shot[]): Lanes | null {
  if (!project.clips.length) return null
  const segs = project.clips.map((c, i) => {
    const src = sources.find((s) => s.kind === c.source.kind && s.id === c.source.id)
    const shotNo = c.source.shotId ? shots.findIndex((s) => s.id === c.source.shotId) : -1
    return {
      key: c.id,
      label: shotNo >= 0 ? `S${shotNo + 1}` : `${i + 1}`,
      length: Math.max(0.1, c.out - c.in),
      video: src ? `${src.url}#t=${c.in + 0.05}` : undefined,
    }
  })
  let captions: Lanes['captions'] = []
  if (project.captions.enabled) {
    if (project.captions.speech?.length) captions = project.captions.speech.map((l) => ({ start: l.start, end: l.end }))
    else {
      // Line captions follow the clips.
      let t = 0
      captions = segs.map((s) => ({ start: t, end: (t += s.length) }))
    }
  }
  return { segs, captions }
}

export function EditPickTimeline({ ideaId, shots, frameOf }: Props) {
  const [saved, setSaved] = useState<Lanes | null>(null)
  useEffect(() => {
    let live = true
    const ref = { kind: 'legacy-plan' as const, id: ideaId }
    Promise.all([getProject(ref), getSources(ref).catch(() => [] as SourceInfo[])])
      .then(([{ project }, sources]) => { if (live) setSaved(fromProject(project, sources, shots)) })
      .catch(() => {})
    return () => { live = false }
    // Shots only label the clips; reloading the edit when they change is not needed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ideaId])

  const lanes = saved ?? fromShots(shots, frameOf)
  const total = lanes.segs.reduce((n, s) => n + s.length, 0) || 1
  const captions = lanes.captions.length ? lanes.captions : [0, 1, 2].map((i) => ({ start: (total * i) / 3, end: (total * (i + 1)) / 3 }))
  // Ruler marks every 2 s (every 5 s past 15 s), so a long cut still fits six labels or so.
  const step = total > 15 ? 5 : 2
  const marks = Array.from({ length: Math.floor(total / step) + 1 }, (_, i) => i * step)
  return (
    <span className="edp-tl" aria-hidden="true">
      <span className="edp-ruler">
        {marks.map((m) => <span key={m} style={{ left: `${(m / total) * 100}%` }}>{`0:${String(m).padStart(2, '0')}`}</span>)}
      </span>
      <span className="edp-track edp-video">
        {lanes.segs.map((s) => (
          <span className="edp-clip" key={s.key} style={{ flexGrow: s.length }}>
            <b>{s.label}</b>
            {/* A long clip repeats its frame, as a timeline does, about one frame per 1.1 s. */}
            <i>
              {Array.from({ length: Math.max(1, Math.round(s.length / 1.1)) }, (_, k) =>
                s.video ? <video key={k} src={s.video} preload="metadata" muted playsInline tabIndex={-1} /> : s.image ? <img key={k} src={s.image} alt="" /> : null)}
            </i>
          </span>
        ))}
      </span>
      <span className="edp-track edp-cap">
        {captions.map((c, i) => (
          <span key={i} style={{ left: `calc(${(c.start / total) * 100}% + 1px)`, width: `calc(${((c.end - c.start) / total) * 100}% - 2px)` }} />
        ))}
      </span>
      <span className="edp-track edp-music">
        <svg viewBox="0 0 200 14" preserveAspectRatio="none">
          <path d="M0 7 L4 4 L8 9 L12 3 L16 10 L20 5 L24 8 L28 2 L32 11 L36 5 L40 9 L44 4 L48 10 L52 3 L56 8 L60 5 L64 11 L68 4 L72 9 L76 2 L80 10 L84 6 L88 8 L92 3 L96 11 L100 5 L104 9 L108 4 L112 10 L116 3 L120 8 L124 6 L128 11 L132 4 L136 9 L140 2 L144 10 L148 5 L152 8 L156 3 L160 11 L164 5 L168 9 L172 4 L176 10 L180 3 L184 8 L188 6 L192 10 L196 4 L200 7 L200 14 L0 14Z" />
        </svg>
      </span>
      <span className="edp-head" />
    </span>
  )
}
