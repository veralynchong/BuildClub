import { t } from '../lib/i18n'
import '../styles/live-loading.css'

// Live searches run a real scrape per platform, which usually takes 20–60 seconds (cached repeats are instant).
// `title` names the platforms, or the step when a pasted link or screenshot is being read.
// Searches run in the background, so this is a card on the page, not a blocking overlay.
// 1 Dec 2026: the pixel play mark, the two steps and the seconds were replaced by a "Remake…" wordmark whose letters
// bob in a wave while three blue dots pulse (option A).
const WORD = 'Remake'

export function LiveLoading({ query, title }: { query: string; title?: string; startedAt: number }) {
  // The wordmark's dots already say "in progress", so the line under it drops its own trailing "…".
  const line = (title ?? t('find.loading.title', { query })).replace(/…$/, '')
  return (
    <div className="search-inline" role="status" aria-live="polite">
      <div className="reading reading-inline rk-load">
        <p className="rk-load-word" aria-hidden="true">
          {[...WORD].map((ch, i) => <span key={i} style={{ ['--i' as string]: i }}>{ch}</span>)}
          {[0, 1, 2].map((i) => <span key={`d${i}`} className="rk-load-dot" style={{ ['--i' as string]: i }}>.</span>)}
        </p>
        <strong className="rk-load-q">{line}</strong>
        <p className="rk-load-foot">
          {t('find.loading.time')}
          <br />
          {t('find.bg.inline')}
        </p>
      </div>
    </div>
  )
}
