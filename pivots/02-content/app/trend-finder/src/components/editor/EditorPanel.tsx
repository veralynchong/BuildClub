import { apiBase, type ResourceInput } from '../../lib/canvas/resource.ts'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Player, type PlayerRef } from '@remotion/player'
import type { Shot } from '../../types'
import { useApp } from '../../lib/appContext'
import { getCut, type CutState } from '../../lib/cut'
import { ff } from '../../lib/strings/freeform'
import { t, type Key } from '../../lib/i18n'
import { serverText } from '../../lib/serverText'
import type { SourcesHook } from '../../lib/editor/useSources'
import type { TimelineActions } from '../../lib/editor/useTimelineActions'
import type { EditHook } from '../../lib/editor/useEditProject'
import { pollGen } from '../../lib/canvas/api'
import { getPendingVoices, getVoices, importTts, startTts, type PendingVoice, type VoiceInfo } from '../../lib/editor/api'
import { useTakeAnalysis } from '../../lib/editor/useTakeAnalysis'
import { fillShotIds } from '../../lib/storyboard'
import { addVoice, insertClip, clipLength, clipStarts, clipStatus, FPS, moveClip, newClipId, reelDurationInFrames, removeClip, sourceKey, sourcesWithShots, shotRanges, splitAt, totalLength, MAX_TOTAL } from '../../lib/editor/timeline'
import type { EditProject, ReelInput, VoiceSeg } from '../../lib/editor/types'
import { reelBrand, reelInput, shotLines } from '../../lib/editor/preview'
import { Reel } from '../../remotion/Reel'
import { stepsDone, tabsDone } from '../../lib/editor/steps'
import type { CanvasDoc, Generation } from '../../lib/canvas/types'
import { clipNode } from '../../lib/canvas/timelineNode'
import type { Take } from '../../lib/takes'
import { LABEL as TOOL_LABEL, ToolTabs, type Tool } from './ToolTabs'
import { ShotClips } from './ShotClips'
import { useShotUpload } from '../../lib/editor/useShotUpload'
import { ClipSettings } from './ClipSettings'
import { TextTool } from './tools/TextTool'
import { CaptionTool } from './tools/CaptionTool'
import { AiTool } from './AiTool'
import { ExportOptions } from './ExportOptions'
import { SafeZoneOverlay } from './SafeZoneOverlay'
import { PLATFORMS, exportSettings, safeZoneWarnings } from '../../lib/editor/presets'
import { captionMode, projectPages } from '../../lib/editor/captions'
import { MAX_PX, MIN_PX, fitZoom, followScroll, laneBars, laneState, removeBar, toggleLane, type LaneId } from '../../lib/editor/lanes'
import { emptyHistory, lastAi, record, redo as redoStep, undo as undoStep, type History } from '../../lib/editor/history'
import { useDuckRanges } from '../../lib/editor/useDuckRanges'
import { getKeeps, thumbUrl, type FirstCutEntry } from '../../lib/editor/aiApi'
import { firstCutLine, itemLabel, nextClipId, PAD_DEFAULT, replaceWithRanges, takeName } from '../../lib/editor/aiEdit'
import { anchorAt, clipMarks, groupPins, placeAnchor, type Mark, type PinAnchor } from '../../lib/editor/marks'
import { useMusicPeaks, useTimelineMedia } from '../../lib/editor/useTimelineMedia'
import { VoiceTool } from './tools/VoiceTool'
import { MusicTool, type MusicFile } from './tools/MusicTool'
import { BrandTool } from './tools/BrandTool'
import { HEAD_PX, Timeline, type Selection } from './Timeline'
import { Transport } from './Transport'
import { Icon } from './icons'
import { clipPartLabel } from './clipName'
import { ErrorText } from '../ErrorText'
import { ExportBar } from './ExportBar'
import { Transcript } from './Transcript'
import { ChatPanel } from './ChatPanel'
import { selectionCuts, selectionLabel, setWordFix, transcriptGroups, type TakeSpeech } from '../../lib/editor/transcript'

interface Props {
  // The guided demo (?guided=...) opens the export panel and watches the editor's state (demo-day 7 Nov 2026).
  guideExport?: boolean
  onGuideState?: (state: { ready: boolean; exportOpen: boolean; busy: boolean; error?: string }) => void
  ideaId: ResourceInput
  clientId: string
  shots: Shot[]
  edit: EditHook
  sources: SourcesHook // the plan's footage with lengths, kept above the drawer
  timeline: TimelineActions
  doc: CanvasDoc // the board, to find a clip's node
  gens: Generation[]
  takes: Take[]
  readOnly: boolean
  onBack: () => void // back to the canvas
  onJumpToNode: (nodeId: string) => void // back to the canvas, with that node selected and centred
  focus?: 'export' | 'send' | null // open with the export panel showing and that control focused (the Timeline node's Export)
}

export function EditorPanel({ ideaId, clientId, shots, edit, sources: footage, timeline: baseTimeline, doc, gens, takes, readOnly, onBack, onJumpToNode, focus = null, guideExport, onGuideState }: Props) {
  const { project, loadError, save, stale, update, flush, current, reload } = edit
  const { sources, error: sourceError } = footage
  const [skipped, setSkipped] = useState<string[]>([])
  const [frame, setFrame] = useState(0)
  const [tool, setTool] = useState<Tool>('footage')
  const [visited, setVisited] = useState<ReadonlySet<Tool>>(() => new Set<Tool>(['footage'])) // tabs opened this session
  const openTool = (next: Tool) => {
    setTool(next)
    setVisited((v) => (v.has(next) ? v : new Set(v).add(next)))
  }
  const [selection, setSelection] = useState<Selection>(null) // the bar picked on the timeline; the inspector follows it
  const selected = selection?.lane === 'video' ? selection.id : null // the timeline clip the Clips tab shows
  const [cut, setCut] = useState<CutState | null>(null) // the export's state, reported by ExportBar for the export button
  const [exportOpen, setExportOpen] = useState(!!focus)
  // One-click export (2 Dec 2026): the Export button asks ExportBar for the video; no panel opens.
  const [exportRequest, setExportRequest] = useState(0)
  const [quick, setQuick] = useState<{ working: boolean; error: string | null; blocked: Key | null }>({ working: false, error: null, blocked: null })
  // The export popover closes on Escape anywhere and on a press outside it (its own toggle button excepted).
  useEffect(() => {
    if (!exportOpen) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setExportOpen(false)
    const onDown = (e: PointerEvent) => {
      const el = e.target as Element | null
      if (!el?.closest('#cv-ed-export, [aria-controls="cv-ed-export"]')) setExportOpen(false)
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onDown)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onDown)
    }
  }, [exportOpen])
  const [musicFile, setMusicFile] = useState<MusicFile | undefined>(undefined)
  const [pending, setPending] = useState<PendingVoice[]>([])
  const [musicKey, setMusicKey] = useState(0) // counts music uploads and replacements, so a finished video is looked at again
  const [ttsBusy, setTtsBusy] = useState(false)
  const [ttsError, setTtsError] = useState<string | null>(null)
  const ttsGoing = useRef(false) // a second click can never start (and charge) a second job
  const ttsAbort = useRef<AbortController | null>(null)
  const frameRef = useRef(0)
  // What the AI did this session; undoing it goes through the undo history below.
  const [aiLog, setAiLog] = useState<string[]>([])
  // Why the last auto first cut did what it did; `anchors` hold the footage each line points at, so its pin follows later edits.
  const [firstCut, setFirstCut] = useState<{ log: FirstCutEntry[]; label: string; anchors: PinAnchor[] } | null>(null)
  const [safe, setSafe] = useState(false) // the safe-zone overlay on the preview
  const playerBox = useRef<HTMLDivElement>(null)
  const [voices, setVoices] = useState<Record<string, VoiceInfo>>({})
  const { clients } = useApp()
  const client = clients.find((c) => c.id === clientId)
  const kit = client?.brand
  const player = useRef<PlayerRef>(null)
  // Playback and the timeline's view (zoom, snapping). Hidden and muted tracks live in the project (laneState).
  const [playing, setPlaying] = useState(false)
  const [rate, setRate] = useState(1)
  const [loop, setLoop] = useState(false)
  const [pmuted, setPmuted] = useState(false)
  const [snap, setSnap] = useState(true)
  const [pxPerSec, setPx] = useState(40)
  const tlScroll = useRef<HTMLDivElement>(null)
  const [showMarks, setShowMarks] = useState(true) // AI markers on the video lane
  const [kept, setKept] = useState<ReadonlySet<string>>(() => new Set()) // markers dismissed with Keep (this session only)

  // Undo and redo: every change to the project is recorded, whichever tool made it. An AI change carries its name, so
  // the AI tab can offer "Undo last AI change" while it is still the last step.
  const hist = useRef<History>(emptyHistory())
  const [, setHistTick] = useState(0)
  const prevProject = useRef<EditProject | null>(null)
  const skipRecord = useRef<EditProject | null>(null)
  const nextLabel = useRef<string | null>(null)
  useEffect(() => {
    const prev = prevProject.current
    prevProject.current = project
    if (!project) {
      hist.current = emptyHistory()
      return
    }
    if (!prev || prev === project) return
    if (skipRecord.current === project) {
      skipRecord.current = null
      return
    }
    hist.current = record(hist.current, prev, nextLabel.current, Date.now())
    nextLabel.current = null
    setHistTick((n) => n + 1)
  }, [project])

  const byKey = useMemo(() => Object.fromEntries((sources ?? []).map((s) => [s.key, s])), [sources])
  const shotSources = useMemo(() => (sources ? sourcesWithShots(sources, doc) : null), [sources, doc])
  // Footage sent from the shot list: the plan's takes are read again so the new take is named right away.
  const [freshTakes, setFreshTakes] = useState<Take[] | null>(null)
  const planId = typeof ideaId === 'string' ? ideaId : ideaId.kind === 'legacy-plan' ? ideaId.id : null // workspaces take no footage
  const uploads = useShotUpload(planId, footage.refresh, setFreshTakes)
  const allTakes = freshTakes ?? takes
  useTakeAnalysis(planId, allTakes, setFreshTakes)
  // The canvas keeps its own list of takes; a take sent from here is not in it, so it would show as "Footage deleted".
  const timeline = useMemo<TimelineActions>(() => ({
    ...baseTimeline,
    statusOf: (c) => {
      const s = baseTimeline.statusOf(c)
      return s.state === 'missing' && c.source.kind === 'take' && allTakes.some((x) => x.id === c.source.id) ? clipStatus(c, doc, gens, allTakes) : s
    },
  }), [baseTimeline, allTakes, doc, gens])
  const urls = useMemo(() => Object.fromEntries((sources ?? []).map((s) => [s.key, s.url])), [sources])
  // The plan's music track is looked up once; MusicTool keeps it current after an upload or removal.
  useEffect(() => {
    let cancelled = false
    getCut(ideaId).then(
      (c) => !cancelled && setMusicFile(c.music),
      () => !cancelled && setMusicFile(null),
    )
    return () => {
      cancelled = true
    }
  }, [ideaId])

  // Finished AI voices that were never imported are offered again; a running job is aborted with the drawer, and
  // its result then waits here as a pending one.
  useEffect(() => {
    if (typeof ideaId !== 'string' && ideaId.kind === 'workspace') return
    let cancelled = false
    getPendingVoices(ideaId).then(
      (list) => {
        if (cancelled) return
        setPending(list)
        const going = list.find((g) => g.status !== 'done')
        if (going) followRef.current(going.id) // a job still going: wait for it, then add it
      },
      () => {},
    )
    return () => {
      cancelled = true
      ttsAbort.current?.abort()
    }
  }, [ideaId])

  // Voiceover files (with their word times) are looked up once; VoiceTool keeps the list current.
  useEffect(() => {
    let cancelled = false
    getVoices(ideaId).then(
      (list) => !cancelled && setVoices((cur) => ({ ...Object.fromEntries(list.map((v) => [v.id, v])), ...cur })),
      () => {},
    )
    return () => {
      cancelled = true
    }
  }, [ideaId])
  useEffect(() => {
    frameRef.current = frame
  })
  const adoptVoice = (info: VoiceInfo, source: VoiceSeg['source']) => {
    setVoices((cur) => ({ ...cur, [info.id]: info }))
    const base = current()
    if (base) update(addVoice(base, { id: info.id, source, start: Math.round((frameRef.current / 30) * 100) / 100, volume: 1, edits: {} }))
  }
  // Starts or resumes one AI voice job: wait for it, then add it. Only one runs at a time, so nobody pays twice.
  const followTts = (begin: () => Promise<string>) => {
    if (ttsGoing.current) return
    ttsGoing.current = true
    setTtsBusy(true)
    setTtsError(null)
    const ac = new AbortController()
    ttsAbort.current = ac
    void (async () => {
      let genId = ''
      let finished = false
      try {
        genId = await begin()
        const end = await pollGen(ideaId, genId, () => {}, { signal: ac.signal })
        if (!end) return
        finished = true
        if (end.status !== 'done') throw new Error(serverText(end.error) || t('editor.tts.failed'))
        setPending((cur) => cur.map((g) => (g.id === genId ? { ...g, status: 'done' } : g)))
        adoptVoice(await importTts(ideaId, genId), 'tts')
        setPending((cur) => cur.filter((g) => g.id !== genId))
      } catch (e) {
        setTtsError(e instanceof Error ? e.message : String(e))
      } finally {
        if (finished && genId) setPending((cur) => cur.filter((g) => g.id !== genId || g.status === 'done'))
        ttsGoing.current = false
        ttsAbort.current = null
        setTtsBusy(false)
      }
    })()
  }
  const runTts = (text: string, model: string) => followTts(async () => (await startTts(ideaId, text, model)).id)
  const followRef = useRef<(genId: string) => void>(() => {})
  useEffect(() => {
    followRef.current = (genId) => followTts(async () => genId)
  })
  const importPending = (genId: string) => {
    if (ttsGoing.current) return
    ttsGoing.current = true
    setTtsBusy(true)
    setTtsError(null)
    void (async () => {
      try {
        adoptVoice(await importTts(ideaId, genId), 'tts')
        setPending((cur) => cur.filter((g) => g.id !== genId))
      } catch (e) {
        setTtsError(e instanceof Error ? e.message : String(e))
      } finally {
        ttsGoing.current = false
        setTtsBusy(false)
      }
    })()
  }
  const filled = useMemo(() => fillShotIds(shots), [shots])
  const lines = useMemo(() => shotLines(filled), [filled])
  const words = useMemo(() => Object.fromEntries(Object.values(voices).flatMap((v) => (v.words ? [[v.id, v.words]] : []))), [voices])
  const voiceInput = useMemo(
    () => (project?.voiceover ?? []).flatMap((seg) => (voices[seg.id] ? [{ id: seg.id, url: voices[seg.id].url, words: voices[seg.id].words }] : [])),
    [project?.voiceover, voices],
  )

  const brand = useMemo(() => reelBrand(kit, clientId), [kit, clientId])
  const musicUrl = musicFile ? `${apiBase(ideaId)}/cut/music/file?v=${encodeURIComponent(`${musicFile.name}-${musicFile.size}`)}` : null
  const takesKey = allTakes.map((x) => `${x.id}:${x.analysis?.status ?? ''}`).join(',')
  // Filmstrips, waveforms and clean-up suggestions of the takes on the timeline, fetched once per take and analysis run.
  const tl = useTimelineMedia(planId, allTakes, (project?.clips ?? []).flatMap((c) => (c.source.kind === 'take' ? [c.source.id] : [])))
  const musicPeaks = useMusicPeaks(musicUrl)
  const duck = useDuckRanges(planId, project, !!musicUrl && project?.music != null && project.music.duck !== false, takesKey)
  const inputProps = useMemo<ReelInput | null>(
    () => (project ? reelInput({ project, urls, shots: filled, musicUrl, voice: voiceInput, brand, duck }) : null),
    [project, urls, filled, musicUrl, voiceInput, brand, duck],
  )

  // The player reports its frame as it plays or seeks; the playhead on the timeline follows.
  const ready = project !== null // the player only exists once the project has loaded
  useEffect(() => {
    if (guideExport !== undefined) setExportOpen(guideExport)
  }, [guideExport])
  useEffect(() => {
    const guideReady = ready && !!inputProps && sources !== null && !sourceError && !loadError
    onGuideState?.({ error: loadError || sourceError || undefined, ready: guideReady, exportOpen, busy: readOnly || stale || !!edit.writing })
  }, [onGuideState, ready, inputProps, loadError, sources, sourceError, exportOpen, readOnly, stale, edit.writing])
  useEffect(() => {
    const p = player.current
    if (!p) return
    const on = (e: { detail: { frame: number } }) => setFrame(e.detail.frame)
    const onPlay = () => setPlaying(true)
    const onPause = () => setPlaying(false)
    const onMute = (e: { detail: { isMuted: boolean } }) => setPmuted(e.detail.isMuted)
    p.addEventListener('frameupdate', on)
    p.addEventListener('seeked', on)
    p.addEventListener('play', onPlay)
    p.addEventListener('pause', onPause)
    p.addEventListener('ended', onPause)
    p.addEventListener('mutechange', onMute)
    return () => {
      p.removeEventListener('frameupdate', on)
      p.removeEventListener('seeked', on)
      p.removeEventListener('play', onPlay)
      p.removeEventListener('pause', onPause)
      p.removeEventListener('ended', onPause)
      p.removeEventListener('mutechange', onMute)
    }
  }, [ready])

  // Opened for Export or Send: once the controls exist, focus the one asked for (else the first that can be used).
  const focused = useRef(false)
  useEffect(() => {
    if (!focus || !ready || focused.current) return
    focused.current = true
    const raf = requestAnimationFrame(() => {
      const box = document.getElementById('cv-ed-export')
      const target = box?.querySelector<HTMLElement>(`[data-step="${focus}"]:not(:disabled)`) ?? box?.querySelector<HTMLElement>('button:not(:disabled)')
      target?.focus()
    })
    return () => cancelAnimationFrame(raf)
  }, [focus, ready])

  const locked = readOnly || stale || !!edit.writing
  // Keyboard: Space plays, S splits, Delete removes the selected bar, arrows step frames (Shift: a second), Alt+arrows
  // move the selected clip, Shift+M toggles snapping, Cmd/Ctrl+Z undoes and Shift+Cmd/Ctrl+Z (or Ctrl+Y) redoes. Typing
  // in a field, and the export panel, keep their keys.
  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented) return
    const el = e.target as HTMLElement | null
    if (el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || el.closest('#cv-ed-export, .cv-ed-menu'))) return
    const p = current()
    if (!p) return
    const mod = e.metaKey || e.ctrlKey
    const key = e.key
    const last = Math.max(0, reelDurationInFrames(p) - 1)
    const go = (f: number) => seek(Math.min(Math.max(0, f), last))
    if (mod && !e.altKey && (key === 'z' || key === 'Z')) { if (e.shiftKey) redo(); else undo() }
    else if (mod && !e.altKey && (key === 'y' || key === 'Y')) redo()
    else if (mod) return
    else if (key === ' ') player.current?.toggle()
    else if (e.altKey && (key === 'ArrowLeft' || key === 'ArrowRight')) {
      const i = selection?.lane === 'video' ? p.clips.findIndex((c) => c.id === selection.id) : -1
      if (i < 0 || locked) return
      update(moveClip(p, i, i + (key === 'ArrowLeft' ? -1 : 1)))
    } else if (key === 'ArrowLeft' || key === 'ArrowRight') go(frameRef.current + (key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? FPS : 1))
    else if (key === 'Home') go(0)
    else if (key === 'End') go(last)
    else if (e.shiftKey && (key === 'm' || key === 'M')) setSnap((v) => !v)
    else if (!e.shiftKey && !e.altKey && (key === 's' || key === 'S')) {
      if (locked) return
      update(splitAt(p, frameRef.current / FPS, newClipId(p)))
    } else if (key === 'Delete' || key === 'Backspace') {
      if (!selection || locked) return
      const next = removeBar(p, selection.lane, selection.id)
      if (next === p) return
      update(next)
      setSelection(null)
    } else return
    e.preventDefault()
  }
  const keyRef = useRef(onKey)
  useEffect(() => {
    keyRef.current = onKey
  })
  useEffect(() => {
    const on = (e: KeyboardEvent) => keyRef.current(e)
    document.addEventListener('keydown', on)
    return () => document.removeEventListener('keydown', on)
  }, [])
  // While playing, the timeline scrolls on so the playhead stays in view.
  useEffect(() => {
    const el = tlScroll.current
    if (!playing || !el) return
    const to = followScroll((frame / FPS) * pxPerSec, el.scrollLeft, el.clientWidth - HEAD_PX)
    if (to !== null) el.scrollLeft = to
  }, [frame, playing, pxPerSec])
  const seek = (f: number) => {
    player.current?.seekTo(f)
    setFrame(f)
  }
  const step = (dir: 'undo' | 'redo') => {
    const cur = current()
    if (!cur || locked) return
    const r = (dir === 'undo' ? undoStep : redoStep)(hist.current, cur)
    if (!r) return
    skipRecord.current = r.project
    update(r.project)
    if (current() !== r.project) {
      skipRecord.current = null
      return
    }
    hist.current = r.history
    setHistTick((n) => n + 1)
    if (r.label) {
      const label = r.label
      if (dir === 'undo') setFirstCut((f) => (f?.label === label ? null : f))
      setAiLog((l) => [t(dir === 'undo' ? 'editor.ai.undone' : 'editor.redone', { label }), ...l].slice(0, 8))
    }
  }
  const undo = () => step('undo')
  const redo = () => step('redo')

  // Open zoomed to fit, so a short video uses the timeline's whole width and its caption bars have room. Once only:
  // after that the zoom is the user's.
  const fitted = useRef(false)
  const openLength = project ? totalLength(project) : 0
  useEffect(() => {
    const el = tlScroll.current
    if (fitted.current || openLength <= 0 || !el || el.clientWidth <= HEAD_PX) return
    fitted.current = true
    setPx(fitZoom(openLength, el.clientWidth - HEAD_PX - 24, MIN_PX, MAX_PX))
  }, [openLength])
  // Option A (2 Dec 2026): once imported takes arrive on an empty timeline, the AI makes the first cut by itself, as the
  // import box promises. It runs once per import. (Hooks sit above the loading returns; fill is defined below them.)
  const cutAfterImport = useRef<number | null>(null)
  const fillRef = useRef<(() => Promise<number>) | null>(null)
  useEffect(() => {
    const from = cutAfterImport.current
    if (from === null || allTakes.length <= from) return
    cutAfterImport.current = null
    if (current()?.clips.length === 0) void fillRef.current?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allTakes.length])
  if (loadError) return <ErrorText text={loadError} />
  if (!project || !inputProps) return <p className="muted">{t('editor.loading')}</p>

  // True when the change went in (update is refused while an export is saving, for one).
  const applyAi = (next: EditProject, label: string): boolean => {
    const before = current()
    if (!before || next === before) return false
    nextLabel.current = label
    update(next)
    if (current() !== next) {
      nextLabel.current = null
      return false
    }
    setAiLog((l) => [label, ...l].slice(0, 8))
    return true
  }
  const aiUndo = lastAi(hist.current)
  const undoAi = () => {
    if (aiUndo) undo()
  }
  const preview = (f: number) => {
    seek(f)
    player.current?.play()
  }
  const total = totalLength(project)
  const full = total > MAX_TOTAL - 0.2
  const settings = exportSettings(project)
  const platform = PLATFORMS[settings.preset]
  const pages = projectPages(project, lines, words)
  const pageLines = pages.map((pg) => ({ start: pg.startMs / 1000, end: (pg.startMs + pg.durationMs) / 1000, text: pg.text }))
  const zoneWarnings = safeZoneWarnings(project, pages, settings.preset)
  const fill = async () => {
    const left = await timeline.fill(allTakes)
    // Footage the canvas doesn't link to its shot (the prepared demo's clips) is placed by the shot it belongs to.
    const base = current()
    if (base && base.clips.length === 0 && !locked) {
      let out = base
      const missing: string[] = []
      for (const sh of filled) {
        const src = (sources ?? []).find((x) => x.shotId === sh.id)
        const next = src ? insertClip(out, { kind: src.kind, id: src.id, shotId: src.shotId }, src.duration, out.clips.length, newClipId(out)) : out
        if (next === out && sh.id) missing.push(sh.id)
        out = next
      }
      if (out !== base) {
        update(out)
        setSkipped(missing)
        return missing.length
      }
    }
    setSkipped(left)
    return left.length
  }
  // A shot has footage when a take or a prepared clip belongs to it.
  const shotReady = (i: number) => {
    const id = filled[i]?.id
    return !!id && (allTakes.some((x) => x.shotId === id) || (shotSources ?? []).some((x) => x.shotId === id))
  }
  // The storyboard on the timeline while it has no clips: one dashed slot per shot, as long as the shot, showing its
  // prepared clip or first take when there is one.
  const slots = filled.map((sh, i) => {
    const src = (sources ?? []).find((x) => x.shotId === sh.id)
    return { label: t('editor.start.shot', { n: i + 1, title: shotTitle(sh) }), seconds: shotSeconds(sh) ?? 2, frame: src ? `${src.url}#t=0.1` : undefined, ready: shotReady(i) }
  })
  // Import footage: the files go to the shots that have none yet, in storyboard order, then round again.
  const importFootage = async (files: File[]): Promise<number | null> => {
    if (!uploads || locked || files.length === 0) return null
    const empty = filled.map((_, i) => i).filter((i) => !shotReady(i))
    const order = empty.length ? empty : filled.map((_, i) => i)
    const groups = new Map<number, File[]>()
    files.forEach((f, k) => { const i = order[k % order.length]; groups.set(i, [...(groups.get(i) ?? []), f]) })
    for (const [i, fs] of groups) uploads.upload(i, fs)
    if (current()?.clips.length !== 0) return null
    // Every shot already has footage (the prepared demo's clips): the first cut is made now from it. Otherwise it waits for
    // the uploaded takes (the effect above runs it when they arrive).
    if (empty.length === 0) return fill()
    cutAfterImport.current = allTakes.length
    return null
  }
  fillRef.current = fill

  const steps = stepsDone({ project, clientHasLogo: !!kit?.logo, cut })
  const done = tabsDone(
    { project, clientHasLogo: !!kit?.logo, cut, texts: project.texts.length, voices: project.voiceover.length, music: !!musicFile && project.music !== null },
    visited,
  )
  const nameOf = (c: (typeof project.clips)[number]) => clipPartLabel(c, project.clips, filled, gens, allTakes)
  const nodeOf = (c: (typeof project.clips)[number]) => clipNode(doc, c.source)
  const selClip = project.clips.find((c) => c.id === selected) ?? null
  // Picking a bar on the timeline opens the inspector tab that edits it.
  const select = (sel: Selection) => {
    setSelection(sel)
    if (sel) openTool(LANE_TOOL[sel.lane])
  }
  const lanes = laneBars(project, {
    captionMode: captionMode(project, words),
    pages,
    voiceSeconds: Object.fromEntries(Object.values(voices).map((v) => [v.id, v.duration])),
    voiceLabel: (i) => t('editor.lane.voiceBar', { n: i + 1 }),
    musicLabel: musicFile && project.music ? musicFile.name : null,
  })
  const frames = reelDurationInFrames(project)
  const canDelete = !!selection && removeBar(project, selection.lane, selection.id) !== project
  const split = () => update(splitAt(project, frame / FPS, newClipId(project)))
  const removeSelected = () => {
    if (!selection) return
    update(removeBar(project, selection.lane, selection.id))
    setSelection(null)
  }
  const fit = () => {
    const el = tlScroll.current
    if (el) setPx(fitZoom(total, el.clientWidth - HEAD_PX - 24, MIN_PX, MAX_PX))
  }
  // AI clean-up markers: each take's suggestions, cut down to what each clip shows.
  const clipStartsAt = clipStarts(project)
  const allMarks: Record<string, Mark[]> = Object.fromEntries(project.clips.map((c, i) => [c.id, c.source.kind === 'take' ? clipMarks(c, clipStartsAt[i], tl.items[c.source.id] ?? [], kept) : []]))
  const markCount = Object.values(allMarks).reduce((n, list) => n + list.length, 0)
  const pins = firstCut
    ? groupPins(firstCut.log.flatMap((e, i) => {
        const at = placeAnchor(project.clips, firstCut.anchors[i])
        return at === null ? [] : [{ at, kind: e.kind, text: firstCutLine(e, takeName(allTakes, e.takeId, e.name)) }]
      }))
    : []
  // Remove one marker: the same cut the AI tab makes (keeps from the server, the clip split around them), as one undo step.
  const removeMark = async (clipId: string, mark: Mark): Promise<string | null> => {
    const clip = current()?.clips.find((c) => c.id === clipId)
    if (!planId || !clip || locked) return t('editor.ai.err')
    try {
      const ask = (pad: number) => getKeeps(planId, clip.in, clip.out, [[mark.item.start, mark.item.end]], pad)
      const same = (k: number[][]) => k.length === 1 && Math.abs(k[0][0] - clip.in) < 1e-3 && Math.abs(k[0][1] - clip.out) < 1e-3
      // A short filler can be closed up by the usual air around a cut; then it is cut with one frame of air instead.
      let keeps = await ask(PAD_DEFAULT)
      if (same(keeps)) keeps = await ask(1)
      const base = current()
      const now = base?.clips.find((c) => c.id === clipId)
      if (!base || !now || now.in !== clip.in || now.out !== clip.out) return t('editor.ai.err')
      if (same(keeps)) return t('editor.mark.tooShort')
      const next = replaceWithRanges(base, clipId, keeps, nextClipId)
      if (next === base) return t('editor.mark.cant')
      applyAi(next, t('editor.mark.removed', { label: itemLabel(mark.item), name: nameOf(clip) }))
      return current() === next ? null : t('editor.ai.err')
    } catch (e) {
      return e instanceof Error ? e.message : String(e)
    }
  }
  // The transcript: each take's words (fetched with its filmstrip), shown per clip through its trim.
  const speech: Record<string, TakeSpeech> = Object.fromEntries(Object.entries(tl.looks).map(([id, look]) => [id, look.speech]))
  const groups = transcriptGroups(project, speech, project.transcriptFixes)
  const takeIdsOnTl = [...new Set(project.clips.flatMap((c) => (c.source.kind === 'take' ? [c.source.id] : [])))]
  const takeNameOf = (id: string) => nameOf(project.clips.find((c) => c.source.id === id) as (typeof project.clips)[number])
  const waitingFor = takeIdsOnTl.filter((id) => { const s = allTakes.find((x) => x.id === id)?.analysis?.status; return !speech[id] && s !== 'done' && s !== 'failed' })
  const failedFor = takeIdsOnTl.filter((id) => allTakes.find((x) => x.id === id)?.analysis?.status === 'failed')
  const trNotice = project.clips.length === 0 ? t('editor.tr.empty')
    : waitingFor.length > 0 ? t('editor.tr.waiting', { names: waitingFor.map(takeNameOf).join(', ') })
    : failedFor.length > 0 ? t('editor.tr.failed', { names: failedFor.map(takeNameOf).join(', ') })
    : groups.some((g) => g.state === 'ok' || g.state === 'pending') ? null
    : groups.some((g) => g.state === 'unavailable') ? t('editor.tr.unavailable') : t('editor.tr.noSpeech')
  // Delete words or pauses: per clip, the same cut the AI clean-up makes (keeps from the server, the clip split around
  // them); a clip whose every word goes is removed. All of it is one undo step.
  const cutWords = async (a: number, b: number): Promise<string | null> => {
    const start = current()
    if (!planId || !start || locked) return t('editor.ai.err')
    const cuts = selectionCuts(groups, a, b)
    const label = selectionLabel(groups, a, b)
    try {
      const plans = await Promise.all(cuts.map(async (cut) => {
        const clip = start.clips.find((c) => c.id === cut.clipId)
        if (!clip) throw new Error(t('editor.tr.changed'))
        if (cut.whole || clip.out - clip.in - (cut.to - cut.from) < 0.2) return { clip, keeps: [] as number[][] }
        const same = (k: number[][]) => k.length === 1 && Math.abs(k[0][0] - clip.in) < 1e-3 && Math.abs(k[0][1] - clip.out) < 1e-3
        let keeps = await getKeeps(planId, clip.in, clip.out, [[cut.from, cut.to]], PAD_DEFAULT)
        if (same(keeps)) keeps = await getKeeps(planId, clip.in, clip.out, [[cut.from, cut.to]], 1)
        return { clip, keeps: same(keeps) ? null : keeps }
      }))
      const base = current()
      if (!base || plans.some((x) => { const now = base.clips.find((c) => c.id === x.clip.id); return !now || now.in !== x.clip.in || now.out !== x.clip.out })) return t('editor.tr.changed')
      let next = base
      for (const x of plans) {
        if (x.keeps === null) continue
        next = x.keeps.length === 0 ? removeClip(next, x.clip.id) : replaceWithRanges(next, x.clip.id, x.keeps, nextClipId)
      }
      if (next === base) return t(plans.every((x) => x.keeps === null) ? 'editor.mark.tooShort' : 'editor.mark.cant')
      nextLabel.current = label.gap !== null ? t('editor.tr.deletedGap', { sec: (Math.round(label.gap * 10) / 10).toFixed(1) }) : t('editor.tr.deleted', { text: label.text })
      update(next)
      if (current() !== next) {
        nextLabel.current = null
        return t('editor.ai.err')
      }
      return null
    } catch (e) {
      return e instanceof Error ? e.message : String(e)
    }
  }
  const fixWord = (key: string, text: string, original: string) => {
    const base = current()
    if (base && !locked) update(setWordFix(base, key, text, original))
  }
  const canUndo = hist.current.past.length > 0
  const canRedo = hist.current.future.length > 0

  return (
    // 2 Dec 2026 (option B in docs/design-review/video-editor-start-options): the AI editor is the core. It is a full-height
    // column on the left (about 28%); the video sits top right (60%) and the timeline under it (40%). The right-hand tool
    // panel is switched off (SIDE_PANEL); its tools are reached by asking the AI editor.
    <div className="cv-ed cv-ed-full cv-ed-pro cv-ed-ai nokey">
      <div className="cv-ed-main">
        {/* The left column is the chat only, open from the start, so the conversation is always there. */}
        <aside className="cv-ed-left">
          <header className="cv-ed-top">
            <button type="button" className="cv-ed-ib" aria-label={t('editor.back')} title={t('editor.back')} onClick={onBack}>
              <Icon name="back" />
            </button>
            <nav className="cv-ed-crumb" aria-label={t('editor.crumb')}>
              {client?.name && <span className="cv-ed-crumb-dim">{client.name}</span>}
              {client?.name && <span className="cv-ed-crumb-dim" aria-hidden="true">/</span>}
              <b>{t('editor.crumb')}</b>
              {selClip && <span className="cv-ed-crumb-dim">· {nameOf(selClip)}</span>}
            </nav>
          </header>
          <ChatPanel
            planId={planId}
            readOnly={locked}
            getProject={current}
            onApply={applyAi}
            lastAiLabel={aiUndo?.label ?? null}
            onUndo={undoAi}
            project={project}
            start={{
              shots: filled.map((s, i) => ({ label: t('editor.start.shot', { n: i + 1, title: shotTitle(s) }), seconds: shotSeconds(s), ready: shotReady(i), frame: slots[i]?.frame, placed: !!s.id && project.clips.some((c) => c.source.shotId === s.id) })),
              useChat: allTakes.length > 0,
              onFill: fill,
              onImport: uploads ? importFootage : null,
            }}
          />
        </aside>
        <div className="cv-ed-right">
        <div className="cv-ed-centre">
            <div className="cv-ed-top-end cv-ed-stage-actions">
              <div className="cv-ed-status" role="status">
                {stale ? (
                  <span className="cv-ed-stale">
                    {t('editor.stale')}{' '}
                    <button type="button" className="btn btn-ghost btn-sm" onClick={reload}>{t('editor.reload')}</button>
                  </span>
                ) : save === 'failed' ? (
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => void flush()}>{t('editor.save.failed')}</button>
                ) : save === 'saving' ? (
                  <span className="cv-ed-save">{t('editor.save.saving')}</span>
                ) : save === 'saved' ? (
                  <span className="cv-ed-save"><Icon name="check" size={12} />{t('editor.save.saved')}</span>
                ) : null}
                {readOnly && <span className="cv-ed-save">{t('editor.readOnly')}</span>}
              </div>
              <button type="button" className="cv-ed-ib" aria-label={t('editor.tp.undo')} title={t('editor.tp.undo')} disabled={locked || !canUndo} onClick={undo}>
                <Icon name="undo" />
              </button>
              <button type="button" className="cv-ed-ib" aria-label={t('editor.tp.redo')} title={t('editor.tp.redo')} disabled={locked || !canRedo} onClick={redo}>
                <Icon name="redo" />
              </button>
              {quick.error && !quick.working && <span className="cv-ed-export-err" role="alert">{quick.error}</span>}
              <button
                type="button"
                className="cv-ed-export-btn"
                data-done={steps.export || undefined}
                aria-busy={quick.working || undefined}
                disabled={locked || quick.working || quick.blocked !== null}
                title={quick.blocked ? t(quick.blocked) : undefined}
                onClick={() => setExportRequest((n) => n + 1)}
              >
                <Icon name="export" />
                {quick.working ? t('editor.export.working') : t('editor.exportMenu')}
              </button>
            </div>

          <div className="cv-ed-player" ref={playerBox}>
            <Player
              ref={player}
              component={Reel}
              inputProps={inputProps}
              durationInFrames={frames}
              compositionWidth={1080}
              compositionHeight={1920}
              fps={30}
              controls={false}
              clickToPlay
              loop={loop}
              playbackRate={rate}
              spaceKeyToPlayOrPause={false}
              style={{ height: '100%', aspectRatio: '9 / 16', maxWidth: '100%' }}
            />
            {safe && <SafeZoneOverlay player={player} host={playerBox} platform={platform} />}
            {quick.working && <ExportProgress progress={cut?.progress ?? 0} step={cut?.step ? serverText(cut.step) : ''} />}
            {project.clips.length === 0 && slots.length > 0 && (
              <div className="cv-ed-sb-frame" aria-hidden="true">
                {slots[0].frame && <video src={slots[0].frame} preload="metadata" muted playsInline tabIndex={-1} />}
                <span className="cv-ed-sb-tag">{t('editor.start.storyboardTag', { n: 1 })}</span>
                <span className="cv-ed-sb-hint">{t('editor.a.playsHere')}</span>
              </div>
            )}
          </div>
          {/* over the player, never over the tabs; always mounted, so a running export keeps being followed while closed */}
          <div id="cv-ed-export" className="cv-ed-export-pop" hidden={!exportOpen} onKeyDown={(e) => e.key === 'Escape' && setExportOpen(false)}>
            <ExportOptions
              project={project}
              planId={planId}
              seconds={total}
              warnings={zoneWarnings}
              safe={safe}
              readOnly={locked}
              hasMusic={!!musicFile}
              onSafe={setSafe}
              onProject={update}
              onShow={(sec) => seek(Math.round(sec * 30))}
              flush={flush}
            />
            <ExportBar ideaId={ideaId} clientId={clientId} focus={focus} edit={edit} timeline={timeline} readOnly={locked} brandKey={`${kit?.logo ?? ''}|${kit?.color ?? ''}|${kit?.font ?? ''}`} musicKey={musicKey} linesKey={JSON.stringify(lines)} onCut={setCut} request={exportRequest} onQuick={setQuick} />
          </div>
        </div>
        {SIDE_PANEL && <div className="cv-ed-side" aria-label={t('editor.inspector')}>
          <ToolTabs tool={tool} onTool={openTool} done={done} />
          <div className="cv-ed-panel" role="tabpanel" id={`cv-ed-panel-${tool}`} aria-labelledby={`cv-ed-tab-${tool}`}>
            <h2 className="cv-ed-panel-head">{t(tool === 'footage' ? 'editor.footage.title' : TOOL_LABEL[tool])}</h2>
            {/* picking a take here selects its clip on the timeline but stays on the footage */}
            {tool === 'footage' && (
              <ShotClips uploads={uploads} shots={filled} project={project} sources={shotSources} error={sourceError} gens={gens} takes={allTakes} planId={planId} onTakes={setFreshTakes} full={full} locked={locked} timeline={timeline} selected={selected} onSelect={(id) => {
                setSelection({ lane: 'video', id })
                const at = project.clips.findIndex((c) => c.id === id) // the preview shows the clip that was picked
                if (at >= 0) seek(Math.round(clipStartsAt[at] * FPS))
              }} />
            )}
            {tool === 'transcript' && (
              <Transcript
                groups={groups}
                notice={trNotice}
                nameOf={(id) => { const c = project.clips.find((x) => x.id === id); return c ? nameOf(c) : '' }}
                seconds={frame / FPS}
                playing={playing}
                readOnly={locked}
                onSeek={(sec) => seek(Math.min(frames - 1, Math.ceil(sec * FPS - 1e-6)))}
                onDelete={cutWords}
                onFix={fixWord}
              />
            )}
            {tool === 'clips' && (
              <ClipSettings
                project={project}
                clip={selClip}
                name={selClip ? nameOf(selClip) : ''}
                sourceDuration={selClip ? (byKey[sourceKey(selClip.source)]?.duration ?? clipLength(selClip) + selClip.in) : 0}
                silent={selClip ? byKey[sourceKey(selClip.source)]?.hasAudio === false : false}
                nodeId={selClip ? nodeOf(selClip) : null}
                readOnly={locked}
                onProject={update}
                onJump={onJumpToNode}
              />
            )}
            {tool === 'ai' && (
              <AiTool
                planId={planId}
                project={project}
                clip={selClip}
                shots={filled}
                gens={gens}
                takes={allTakes}
                durations={Object.fromEntries((sources ?? []).map((s) => [s.key, s.duration]))}
                readOnly={locked}
                undo={aiUndo}
                log={aiLog}
                captionLines={pageLines}
                firstCut={firstCut}
                onFirstCut={(log, label, clips) => setFirstCut({ log, label, anchors: log.map((e) => anchorAt(clips, e.at)) })}
                onSeek={seek}
                onApply={applyAi}
                onUndo={undoAi}
                onPreview={preview}
              />
            )}
            {tool === 'text' && <TextTool project={project} seconds={frame / 30} readOnly={locked} onProject={update} picked={selection?.lane === 'text' ? selection.id : null} onPick={(id) => setSelection({ lane: 'text', id })} />}
            {tool === 'captions' && <CaptionTool project={project} lines={lines} shotIds={filled.flatMap((s) => (s.id ? [s.id] : []))} words={words} readOnly={locked} onProject={update} planId={planId} onAi={applyAi} undo={aiUndo} onUndo={undoAi} selected={selection?.lane === 'captions' ? selection.id : null} />}
            {tool === 'voice' && (
              <VoiceTool
                ideaId={ideaId}
                project={project}
                current={current}
                flush={flush}
                voices={voices}
                adopt={adoptVoice}
                tts={{ busy: ttsBusy, error: ttsError, run: runTts }}
                pending={pending}
                onImport={importPending}
                onVoiceGone={(id) => setVoices((cur) => Object.fromEntries(Object.entries(cur).filter(([k]) => k !== id)))}
                lineTexts={filled.map((s) => s.line ?? '')}
                readOnly={locked}
                onProject={update}
                selected={selection?.lane === 'voice' ? selection.id : null}
              />
            )}
            {tool === 'music' && <MusicTool ideaId={ideaId} project={project} file={musicFile} onFile={(f) => { setMusicFile(f); setMusicKey((n) => n + 1) }} readOnly={locked} onProject={update} />}
            {tool === 'brand' && <BrandTool client={client} project={project} readOnly={locked} onProject={update} />}
          </div>
        </div>}
        <div className="cv-ed-lower">
      <Transport
        playing={playing}
        frame={frame}
        frames={frames}
        rate={rate}
        loop={loop}
        muted={pmuted}
        snap={snap}
        safe={safe}
        pxPerSec={pxPerSec}
        canSplit={project.clips.length > 0}
        canDelete={canDelete}
        readOnly={locked}
        onToggle={() => player.current?.toggle()}
        onSeek={seek}
        onRate={setRate}
        onLoop={() => setLoop((v) => !v)}
        onMute={() => (player.current?.isMuted() ? player.current?.unmute() : player.current?.mute())}
        onSnap={() => setSnap((v) => !v)}
        onSafe={() => setSafe((v) => !v)}
        onFullscreen={() => player.current?.requestFullscreen()}
        onFit={fit}
        onZoom={setPx}
        onSplit={split}
        onDelete={removeSelected}
        marks={showMarks}
        markCount={markCount}
        onMarks={() => setShowMarks((v) => !v)}
      />
      <div className="cv-ed-bottom">
        {project.clips.length === 0 && filled.length === 0 && (
          <div className="cv-ed-empty"><p>{ff('composeHint')}</p></div>
        )}
        {skipped.length > 0 && (() => {
          const nums = skipped.map((id) => shots.findIndex((s) => s.id === id) + 1).filter((n) => n > 0)
          return nums.length > 0 && (
            <ul className="cv-ed-skipped" role="status">
              <li>{nums.length === 1 ? t('editor.fill.skipped', { n: nums[0] }) : t('editor.fill.skippedMany', { count: nums.length, range: shotRanges(nums) })}</li>
            </ul>
          )
        })()}
        <Timeline
          project={project}
          lanes={lanes}
          sources={byKey}
          frame={frame}
          readOnly={locked}
          timeline={timeline}
          selection={selection}
          onSelect={select}
          nameOf={nameOf}
          nodeOf={nodeOf}
          onJump={onJumpToNode}
          onProject={update}
          onSeek={seek}
          pxPerSec={pxPerSec}
          snap={snap}
          hidden={laneState(project).hidden}
          muted={laneState(project).muted}
          onHide={(lane) => update(toggleLane(project, 'hidden', lane))}
          onMute={(lane) => update(toggleLane(project, 'muted', lane))}
          duck={project.music && project.music.duck !== false && duck.length ? duck : null}
          scrollRef={tlScroll}
          looks={tl.looks}
          thumbSrc={(takeId, n, version) => (planId ? thumbUrl(planId, takeId, n, version) : '')}
          marks={showMarks ? allMarks : {}}
          pins={showMarks ? pins : []}
          onKeepMark={(m) => setKept((cur) => new Set(cur).add(m.key))}
          onRemoveMark={removeMark}
          musicPeaks={musicPeaks}
          slots={project.clips.length === 0 ? slots : undefined}
          onSlot={uploads && !locked ? (i, files) => uploads.upload(i, files) : undefined}
        />
        <p className="cv-ed-hint">{t('editor.keys2')}</p>
      </div>
        </div>
        </div>
      </div>
    </div>
  )
}

// The right-hand tool panel (Footage, Clips, AI suggestions, Text, Captions, Voiceover, Music, Brand, Transcript) is off
// since 2 Dec 2026: the AI editor is the way to change the video. Its code stays so it can come back.
const SIDE_PANEL = false
const shotTitle = (s: Shot) => (s.shot ?? '').split('.')[0].trim().slice(0, 40)
const shotSeconds = (s: Shot) => {
  const [a, b] = (s.time ?? '').replace(/s$/, '').split(/[-–]/).map(parseFloat)
  return Number.isFinite(a) && Number.isFinite(b) && b > a ? b - a : null
}

const LANE_TOOL: Record<LaneId, Tool> = { video: 'clips', text: 'text', captions: 'captions', voice: 'voice', music: 'music' }

// Over the preview while an export runs: the render's percent and step. The number climbs smoothly toward the real
// progress instead of jumping, the way a progress bar on a real site does (7 Dec 2026).
function ExportProgress({ progress, step }: { progress: number; step: string }) {
  const [shown, setShown] = useState(0)
  const target = Math.min(99, Math.round(progress * 100))
  useEffect(() => {
    const timer = window.setInterval(() => setShown((n) => (n < target ? n + 1 : n)), 60)
    return () => window.clearInterval(timer)
  }, [target])
  return (
    <div className="cv-ed-exporting" role="status" aria-live="polite">
      <div className="cv-ed-exporting-card">
        <span className="cv-ed-exporting-pct">{shown}%</span>
        <span className="cv-ed-exporting-bar"><span style={{ width: `${shown}%` }} /></span>
        <span className="cv-ed-exporting-step">{step || t('editor.export.working')}</span>
      </div>
    </div>
  )
}
