import { useEffect, useState } from 'react'
import type { GridCell } from '../../lib/shotGrid'
import { generatingElapsed, shotMidSecond } from '../../lib/shotGrid'
import { t } from '../../lib/i18n'
import { ShotPrompt } from './ShotPrompt'

export interface GridCardProps {
  // Demo pacing: this frame is still "being made" (the storyboard plays its frames in one by one).
  makingIn?: boolean
  cell: GridCell
  referenceCover?: string
  // The plan's id, to fetch the reference video's frame at this shot's time (falls back to the cover).
  ideaId?: string | null
  selected: boolean
  readOnly: boolean
  price: string
  busy: boolean
  onSelect: () => void
  onRefine: (anchor: DOMRect) => void
  onRegenerate: () => void
  onStep: (dir: -1 | 1) => void
  // Prompt to edit this shot, and its versions from prompt edits (v1 is the shot before any edit).
  onAsk: (prompt: string) => Promise<void>
  shotVersion: { at: number; total: number }
  onShotStep: (dir: -1 | 1) => void
}

export function GridCard({ makingIn = false, cell, referenceCover, ideaId, selected, readOnly, price, busy, onSelect, onRefine, onRegenerate, onStep, onAsk, shotVersion, onShotStep }: GridCardProps) {
  // A typed change is being answered; it may bring a new frame (the demo's rehearsed edit), so the frame says so too.
  // After a moment the label moves on from reading the request to making the frame, as a live edit does.
  const [asking, setAsking] = useState<'reading' | 'making' | null>(null)
  const ask = async (prompt: string) => {
    setAsking('reading')
    const timer = window.setTimeout(() => setAsking((a) => (a ? 'making' : a)), 1500)
    try { await onAsk(prompt) } finally { window.clearTimeout(timer); setAsking(null) }
  }
  const { shot, index, versions, shown, pending, failed, changed } = cell
  const done = versions.filter((v) => v.status === 'done')
  const at = shown ? done.findIndex((v) => v.id === shown.id) + 1 : 0
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!pending) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [pending])
  const wait = pending ? generatingElapsed(pending.createdAt, now) : null
  const mid = shotMidSecond(shot.time)
  const frameUrl = ideaId && mid !== null ? `/api/ideas/${encodeURIComponent(ideaId)}/reference-frame?t=${mid}` : undefined
  const [frameFailed, setFrameFailed] = useState(false)
  const reference = frameUrl && !frameFailed ? frameUrl : referenceCover
  return (
    <div className={`sg-card${selected ? ' sg-sel' : ''}`}>
      <div className="sg-frame" onClick={onSelect}>
        {makingIn ? <span className="sg-empty">{t('grid.generating')}</span> : shown?.url ? <img src={shown.url} alt="" loading="lazy" /> : (
          <>
            {reference && <img className="sg-ref" src={reference} alt="" loading="lazy" onError={() => setFrameFailed(true)} />}
            <span className="sg-empty">{reference ? t('grid.noFrameRef') : t('grid.noFrame')}</span>
          </>
        )}
        <span className="sg-badge sg-n">{index + 1}</span>
        <span className="sg-badge sg-t">{shot.time}</span>
        {asking && !pending ? <span className="sg-status">{asking === 'making' ? t('grid.generating') : t('grid.ask.busy')}</span>
          : pending && wait ? <span className="sg-status">{t('grid.generatingFor', { s: wait.sec })}{wait.slow && <small>{t('grid.generatingSlow')}</small>}</span>
          : failed ? <span className="sg-status sg-warn">{failed.error || t('grid.failed')}</span>
          : changed ? <span className="sg-status sg-warn">{t('grid.changed')}</span> : null}
      </div>
      <div className="sg-ver">
        {/* Versions: the frame's generated images when it has any, otherwise the shot's versions from prompt edits. */}
        {done.length > 0 ? (
          <span className="sg-step">
            <button type="button" aria-label={t('grid.prev')} disabled={at <= 1} onClick={() => onStep(-1)}>‹</button>
            {`v${at} / ${done.length}`}
            <button type="button" aria-label={t('grid.nextVersion')} disabled={at === 0 || at >= done.length} onClick={() => onStep(1)}>›</button>
          </span>
        ) : (
          <span className="sg-step">
            <button type="button" aria-label={t('grid.prev')} disabled={shotVersion.at <= 1} onClick={() => onShotStep(-1)}>‹</button>
            {`v${shotVersion.at} / ${shotVersion.total}`}
            <button type="button" aria-label={t('grid.nextVersion')} disabled={shotVersion.at >= shotVersion.total} onClick={() => onShotStep(1)}>›</button>
          </span>
        )}
        {/* "New version…" and "Regenerate" are back (6 Dec 2026): a frame can be made or remade with AI, one at a time. */}
        <span className="sg-act">
          <button type="button" data-refine={index} disabled={readOnly || !cell.nodeId} onClick={(e) => { e.stopPropagation(); onRefine(e.currentTarget.closest('.sg-card')!.querySelector('.sg-frame')!.getBoundingClientRect()) }}>{t('grid.refine')}</button>
          <button type="button" disabled={readOnly || !cell.nodeId || !!pending || busy || !price} title={price ? t('grid.regenerateCost', { price }) : t('grid.noModel')} onClick={(e) => { e.stopPropagation(); onRegenerate() }}>{price ? t('grid.regenerate') : t('grid.regenerateOff')}</button>
        </span>
      </div>
      {/* Only the action shows under the frame; the line and camera tags were removed (1 Dec 2026). */}
      <div className="sg-fld"><label>{t('grid.show.action')}</label><p>{shot.shot}</p></div>
      {/* Prompt edits change the plan's text only, so they work before approval too; images stay approval-only. */}
      <ShotPrompt n={index + 1} disabled={false} onAsk={ask} />
    </div>
  )
}
