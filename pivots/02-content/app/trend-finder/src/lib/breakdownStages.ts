// The shot-list breakdown reports one free-text step at a time (backend/analyze.py). This maps that text onto
// four stages for the plan's checklist. Unknown or empty text (the "waiting" state, the guided demo's prepared
// mock) counts as the first stage, so the list never shows nothing working.
export const BREAKDOWN_STAGES = ['download', 'shots', 'transcribe', 'breakdown'] as const
export type BreakdownStage = (typeof BREAKDOWN_STAGES)[number]
export type StageState = 'done' | 'working' | 'pending'

const PATTERNS: Array<[BreakdownStage, RegExp]> = [
  ['download', /download|loading|fetch/i],
  ['transcribe', /speech|transcri/i],
  ['shots', /shots?\b/i],
  ['breakdown', /explaining|why it works|breakdown|analys/i],
]

export function stageOfStep(step: string): BreakdownStage {
  return PATTERNS.find(([, re]) => re.test(step))?.[0] ?? 'download'
}

// Done stages ticked, the current one working, the rest pending.
export function stageStates(step: string): Array<{ stage: BreakdownStage; state: StageState }> {
  const at = BREAKDOWN_STAGES.indexOf(stageOfStep(step))
  return BREAKDOWN_STAGES.map((stage, i) => ({ stage, state: i < at ? 'done' : i === at ? 'working' : 'pending' }))
}
