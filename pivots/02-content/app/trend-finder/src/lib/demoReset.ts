// Demo rehearsal reset (7 Dec 2026): bin/demo-reset.sh stamps the server (backend/server.py demo_reset). A page
// holding copies from before that stamp would show, or save back, the plan the reset removed, so on load and when
// the tab comes back it clears its stored copies and reloads. Off on servers without the reset (resetAt null).
const KEY = 'remake.demo-reset-at'

async function serverStamp(): Promise<number | null> {
  try {
    const r = await fetch('/api/demo/stamp')
    if (!r.ok) return null
    return (await r.json())?.resetAt ?? null
  } catch {
    return null
  }
}

// True when the page is about to reload with cleared storage.
export async function applyDemoReset(): Promise<boolean> {
  if (new URLSearchParams(window.location.search).has('guided')) return false
  const at = await serverStamp()
  if (at === null || localStorage.getItem(KEY) === String(at)) return false
  localStorage.clear()
  sessionStorage.clear()
  localStorage.setItem(KEY, String(at))
  window.location.reload()
  return true
}

export function watchDemoReset() {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void applyDemoReset()
  })
}
