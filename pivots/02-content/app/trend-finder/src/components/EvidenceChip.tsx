import type { Video } from '../types'
import { BASELINE_PLATFORMS, COPY, evidenceOf, plainLine, type Cohort } from '../lib/evidence'

// One plain evidence line under a recommendation (the evidence pill, e.g. "Not much data yet", was removed 1 Dec 2026). Platforms with no baseline details say so instead.
export function EvidenceChip({ video, cohort, compact }: { video: Video; cohort?: Cohort; compact?: boolean }) {
  if (!video.live) return null
  const evidence = evidenceOf(video, cohort)
  if (!evidence) {
    return BASELINE_PLATFORMS.includes(video.platform) ? null : <span className="evidence-line">{COPY.noPlatform}</span>
  }
  return (
    <span className={`evidence${compact ? ' evidence-compact' : ''}`}>
      <span className="evidence-line">{plainLine(video, cohort)}</span>
    </span>
  )
}
