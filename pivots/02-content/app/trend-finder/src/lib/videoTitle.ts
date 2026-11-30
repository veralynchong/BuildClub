// A caption line made fit to show as a title: no #hashtags, no @mentions or "ib: @account" credits, single spaces.
// Applied at display time, so videos saved earlier show a clean title too; the stored hook is left as read.
// Also drops the "Cached 2 Nov 2026 · " prefix that prepared demo search results carry.
// Falls back to the line as given when nothing would be left.
export function videoTitle(line: string): string {
  const clean = line
    .replace(/^\s*Cached \d{1,2} \w+ \d{4} · /, '')
    .replace(/\b(?:ib|inspo|cr|credit|via)\s*:?\s*@\S+/gi, '')
    .replace(/[#@]\S+/g, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s|·:–-]+|[\s|·:–-]+$/g, '')
  return clean || line.trim()
}

export const isUrlOnly = (line: string): boolean => /^(?:https?:\/\/|www\.)\S+$/i.test(line.trim())

const PLATFORM_NAME: Record<string, string> = { tiktok: 'TikTok', instagram: 'Instagram', youtube: 'YouTube', reddit: 'Reddit' }

// A link-added video has the pasted URL as its hook until someone writes one. A raw URL is a poor title, so
// show the caption when the breakdown found one, else "@author · date" (the author from the TikTok link or the
// handle; "<Platform> video" when neither names a person). Applied at display time, so old rows are fixed too.
export function videoDisplayTitle(v: {
  hook: string
  handle?: string
  platform?: string
  url?: string
  caption?: string
  fetchedAt?: number
}): string {
  if (!isUrlOnly(v.hook)) return videoTitle(v.hook)
  const caption = v.caption?.trim() ? videoTitle(v.caption.split('\n')[0]) : ''
  if (caption && !isUrlOnly(caption)) return caption
  const fromUrl = /tiktok\.com\/@([^/?#]+)/i.exec(v.url ?? v.hook)?.[1]
  const handle = (fromUrl ?? v.handle ?? '').replace(/^@/, '')
  // The handle of a link without an account is the site's host name (has a dot, is not a person).
  const author = handle && (fromUrl || !/\./.test(handle)) ? `@${handle}` : `${PLATFORM_NAME[v.platform ?? ''] ?? 'Video'} video`
  const date = v.fetchedAt ? new Date(v.fetchedAt).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' }) : ''
  return date ? `${author} · ${date}` : author
}
