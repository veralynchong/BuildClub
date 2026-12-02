import { useRef, useState } from 'react'
import { t } from '../../lib/i18n'

// Prompt to edit one shot (1 Dec 2026, option A): one quiet line under the action (no suggestion pills).
// Enter sends. Each change is a new version; the card's ‹ v2 / 2 › switcher goes back to earlier ones.

interface Props {
  n: number // the shot's number, 1-based
  disabled: boolean
  onAsk: (prompt: string) => Promise<void>
}

export function ShotPrompt({ n, disabled, onAsk }: Props) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const box = useRef<HTMLTextAreaElement>(null)
  const send = async (prompt: string) => {
    if (!prompt.trim() || busy || disabled) return
    setBusy(true)
    setProblem('')
    try {
      await onAsk(prompt.trim())
      setText('')
      if (box.current) box.current.style.height = ''
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className={`sg-ask${busy ? ' is-busy' : ''}`}>
      <div className="sg-ask-box">
        <textarea
          ref={box}
          rows={1}
          value={text}
          disabled={disabled || busy}
          aria-label={t('grid.ask.label', { n })}
          placeholder={busy ? t('grid.ask.busy') : t('grid.ask.placeholder', { n })}
          onChange={(e) => {
            setText(e.target.value)
            e.target.style.height = 'auto'
            e.target.style.height = `${e.target.scrollHeight}px`
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              void send(text)
            }
          }}
        />
        <button type="button" className="sg-ask-go" aria-label={t('grid.ask.send')} disabled={disabled || busy || !text.trim()} onClick={() => void send(text)}>
          ↑
        </button>
      </div>
      {problem && <p className="sg-ask-problem" role="alert">{problem}</p>}
    </div>
  )
}
