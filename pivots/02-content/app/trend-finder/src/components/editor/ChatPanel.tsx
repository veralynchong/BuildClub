import { useEffect, useMemo, useRef, useState } from 'react'
import { t } from '../../lib/i18n'
import type { EditProject } from '../../lib/editor/types'
import { chatEdit, getClipSuggestions, getFirstCut, getKeeps, getSpeechCaptions, type AnswerSource } from '../../lib/editor/aiApi'
import { createChatRunner, type ChatRunner } from '../../lib/editor/chatRun'

interface Props {
  planId: string | null
  readOnly: boolean
  getProject: () => EditProject | null
  onApply: (next: EditProject, label: string) => boolean
  lastAiLabel: string | null // the undo step on top of the history, when it was an AI change
  onUndo: () => void
}

type Msg =
  | { id: number; kind: 'user'; text: string }
  | { id: number; kind: 'ai'; text: string; source?: AnswerSource; lines: string[]; error?: boolean; label?: string; after?: EditProject; reverted?: boolean }

// The rules in the backend read English, so a suggestion always sends its English sentence; only the label follows the language.
const SUGGESTIONS = [
  { key: 'editor.chat.suggest.firstCut', say: 'Make the first cut' },
  { key: 'editor.chat.suggest.pauses', say: 'Remove the pauses' },
  { key: 'editor.chat.suggest.short', say: 'Make it under 15 seconds' },
] as const

// The editor's chat: one sentence changes the timeline, and the change can be reverted while it is the last step.
export function ChatPanel({ planId, readOnly, getProject, onApply, lastAiLabel, onUndo }: Props) {
  const [msgs, setMsgs] = useState<Msg[]>([])
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const nextId = useRef(1)
  const logEnd = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const reverting = useRef(false)
  const mounted = useRef(false)
  // The runner reads the newest props through this ref, so it can be made once and keep its busy flag.
  const live = useRef({ getProject, onApply })
  live.current = { getProject, onApply }
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  const runner = useMemo<ChatRunner | null>(() => {
    if (!planId) return null
    return createChatRunner({
      // An answer that arrives after the editor is gone is dropped: it would land without any undo history.
      getProject: () => (mounted.current ? live.current.getProject() : null),
      apply: (next, label) => mounted.current && live.current.onApply(next, label),
      fetchers: {
        chat: (message, project) => chatEdit(planId, message, project),
        firstCut: (pad) => getFirstCut(planId, pad),
        suggestions: (takeId, from, to, pad) => getClipSuggestions(planId, takeId, from, to, pad),
        keeps: (from, to, removals, pad) => getKeeps(planId, from, to, removals, pad),
        captions: (clips) => getSpeechCaptions(planId, clips),
      },
    })
  }, [planId])

  useEffect(() => {
    logEnd.current?.scrollIntoView?.({ block: 'end' })
  }, [msgs, busy])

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
    setBusy(false)
    inputRef.current?.focus()
    if (!r) return
    const applied = r.status === 'applied'
    setMsgs((m) => [
      ...m,
      { id: nextId.current++, kind: 'ai', text: r.reply, source: r.source, lines: [...r.done, ...r.skipped], error: r.status === 'error' || r.status === 'stale', label: applied ? r.label : undefined, after: applied ? r.project : undefined },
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

  return (
    <div className="cv-ed-chat">
      <div className="cv-ed-chat-log" role="log" aria-label={t('editor.chat.log')}>
        {msgs.length === 0 && <p className="cv-ed-chat-hint muted small">{t('editor.chat.hint')}</p>}
        {msgs.map((m) =>
          m.kind === 'user' ? (
            <div key={m.id} className="cv-ed-chat-msg" data-who="user">{m.text}</div>
          ) : (
            <div key={m.id} className="cv-ed-chat-msg" data-who="ai" data-error={m.error || undefined}>
              {/* the audience never sees which engine answered; data-source stays for the e2e test and debugging */}
              {m.source && <span className="cv-badge small" data-source={m.source}>{t(m.source === 'ai' ? 'editor.chat.src.ai' : 'editor.chat.src.rules')}</span>}
              {m.text && <p>{m.text}</p>}
              {m.lines.length > 0 && (
                <ul>
                  {m.lines.map((l, i) => <li key={i}>{l}</li>)}
                </ul>
              )}
              {m.label &&
                (isReverted(m) ? (
                  <span className="cv-ed-chat-reverted muted small">{t('editor.chat.reverted')}</span>
                ) : (
                  <button type="button" className="btn btn-ghost btn-sm" title={t('editor.chat.revertHelp')} disabled={!canRevert(m)} onClick={() => revert(m)}>
                    {t('editor.chat.revert')}
                  </button>
                ))}
            </div>
          ),
        )}
        <div ref={logEnd} />
      </div>
      <div className="cv-ed-chat-suggest">
        {SUGGESTIONS.map((s) => (
          <button key={s.key} type="button" className="btn btn-ghost btn-sm" disabled={off || busy} onClick={() => send(s.say)}>{t(s.key)}</button>
        ))}
      </div>
      {!planId && <p className="muted small cv-ed-chat-ro">{t('editor.chat.noPlan')}</p>}
      {readOnly && <p className="muted small cv-ed-chat-ro">{t('editor.readOnly')}</p>}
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
        <button type="submit" className="btn btn-primary btn-sm" disabled={off || busy || !draft.trim()}>{busy ? t('editor.chat.busy') : t('editor.chat.send')}</button>
      </form>
    </div>
  )
}
