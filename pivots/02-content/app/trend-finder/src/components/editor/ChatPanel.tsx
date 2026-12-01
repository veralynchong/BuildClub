import { useEffect, useMemo, useRef, useState } from 'react'
import { t } from '../../lib/i18n'
import type { EditProject } from '../../lib/editor/types'
import { chatEdit, getClipSuggestions, getFirstCut, getKeeps, getSpeechCaptions, type AnswerSource } from '../../lib/editor/aiApi'
import { createChatRunner, suggestNext, suggestionOf, type ChatFetchers, type ChatRunner, type Suggestion } from '../../lib/editor/chatRun'
import { Icon } from './icons'

interface Props {
  planId: string | null
  readOnly: boolean
  getProject: () => EditProject | null
  onApply: (next: EditProject, label: string) => boolean
  lastAiLabel: string | null // the undo step on top of the history, when it was an AI change
  onUndo: () => void
  project: EditProject | null // the timeline now; the one next sentence offered above the input follows it
}

type Msg =
  | { id: number; kind: 'user'; text: string }
  | { id: number; kind: 'ai'; text: string; source?: AnswerSource; steps: string[]; lines: string[]; error?: boolean; label?: string; after?: EditProject; reverted?: boolean }

// The rules in the backend read English, so a suggestion always sends its English sentence; only the label follows the language.
const SUGGESTIONS = {
  firstCut: { key: 'editor.chat.suggest.firstCut', say: 'Make the first cut' },
  pauses: { key: 'editor.chat.suggest.pauses', say: 'Remove the pauses' },
  captions: { key: 'editor.chat.suggest.captions', say: 'Add captions' },
  short: { key: 'editor.chat.suggest.short', say: 'Make it under 15 seconds' },
} as const satisfies Record<Suggestion, { key: string; say: string }>
const SUGGEST_DEBOUNCE_MS = 400 // a drag on the timeline changes the project many times a second

const STAGGER_MS = 250 // the "✓" lines of a reply appear one after another, then the result

// The editor's chat: one sentence changes the timeline, and the change can be reverted while it is the last step. A reply shows
// one "✓" line per op that changed the timeline, then the result in one line.
export function ChatPanel({ planId, readOnly, getProject, onApply, lastAiLabel, onUndo, project }: Props) {
  const [msgs, setMsgs] = useState<Msg[]>([])
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const nextId = useRef(1)
  const inputRef = useRef<HTMLInputElement>(null)
  const reverting = useRef(false)
  const mounted = useRef(false)
  const logRef = useRef<HTMLDivElement>(null)
  const justRan = useRef<{ project: EditProject; ops: Suggestion[] } | null>(null) // what the last reply did, until the timeline changes again
  const [later, setLater] = useState<{ for: EditProject; pick: Suggestion | null } | null>(null)
  // The runner reads the newest props through this ref, so it can be made once and keep its busy flag.
  const live = useRef({ getProject, onApply })
  live.current = { getProject, onApply }
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  const fetchers = useMemo<ChatFetchers | null>(() => {
    if (!planId) return null
    return {
      chat: (message, project) => chatEdit(planId, message, project),
      firstCut: (pad) => getFirstCut(planId, pad),
      suggestions: (takeId, from, to, pad) => getClipSuggestions(planId, takeId, from, to, pad),
      keeps: (from, to, removals, pad) => getKeeps(planId, from, to, removals, pad),
      captions: (clips) => getSpeechCaptions(planId, clips),
    }
  }, [planId])
  const runner = useMemo<ChatRunner | null>(() => {
    if (!fetchers) return null
    return createChatRunner({
      // An answer that arrives after the editor is gone is dropped: it would land without any undo history.
      getProject: () => (mounted.current ? live.current.getProject() : null),
      apply: (next, label) => mounted.current && live.current.onApply(next, label),
      fetchers,
    })
  }, [fetchers])

  // The chip: an op that would change this timeline, decided again after every reply, Revert or manual edit.
  useEffect(() => {
    if (!project || !fetchers || project.clips.length === 0) return
    let current = true
    const skip = justRan.current?.project === project ? justRan.current.ops : []
    const id = setTimeout(() => {
      suggestNext(project, fetchers, skip).then((pick) => { if (current) setLater({ for: project, pick }) }, () => { if (current) setLater({ for: project, pick: null }) })
    }, SUGGEST_DEBOUNCE_MS)
    return () => { current = false; clearTimeout(id) }
  }, [project, fetchers])

  // A new message scrolls so the newest question's top is in view (the reply sits below it), never so the end slices a bubble.
  useEffect(() => {
    const log = logRef.current
    if (!log || msgs.length === 0) return
    const users = log.querySelectorAll<HTMLElement>('[data-who="user"]')
    const last = users[users.length - 1]
    if (last) log.scrollTop = last.getBoundingClientRect().top - log.getBoundingClientRect().top + log.scrollTop - 8
  }, [msgs, later]) // the chip appearing or going changes the log's height, so it is placed again then

  // While busy the input stays focusable (read-only) so the editor's own keys (Delete, S, Space) never act on the timeline.
  const off = readOnly || !runner
  const send = async (raw: string) => {
    const message = raw.trim().slice(0, 500)
    if (!message || !runner || readOnly || runner.busy()) return
    setDraft('')
    setMsgs((m) => [...m, { id: nextId.current++, kind: 'user', text: message }])
    setBusy(true)
    inputRef.current?.focus() // a clicked Send or suggestion would otherwise leave focus on a button that is about to be disabled
    const r = await runner.send(message)
    if (!mounted.current) return
    if (r?.status === 'applied' && r.project) justRan.current = { project: r.project, ops: (r.ran ?? []).flatMap((o) => suggestionOf(o) ?? []) }
    setBusy(false)
    inputRef.current?.focus()
    if (!r) return
    const applied = r.status === 'applied'
    // Applied: the done lines are the steps; what they don't say stays as notes. Otherwise nothing changed and the lines say why.
    const steps = applied ? (r.steps ?? []) : []
    const lines = applied ? [...(r.notes ?? []), ...r.skipped] : [...r.done, ...r.skipped]
    setMsgs((m) => [
      ...m,
      { id: nextId.current++, kind: 'ai', text: r.reply, source: r.source, steps, lines, error: r.status === 'error' || r.status === 'stale', label: applied ? r.label : undefined, after: applied ? r.project : undefined },
    ])
  }

  // Revert undoes the top step, so it is offered only while the timeline is exactly what this message made and that step is
  // still on top. After a manual undo and redo it is offered again; once reverted it shows "Reverted" until then.
  const isReverted = (m: Msg & { kind: 'ai' }): boolean => !!m.reverted && getProject() !== m.after
  const canRevert = (m: Msg & { kind: 'ai' }): boolean => !readOnly && !busy && getProject() === m.after && lastAiLabel === m.label
  const revert = (m: Msg & { kind: 'ai' }) => {
    if (reverting.current || !canRevert(m)) return
    reverting.current = true
    onUndo()
    setMsgs((all) => all.map((x) => (x.id === m.id && x.kind === 'ai' ? { ...x, reverted: true } : x)))
    reverting.current = false
  }

  const pick: Suggestion | null = !project || project.clips.length === 0 ? (project ? 'firstCut' : null) : later?.for === project ? later.pick : null
  const next = pick ? SUGGESTIONS[pick] : null
  return (
    <div className="cv-ed-chat">
      <div className="cv-ed-chat-head"><Icon name="sparkles" size={14} />{t('editor.chat.title')}</div>
      <div className="cv-ed-chat-log" ref={logRef} role="log" aria-label={t('editor.chat.log')}>
        <p className="cv-ed-chat-hint">{t('editor.chat.hint')}</p>
        {msgs.map((m) =>
          m.kind === 'user' ? (
            <div key={m.id} className="cv-ed-chat-msg" data-who="user">{m.text}</div>
          ) : (
            <div key={m.id} className="cv-ed-chat-msg" data-who="ai" data-error={m.error || undefined}>
              {/* the audience never sees which engine answered; data-source stays for the e2e test and debugging */}
              {m.source && <span className="cv-badge small" data-source={m.source}>{t(m.source === 'ai' ? 'editor.chat.src.ai' : 'editor.chat.src.rules')}</span>}
              {m.steps.map((l, i) => (
                <p key={i} className="cv-ed-chat-step" style={{ animationDelay: `${i * STAGGER_MS}ms` }}><Icon name="check" size={12} />{l}</p>
              ))}
              <div className="cv-ed-chat-result" style={{ animationDelay: `${m.steps.length * STAGGER_MS}ms` }}>
                {m.text && <p>{m.text}</p>}
                {m.lines.map((l, i) => <p key={i} className="cv-ed-chat-note">{l}</p>)}
                {m.label &&
                  (isReverted(m) ? (
                    <span className="cv-ed-chat-reverted">{t('editor.chat.reverted')}</span>
                  ) : (
                    <button type="button" className="cv-ed-chat-revert" title={t('editor.chat.revertHelp')} disabled={!canRevert(m)} onClick={() => revert(m)}>
                      {t('editor.chat.revert')}
                    </button>
                  ))}
              </div>
            </div>
          ),
        )}
        {busy && <p className="cv-ed-chat-working" role="status">{t('editor.chat.busy')}</p>}
      </div>
      {!planId && <p className="muted small cv-ed-chat-ro">{t('editor.chat.noPlan')}</p>}
      {readOnly && <p className="muted small cv-ed-chat-ro">{t('editor.readOnly')}</p>}
      {next && (
        <div className="cv-ed-chat-suggest">
          <button type="button" className="cv-ed-chat-chip" disabled={off || busy} onClick={() => send(next.say)}>{t(next.key)}</button>
        </div>
      )}
      <form className="cv-ed-chat-form" onSubmit={(e) => { e.preventDefault(); void send(draft) }}>
        <input
          ref={inputRef}
          type="text"
          value={draft}
          maxLength={500}
          disabled={off}
          readOnly={busy}
          placeholder={t('editor.chat.placeholder')}
          aria-label={t('editor.chat.placeholder')}
          onChange={(e) => setDraft(e.target.value)}
        />
        <button type="submit" className="cv-ed-chat-send" aria-label={t('editor.chat.send')} title={t('editor.chat.send')} aria-busy={busy || undefined} disabled={off || busy || !draft.trim()}>
          <Icon name="send" size={14} />
        </button>
      </form>
    </div>
  )
}
