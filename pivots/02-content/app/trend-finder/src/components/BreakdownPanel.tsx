import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import type { Client, Format, IdeaStatus, Video } from '../types'
import {
  compact,
  hasDate,
  headline,
  scoreLine,
  shareSaveRate,
  viewsPerDay,
} from '../lib/metrics'
import { agoDays, beatUsual, timesNumber, viewsLabel } from './find/words'
import { t } from '../lib/i18n'
import { useCountUp } from '../lib/motion'
import { Thumb } from './Thumb'
import { useManagerName } from '../lib/appContext'
import { type Cohort } from '../lib/evidence'

interface Props {
  localPlayback?: string
  unknownMetrics?: boolean
  video: Video
  format: Format
  // The accounts using this video's pattern in this search; the follow list reads the same rows.
  cohort?: Cohort
  // Sample mode only: videos in this video's hand-written format (the old count).
  formatAccounts: number
  client: Client
  // Where this video's plan stands for the client, if it has one.
  status?: IdeaStatus
  // In the client's Research sheet.
  inResearch?: boolean
  onClose: () => void
  // Save to the client's Research, or take it off again (only while it has no plan).
  onSave: () => void
  // Opens the video's plan.
  onPlan: () => void
  // Makes this video's plan and opens it (the same action as "Plan shots" on a saved idea).
  onPlanNow: () => void
  // Goes to the Research tab (left out when the drawer is open on Research itself).
  onGoResearch?: () => void
  // Run the AI breakdown again (live videos whose saved breakdown lacks newer fields).
  onReanalyse: () => void
  // Set while it runs (step) or after it failed.
  reanalysis: { step: string; failed: boolean } | null
}

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false

export function BreakdownPanel({ localPlayback, unknownMetrics, video, cohort, formatAccounts: sampleAccounts, client, status, inResearch, onClose, onSave, onPlan, onPlanNow, onGoResearch }: Props) {
  const manager = useManagerName()
  // Play the slide-out before App unmounts the panel (skipped under reduced motion).
  const [closing, setClosing] = useState(false)
  const close = useCallback(() => {
    if (reducedMotion()) onClose()
    else setClosing(true)
  }, [onClose])

  // Focus: start on Close, keep Tab inside the dialog, hand focus back to the opener on unmount.
  const dialogRef = useRef<HTMLElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    closeRef.current?.focus({ preventScroll: true })
    return () => {
      if (opener?.isConnected) opener.focus({ preventScroll: true })
    }
  }, [])

  const trapTab = (e: ReactKeyboardEvent) => {
    if (e.key !== 'Tab' || !dialogRef.current) return
    const items = [
      ...dialogRef.current.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ),
    ].filter((el) => el.getClientRects().length > 0)
    if (!items.length) return
    const first = items[0]
    const last = items[items.length - 1]
    const active = document.activeElement
    if (e.shiftKey && (active === first || !dialogRef.current.contains(active))) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && (active === last || !dialogRef.current.contains(active))) {
      e.preventDefault()
      first.focus()
    }
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [close])

  // Safety net in case the close animation never reports back.
  useEffect(() => {
    if (!closing) return
    const timer = window.setTimeout(onClose, 400)
    return () => window.clearTimeout(timer)
  }, [closing, onClose])

  const head = headline(video)
  // Count up once when the panel opens (final value straight away under reduced motion).
  const shownScore = useCountUp(head?.multiple ?? 0)
  const shownViews = useCountUp(video.views)
  const formatAccounts = video.live ? (cohort?.accounts ?? 1) : sampleAccounts
  // The numbers are the point of this panel, so they get their own row of cards.
  const stats = [
    {
      label: video.platform === 'reddit' ? t('find.bd.upvotes') : t('find.bd.views'),
      value: unknownMetrics ? '—' : compact(shownViews),
      note:
        video.comments !== undefined
          ? t('find.tile.comments', { count: compact(video.comments) })
          : video.followers
            ? t('find.bd.followersNote', { count: compact(video.followers) })
            : t('find.bd.noFollowers'),
    },
    // Reddit and YouTube search results have no shares or saves to show.
    ...(video.platform === 'reddit' || video.platform === 'youtube'
      ? []
      : [
          {
            label: t('find.bd.sharesSaves'),
            value: unknownMetrics ? '—' : `${shareSaveRate(video).toFixed(1)}`,
            unit: t('find.bd.per100'),
            note: video.saves === null ? t('find.bd.igHides') : t('find.bd.sharesSavesNote', { shares: compact(video.shares), saves: compact(video.saves) }),
          },
        ]),
    hasDate(video)
      ? { label: t('find.bd.growth'), value: compact(viewsPerDay(video)), unit: t('find.bd.aDay', { word: viewsLabel(video) }), note: t('find.bd.posted', { when: agoDays(video.daysAgo) }) }
      : { label: t('find.bd.growth'), value: '–', unit: '', note: t('find.bd.dateUnknown') },
    {
      label: t('find.bd.accounts'),
      value: String(formatAccounts),
      unit: formatAccounts === 1 ? t('find.bd.account') : t('find.bd.accountsUnit'),
      note: formatAccounts >= 3 ? t('find.bd.enough') : t('find.bd.tooFew'),
    },
  ]

  return (
    <div
      className={`drawer-wrap${closing ? ' is-closing' : ''}`}
      onClick={close}
      onAnimationEnd={(e) => {
        if (closing && e.target === e.currentTarget) onClose()
      }}
    >
      <aside
        className="drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="drawer-title"
        ref={dialogRef}
        onKeyDown={trapTab}
        onClick={(e) => e.stopPropagation()}
      >
        <header className="drawer-head">
          <div>
            <h2 id="drawer-title">{video.hook}</h2>
          </div>
          <button ref={closeRef} className="icon-btn" onClick={close} aria-label={t('find.bd.close')}>
            ✕
          </button>
        </header>

        <div className="drawer-body">
          <div className="drawer-video">
            {localPlayback ? <video src={localPlayback} controls playsInline preload="metadata" aria-label="Prepared reference video" style={{ width: '100%', height: '100%', objectFit: 'contain' }} /> : <Thumb video={video} large />}
          </div>

          <section className="stats" aria-label={t('find.bd.numbers')}>
            {head ? (
              <div className="stat-card stat-score">
                <div className="stat-score-row">
                  <span className="stat-big">{timesNumber(shownScore)}×</span>
                </div>
                <span className="stat-note">{beatUsual(video)}</span>
                <span className="stat-compare">
                  {compact(head.base)} → <strong>{compact(shownViews)}</strong>
                </span>
              </div>
            ) : (
              <div className="stat-card stat-score">
                <span className="stat-big">–</span>
                <span className="stat-note">{scoreLine(video)}</span>
              </div>
            )}
            {stats.map((m) => (
              <div key={m.label} className="stat-card">
                <span className="stat-label">{m.label}</span>
                <span className="stat-value">
                  {m.value}
                  {m.unit && <span className="stat-unit"> {m.unit}</span>}
                </span>
                <span className="stat-note">{m.note}</span>
              </div>
            ))}
          </section>
        </div>

        <footer className="drawer-foot">
          {!status && !inResearch && (
            <button className="btn btn-ghost" onClick={onSave}>
              {t('find.saveFor', { client: client.name })}
            </button>
          )}
          {!status && inResearch && (
            <>
              <button className="btn btn-ghost" aria-pressed="true" onClick={onSave}>
                {t('find.savedMark')}
              </button>
              {onGoResearch && (
                <button className="btn btn-ghost" onClick={onGoResearch}>
                  {t('find.openResearch')}
                </button>
              )}
            </>
          )}
          {!status && (
            <button className="btn btn-primary" onClick={onPlanNow}>
              {t('plan.common.planVideo')}
            </button>
          )}
          {status && (
            <button className="btn btn-primary" onClick={onPlan}>
              {status === 'waiting'
                ? t('find.planWaiting', { manager })
                : status === 'approved'
                  ? t('find.planApproved')
                  : status === 'saved'
                    ? t('find.planPlanning')
                    : t('find.planSentBack')}
            </button>
          )}
        </footer>
      </aside>
    </div>
  )
}
