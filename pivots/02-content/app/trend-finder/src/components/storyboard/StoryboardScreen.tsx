import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CanvasContext } from '../../lib/canvas/resource'
import type { Budget, CanvasState, GenModel } from '../../lib/canvas/types'
import { getBudget, getCanvas, getModels, NoShots } from '../../lib/canvas/api'
import { priceLabel, priceOf } from '../../lib/canvas/graph'
import { gridCells, gridGate, modelFor, patchShot, type GridCell } from '../../lib/shotGrid'
import type { Shot } from '../../types'
import { ff } from '../../lib/strings/freeform'
import { t } from '../../lib/i18n'
import { GridCard } from './GridCard'
import { askShotEdit } from '../../lib/shotPrompt'
import { applyLegacyFrames } from '../../lib/canvas/legacy'
import { firstStoryboardVisit, paced } from '../../lib/demoPace'
import { RefinePopover } from './RefinePopover'
import { useGridActions } from './useGridActions'
import '../../styles/storyboard-grid.css'

interface Props {
  context: CanvasContext
  onShotsChange: (shots: Shot[]) => void
  // The old node canvas; left out in the beta, which keeps only the storyboard and the editor.
  onOpenCanvas?: () => void
  onOpenEditor: () => void
  // Moves the plan to approved; absent when this person cannot approve.
  onApprove?: () => void
  onBack: () => void
  // Where Back goes, when not the Plans board (e.g. the Storyboard tab's plan picker).
  backLabel?: string
  // The reference video's cover, shown dimmed in shots that have no frame yet.
  referenceCover?: string
}

// Four frames a row; the per-row and Show filters were removed (1 Dec 2026).
const COLS = 4

export default function StoryboardScreen({ context, onShotsChange, onOpenCanvas, onOpenEditor, onApprove, onBack, backLabel, referenceCover }: Props) {
  const [state, setState] = useState<CanvasState | null>(null)
  const [models, setModels] = useState<GenModel[]>([])
  const [, setBudget] = useState<Budget | null>(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [selected, setSelected] = useState<number | null>(null)
  // Each shot's versions from prompt edits (v1 is the shot as it was), by shot index, and which one is showing.
  // Kept for this visit only; the showing version is what the plan saves.
  const [versions, setVersions] = useState<Record<number, { list: Shot[]; at: number }>>({})
  const [refine, setRefine] = useState<{ index: number; anchor: DOMRect } | null>(null)
  const { resource, readOnly } = context
  const gate = gridGate(readOnly, !!onApprove)

  useEffect(() => {
    let cancelled = false
    let retry: ReturnType<typeof setTimeout> | undefined
    setState(null)
    setError('')
    // Models and budget only feed the price label and budget line, so their failure never blocks the grid.
    Promise.all([getCanvas(resource), getModels().catch(() => []), getBudget().catch(() => null)]).then(
      ([s, m, b]) => { if (!cancelled) { setState(s); setModels(m); setBudget(b) } },
      (e) => {
        if (cancelled) return
        // No shots yet: the AI breakdown is making them (about a minute). Say so and try again until they are saved.
        if (e instanceof NoShots) {
          setError(t('shell.breakdown.progress', { step: t('shell.breakdown.waiting') }))
          retry = setTimeout(() => setAttempt((a) => a + 1), 4000)
        } else setError(String(e.message))
      },
    )
    return () => { cancelled = true; clearTimeout(retry) }
  }, [resource, attempt])

  // Demo client, first visit: the frames come in one by one as if they were being made (lib/demoPace.ts).
  const [playedIn, setPlayedIn] = useState(Infinity)
  const loaded = !!state
  useEffect(() => {
    if (!loaded || resource.kind !== 'legacy-plan' || !paced(context.clientId) || !firstStoryboardVisit(resource.id)) return
    setPlayedIn(0)
    const timer = window.setInterval(() => setPlayedIn((n) => n + 1), 1000)
    return () => { window.clearInterval(timer); setPlayedIn(Infinity) }
  }, [loaded, resource, context.clientId])

  const actions = useGridActions({ resource, state, setState, shots: context.shots, onShotsChange, setBudget })
  const cells = useMemo(() => (state ? gridCells(state.doc, context.shots, state.generations) : []), [state, context.shots])
  const refineAt = useRef<number | null>(null)
  refineAt.current = refine?.index ?? null
  // Closing returns focus to the card's Refine button, except for a click elsewhere (that click moves focus itself).
  const closeRefine = useCallback((returnFocus = true) => {
    const at = refineAt.current
    setRefine(null)
    if (returnFocus && at !== null) requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-refine="${at}"]`)?.focus())
  }, [])

  if (!state) {
    return (
      <section className="sg-loading">
        <button className="btn btn-ghost btn-sm" onClick={onBack}>← {t('grid.back')}</button>
        {error
          ? <div role="alert">{error} <button className="btn btn-ghost btn-sm" onClick={() => setAttempt((a) => a + 1)}>{ff('reload')}</button></div>
          : <p>{t('canvas.loading')}</p>}
      </section>
    )
  }

  const modelOf = (cell: GridCell): GenModel | undefined => modelFor(models, state.doc.nodes.find((n) => n.id === cell.nodeId)?.data.model)
  const priceFor = (cell: GridCell): string => {
    const model = modelOf(cell)
    if (!model) return ''
    const quoted = actions.quotedUsd(cell.nodeId, model)
    return quoted === undefined ? priceLabel(model, undefined) : t('canvas.gen.cost', { usd: quoted.toFixed(2) })
  }
  const images = models.filter((m) => m.kind === 'image' && m.available)
  const refining = refine ? cells.find((c) => c.index === refine.index) : undefined
  const modelNote = (cell: GridCell): string => {
    const model = modelOf(cell)
    if (!model) return ''
    const usd = images.map((m) => priceOf(m, undefined))
    const lo = Math.min(...usd), hi = Math.max(...usd)
    return t('grid.model', { name: model.label, range: lo === hi ? `US$${lo.toFixed(2)}` : `US$${lo.toFixed(2)}–${hi.toFixed(2)}` })
  }
  const regenerate = (cell: GridCell, fromPopover = false) => {
    const model = modelOf(cell)
    if (model) void actions.regenerate(cell, model, actions.quotedUsd(cell.nodeId, model) ?? priceOf(model, undefined), fromPopover)
  }
  const ideaId = resource.kind === 'legacy-plan' ? resource.id : null
  const ask = async (index: number, prompt: string) => {
    if (!ideaId) throw new Error(t('grid.ask.unavailable'))
    const old = context.shots[index]
    const { frame, ...fields } = await askShotEdit(ideaId, index, prompt, old)
    const next = { ...old, ...fields }
    setVersions((v) => {
      const list = v[index] ? v[index].list.slice(0, v[index].at + 1) : [old]
      return { ...v, [index]: { list: [...list, next], at: list.length } }
    })
    const shots = context.shots.map((s, i) => (i === index ? next : s))
    if (!frame) return onShotsChange(shots)
    // The answer came with a new frame: show it, and keep the plan's frame images in step.
    const fresh = await getCanvas(resource)
    setState(fresh)
    onShotsChange(applyLegacyFrames(fresh.doc, shots, fresh.generations))
  }
  const stepVersion = (index: number, dir: -1 | 1) => {
    const v = versions[index]
    const at = v ? v.at + dir : -1
    if (!v || at < 0 || at >= v.list.length) return
    setVersions((all) => ({ ...all, [index]: { ...v, at } }))
    onShotsChange(context.shots.map((s, i) => (i === index ? v.list[at] : s)))
  }

  return (
    <section className="sg">
      <header className="sg-top">
        {/* Back as a small text link above the title, like the plan page (1 Dec 2026). */}
        <div className="sg-back-row"><button type="button" className="link-btn sg-back" onClick={onBack}>← {backLabel ?? t('grid.back')}</button></div>
        <h1>{context.title}</h1>
        <div className="sg-bar">
          {/* "Budget left" and "Generate all frames" were removed (1 Dec 2026). */}
          {onOpenCanvas && <button className="btn btn-ghost btn-sm" onClick={onOpenCanvas}>{t('grid.canvas')}</button>}
          <button className="btn btn-primary btn-sm" disabled={!gate.next} onClick={onOpenEditor}>{t('grid.next')}</button>
        </div>
      </header>
      {/* The approve bar and the Storyboard / Shot list switch were removed (1 Dec 2026): the page is the grid only. */}
      {actions.note && <p className="sg-note" role="alert">{actions.note} <button className="btn btn-ghost btn-sm" onClick={actions.clearNote}>{t('grid.close')}</button></p>}
        <div className="sg-grid" style={{ ['--n' as string]: COLS }}>
          {cells.map((cell, at) => (
            <GridCard
              makingIn={at >= playedIn}
              key={cell.shot.id ?? cell.index}
              cell={cell}
              referenceCover={referenceCover}
              ideaId={resource.kind === 'legacy-plan' ? resource.id : null}
              selected={selected === cell.index}
              readOnly={readOnly}
              price={priceFor(cell)}
              busy={actions.busy(cell.nodeId)}
              onSelect={() => setSelected(cell.index)}
              onRefine={(anchor) => { setSelected(cell.index); setRefine({ index: cell.index, anchor }) }}
              onRegenerate={() => regenerate(cell)}
              onStep={(dir) => void actions.step(cell, dir)}
              onAsk={(prompt) => ask(cell.index, prompt)}
              shotVersion={{ at: (versions[cell.index]?.at ?? 0) + 1, total: versions[cell.index]?.list.length ?? 1 }}
              onShotStep={(dir) => stepVersion(cell.index, dir)}
            />
          ))}
        </div>
      {refining && refine && (
        <RefinePopover
          key={refining.shot.id ?? refining.index}
          cell={refining}
          anchor={refine.anchor}
          readOnly={readOnly}
          price={priceFor(refining)}
          busy={actions.busy(refining.nodeId)}
          modelNote={modelNote(refining)}
          onPrompt={(p) => { if (refining.nodeId) void actions.prompt(refining.nodeId, p) }}
          onFields={(patch) => onShotsChange(patchShot(context.shots, refining.index, patch))}
          onRegenerate={(prompt, own) => { regenerate({ ...refining, prompt, auto: !own }, true); closeRefine() }}
          onClose={closeRefine}
        />
      )}
    </section>
  )
}
