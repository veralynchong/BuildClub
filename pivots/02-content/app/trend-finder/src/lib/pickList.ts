// Pure parts of the plan choosers (sidebar Canvas / Storyboard / Video edit pick lists).

// "Nov 13" from "2026-11-13"; empty when the date is missing or not a date, so no "Due Invalid Date" is shown.
export function dueText(iso: string | undefined, lang: string): string {
  const d = new Date(`${iso ?? ''}T00:00`)
  if (!iso || Number.isNaN(d.getTime())) return ''
  return d.toLocaleDateString(lang === 'zh-Hant' ? 'zh-TW' : 'en-US', { month: 'short', day: 'numeric' })
}

// Each plan once, in order, even if the list holds the same plan id twice.
export function uniqueById<T extends { id: string }>(items: T[]): T[] {
  const seen = new Set<string>()
  return items.filter((x) => (seen.has(x.id) ? false : (seen.add(x.id), true)))
}
