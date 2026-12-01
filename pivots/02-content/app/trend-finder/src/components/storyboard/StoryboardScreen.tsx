import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CanvasContext } from '../../lib/canvas/resource'
import type { Budget, CanvasState, GenModel } from '../../lib/canvas/types'
import { getBudget, getCanvas, getModels } from '../../lib/canvas/api'
import { budgetLeft, priceLabel, priceOf } from '../../lib/canvas/graph'
import { gridCells, gridGate, modelFor, patchShot, shotListRows, type GridCell } from '../../lib/shotGrid'
import type { Shot } from '../../types'
import { ff } from '../../lib/strings/freeform'
import { t } from '../../lib/i18n'
import { GridCard } from './GridCard'
import { ShotListTable } from './ShotListTable'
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
  // The reference video's cover, shown dimmed in shots that have no frame yet.
  referenceCover?: string
}

const COLS_KEY = 'remake.storyboard.cols'
const COLS = [3, 4, 6] as const
type Cols = (typeof COLS)[number]

function readCols(): Cols {
  try {
    const n = Number(localStorage.getItem(COLS_KEY))
    return COLS.find((c) => c === n) ?? 4
  } catch {
    return 4
  }
}

function saveCols(n: Cols): void {
  try {
    localStorage.setItem(COLS_KEY, String(n))
  } catch {
    /* blocked storage: the choice just won't persist */
  }
}

export default function StoryboardScreen({ context, onShotsChange, onOpenCanvas, onOpenEditor, onApprove, onBack, referenceCover }: Props) {
  const [state, setState] = useState<CanvasState | null>(null)
  const [models, setModels] = useState<GenModel[]>([])
  const [budget, setBudget] = useState<Budget | null>(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [tab, setTab] = useState<'board' | 'list'>('board')
  const [cols, setCols] = useState<Cols>(readCols)
  const [show, setShow] = useState({ action: true, line: true, camera: true })
  const [selected, setSelected] = useState<number | null>(null)
  const [allBusy, setAllBusy] = useState(false)
  const [refine, setRefine] = useState<{ index: number; anchor: DOMRect } | null>(null)
  const { resource, readOnly } = context
  const gate = gridGate(readOnly, !!onApprove)

  useEffect(() => {
    let cancelled = false
    setState(null)
    setError('')
    // Models and budget only feed the price label and budget line, so their failure never blocks the grid.
    Promise.all([getCanvas(resource), getModels().catch(() => []), getBudget().catch(() => null)]).then(
      ([s, m, b]) => { if (!cancelled) { setState(s); setModels(m); setBudget(b) } },
      (e) => { if (!cancelled) setError(String(e.message)) },
    )
    return () => { cancelled = true }
  }, [resource, attempt])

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

  const left = budgetLeft(budget, 'image')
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
  // Frames still to make: shots with a frame node, no finished image and nothing running. Priced like one Regenerate each.
  const missing = cells.filter((c) => c.nodeId && !c.shown?.url && !c.pending)
  const missingUsd = missing.map((c) => { const m = modelOf(c); return m ? actions.quotedUsd(c.nodeId, m) ?? priceOf(m, undefined) : undefined })
  const allPrice = missing.length > 0 && missingUsd.every((u) => u !== undefined) ? `US$${missingUsd.reduce<number>((a, u) => a + (u ?? 0), 0).toFixed(2)}` : ''
  const generateAll = async () => {
    setAllBusy(true)
    try {
      for (const cell of missing) {
        const model = modelOf(cell)
        if (model) await actions.regenerate(cell, model, actions.quotedUsd(cell.nodeId, model) ?? priceOf(model, undefined))
      }
    } finally {
      setAllBusy(false)
    }
  }
  const toggle = (k: keyof typeof show) => setShow((v) => ({ ...v, [k]: !v[k] }))

  return (
    <section className="sg">
      <header className="sg-top">
        <button className="btn btn-ghost btn-sm" onClick={onBack}>← {t('grid.back')}</button>
        <h1>{context.title}</h1>
        <div className="sg-bar">
          {left !== null && <span className="sg-budget">{t('grid.budget', { usd: left.toFixed(2) })}</span>}
          <button className="btn btn-ghost btn-sm" disabled={readOnly || allBusy || !allPrice} title={allPrice ? t('grid.generateAllTitle', { n: missing.length, price: allPrice }) : t('grid.noModel')} onClick={() => void generateAll()}>{t('grid.generateAll', { price: allPrice || '—' })}</button>
          {onOpenCanvas && <button className="btn btn-ghost btn-sm" onClick={onOpenCanvas}>{t('grid.canvas')}</button>}
          <button className="btn btn-primary btn-sm" disabled={!gate.next} onClick={onOpenEditor}>{t('grid.next')}</button>
        </div>
      </header>
      {gate.notice && (
        <p className="sg-notice" role="status">
          {t('grid.readOnly')}
          {gate.approve && <button className="btn btn-primary btn-sm" onClick={onApprove}>{t('grid.approve')}</button>}
        </p>
      )}
      {actions.note && <p className="sg-note" role="alert">{actions.note} <button className="btn btn-ghost btn-sm" onClick={actions.clearNote}>{t('grid.close')}</button></p>}
      <div className="sg-tools">
        <div className="sg-seg" role="tablist">
          {(['board', 'list'] as const).map((k) => (
            <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{t(k === 'board' ? 'grid.tab.board' : 'grid.tab.list')}</button>
          ))}
        </div>
        <div className="sg-bar">
          <span className="sg-muted">{t('grid.cols')}</span>
          <div className="sg-seg">
            {COLS.map((n) => <button key={n} className={cols === n ? 'on' : ''} aria-pressed={cols === n} onClick={() => { setCols(n); saveCols(n) }}>{n}</button>)}
          </div>
          <span className="sg-muted">{t('grid.show')}</span>
          <div className="sg-seg">
            {(['action', 'line', 'camera'] as const).map((k) => (
              <button key={k} className={show[k] ? 'on' : ''} aria-pressed={show[k]} onClick={() => toggle(k)}>{t(`grid.show.${k}`)}</button>
            ))}
          </div>
        </div>
        <span className="sg-muted">{t('grid.shots', { n: cells.length })}</span>
      </div>
      {tab === 'board' ? (
        <div className="sg-grid" role="tabpanel" style={{ ['--n' as string]: cols }}>
          {cells.map((cell) => (
            <GridCard
              key={cell.shot.id ?? cell.index}
              cell={cell}
              referenceCover={referenceCover}
              ideaId={resource.kind === 'legacy-plan' ? resource.id : null}
              selected={selected === cell.index}
              readOnly={readOnly}
              showAction={show.action}
              showLine={show.line}
              showCamera={show.camera}
              price={priceFor(cell)}
              busy={actions.busy(cell.nodeId)}
              onSelect={() => setSelected(cell.index)}
              onRefine={(anchor) => { setSelected(cell.index); setRefine({ index: cell.index, anchor }) }}
              onRegenerate={() => regenerate(cell)}
              onStep={(dir) => void actions.step(cell, dir)}
            />
          ))}
        </div>
      ) : (
        <ShotListTable
          rows={shotListRows(cells)}
          ideaId={resource.kind === 'legacy-plan' ? resource.id : null}
          status={readOnly ? 'saved' : 'approved'}
          shots={context.shots}
        />
      )}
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
