// Demo pacing (7 Dec 2026): the demo client's search and storyboard come from saved results and would appear at
// once, which looks fake on stage. For this client only, they take the time a live run would and say each step.
const PACED_CLIENTS = new Set(['golden-hour-kitchen'])

export const paced = (clientId?: string | null): boolean => !!clientId && PACED_CLIENTS.has(clientId)

export const wait = (ms: number): Promise<void> => new Promise((resolve) => window.setTimeout(resolve, ms))

// Each plan's storyboard plays its frames in once per page load; opening it again shows them straight away.
const playedIn = new Set<string>()
export const firstStoryboardVisit = (planId: string): boolean => {
  if (playedIn.has(planId)) return false
  playedIn.add(planId)
  return true
}
