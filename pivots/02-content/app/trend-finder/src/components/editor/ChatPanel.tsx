import { useEffect, useMemo, useRef, useState } from 'react'
import { t } from '../../lib/i18n'
import type { EditProject } from '../../lib/editor/types'
import { chatEdit, getClipSuggestions, getFirstCut, getKeeps, getSpeechCaptions, type AnswerSource } from '../../lib/editor/aiApi'
import { createChatRunner, type ChatRunner } from '../../lib/editor/chatRun'

interface Props {
  planId: string | null
  readOnly: boolean
  getProject: () => EditProject | null
  onApply: (next: EditProject, label: string) => void
  lastAiLabel: string | null // the undo step on top of the history, when it was an AI change
  onUndo: () => void
}

type Msg =
  | { id: number; kind: 'user'; text: string }
  | { id: number; kind: 'ai'; text: string; source?: AnswerSource; lines: string[]; error?: boolean; label?: string; reverted?: boolean }

const SUGGESTIONS = ['editor.chat.suggest.firstCut', 'editor.chat.suggest.pauses', 'editor.chat.suggest.short'] as const

// The editor's chat: one sentence changes the timeline, and the change can be reverted while it is the last step.
export function ChatPanel({ planId, readOnly, getProject, onApply, lastAiLabel, onUndo }: Props) {
  const [msgs, setMsgs] = useState<Msg[]>([])
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const nextId = useRef(1)
  const logEnd = useRef<HTMLDivElement>(null)
  const reverting = useRef(false)
  // The runner reads the newest props through this ref, so it can be made once and keep its busy flag.
  const live = useRef({ getProject, onApply })
  live.current = { getProject, onApply }
  const runner = useMemo<ChatRunner | null>(() => {
    if (!planId) return null
    return createChatRunner({
      getProject: () => live.current.getProject(),
      apply: (next, label) => live.current.onApply(next, label),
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

  const disabled = readOnly || busy || !runner
  const send = async (raw: string) => {
    const message = raw.trim().slice(0, 500)
    if (!message || !runner || readOnly || runner.busy()) return
    setDraft('')
    setMsgs((m) => [...m, { id: nextId.current++, kind: 'user', text: message }])
    setBusy(true)
    const r = await runner.send(message)
    setBusy(false)
    if (!r) return
    setMsgs((m) => [
      ...m,
      { id: nextId.current++, kind: 'ai', text: r.reply, source: r.source, lines: [...r.done, ...r.skipped], error: r.status === 'error' || r.status === 'stale', label: r.status === 'applied' ? r.label : undefined },
    ])
  }

  // Only the newest change that is still on top of the undo history can be reverted.
  const newestChange = [...msgs].reverse().find((m) => m.kind === 'ai' && m.label)?.id
  const revert = (m: Msg & { kind: 'ai' }) => {
    if (reverting.current || m.reverted || m.id !== newestChange || lastAiLabel !== m.label) return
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
              {m.source && <span className="cv-badge small" data-source={m.source}>{t(m.source === 'ai' ? 'editor.chat.src.ai' : 'editor.chat.src.rules')}</span>}
              <p>{m.text}</p>
              {m.lines.length > 0 && (
                <ul>
                  {m.lines.map((l, i) => <li key={i}>{l}</li>)}
                </ul>
              )}
              {m.label &&
                (m.reverted ? (
                  <span className="cv-ed-chat-reverted muted small">{t('editor.chat.reverted')}</span>
                ) : (
                  <button type="button" className="btn btn-ghost btn-sm" title={t('editor.chat.revertHelp')} disabled={readOnly || busy || m.id !== newestChange || lastAiLabel !== m.label} onClick={() => revert(m)}>
                    {t('editor.chat.revert')}
                  </button>
                ))}
            </div>
          ),
        )}
        <div ref={logEnd} />
      </div>
      <div className="cv-ed-chat-suggest">
        {SUGGESTIONS.map((k) => (
          <button key={k} type="button" className="btn btn-ghost btn-sm" disabled={disabled} onClick={() => send(t(k))}>{t(k)}</button>
        ))}
      </div>
      {readOnly && <p className="muted small cv-ed-chat-ro">{t('editor.readOnly')}</p>}
      <form className="cv-ed-chat-form" onSubmit={(e) => { e.preventDefault(); void send(draft) }}>
        <input
          type="text"
          value={draft}
          maxLength={500}
          disabled={disabled}
          placeholder={t('editor.chat.placeholder')}
          aria-label={t('editor.chat.placeholder')}
          onChange={(e) => setDraft(e.target.value)}
        />
        <button type="submit" className="btn btn-primary btn-sm" disabled={disabled || !draft.trim()}>{busy ? t('editor.chat.busy') : t('editor.chat.send')}</button>
      </form>
    </div>
  )
}
