import { sampleResearchSlots } from '../../data/sampleResearch.ts'
import type { ResearchEntry, ResearchSlot } from '../research.ts'
import { GUIDED_IDS } from './contracts.ts'

export function preparedResearchProjects(local: Storage, rows: ResearchEntry[], slots: ResearchSlot[]) {
  const nativeSlots = sampleResearchSlots.filter(slot => slot.clientId === 'evergreen')
  const slotIds = new Map(nativeSlots.map(slot => [slot.id, slot.number === 1 ? GUIDED_IDS.slotId : `${GUIDED_IDS.clientId}-slot-${slot.number}`]))
  const extraSlots = nativeSlots.filter(slot => slot.number !== 1).map(slot => ({ ...slot, id: slotIds.get(slot.id)!, clientId: GUIDED_IDS.clientId }))
  // Videos 2 and 3 start empty in the guided demo (1 Dec 2026): only their slots are added, not the sample references.
  const extraRows: ResearchEntry[] = []
  const marker = 'prepared-projects.v1'
  if (!local.getItem(marker)) {
    for (const [key, additions] of [['trend-finder.research.v4', extraRows], ['trend-finder.research-slots.v2', extraSlots]] as const) {
      const raw = local.getItem(key)
      if (raw) {
        try {
          const saved = JSON.parse(raw) as { id: string; clientId?: string; videoId?: string }[]
          if (Array.isArray(saved)) local.setItem(key, JSON.stringify([...saved, ...additions.filter(item => !saved.some(old => old.id === item.id || 'videoId' in item && old.clientId === item.clientId && old.videoId === item.videoId))]))
        } catch { /* The native store owns malformed-data recovery. */ }
      }
    }
    local.setItem(marker, 'true')
  }
  // Video 1 (the tofu slot) takes the sample Video 1's due date when it has none, so all three show a date (1 Dec 2026).
  const firstDue = nativeSlots.find(slot => slot.number === 1)?.dueDate
  const ownSlots = slots.map(slot => slot.id === GUIDED_IDS.slotId && !slot.dueDate && firstDue ? { ...slot, dueDate: firstDue } : slot)
  return { rows: [...rows, ...extraRows], slots: [...ownSlots, ...extraSlots] }
}
