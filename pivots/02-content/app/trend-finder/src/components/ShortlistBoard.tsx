import { useEffect, useRef, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import { createPortal } from "react-dom";
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  pointerWithin,
  rectIntersection,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import type {
  Announcements,
  CollisionDetection,
  DragEndEvent,
  DragStartEvent,
} from "@dnd-kit/core";
import type { Client, Format, IdeaStatus, SavedIdea, Video } from "../types";
import type { Decision } from "../lib/memory";
import { useApp, useManagerName } from "../lib/appContext";
import { t } from "../lib/i18n";
import { createShareLink, revokeClientLinks } from "../lib/share";
import { patchFor, stepOf } from "../lib/steps.ts";
import { progressLabel } from "../lib/research.ts";
import { useProduction } from "../lib/production.ts";
import { PlanCard, PlanCardBody } from "./plans/PlanCard";
import { PlanColumn } from "./plans/PlanColumn";
import {
  COLUMNS,
  columnKeys,
  columnTitle,
  planName,
  shotsOf,
  stepOfColumn,
} from "./plans/moves";
import type { Column } from "./plans/moves";
import { ConfirmDelete } from "./plans/ConfirmDelete";
import { ReviewLinkDialog } from "./plans/ReviewLinkDialog";

// A Home pipeline chip names an idea status; the board's columns group the steps.
const columnForStatus: Record<IdeaStatus, Column> = {
  saved: "planning",
  waiting: "waiting",
  approved: "approved",
  rejected: "planning",
};

interface Props {
  client: Client;
  // Ideas for every client; the board shows this client's.
  ideas: SavedIdea[];
  videoById: Map<string, Video>;
  formatById: Map<string, Format>;
  onChangeIdeas: Dispatch<SetStateAction<SavedIdea[]>>;
  // The manager's decision (approve / send back), saved to client memory like Review does.
  onDecide: (ideaId: string, d: Decision) => void;
  onOpenPlan: (ideaId: string) => void;
  // Opens an approved plan's canvas with the editor showing.
  onMakeVideo: (ideaId: string) => void;
  onFindMore: () => void;
  onReview: () => void;
  // Videos in this client's Research sheet: their cards get a "From research" link to the Research tab.
  inResearch?: Set<string>;
  // Video id → which of the client's videos (1 to 12) it is filed under in Research.
  videoNoById?: Map<string, number>;
  // The Research video's title, shown as the plan card's title when the plan is filed under one.
  videoTitleById?: Map<string, string>;
  // The client's videos as Research lists them; one with no plan yet gets a "No plan yet" card in Still planning.
  researchVideos?: { number: number; title: string }[];
  onOpenResearch?: () => void;
  // Stage to scroll to when opened from a Home pipeline chip; cleared once done.
  focus?: IdeaStatus | null;
  onFocusDone?: () => void;
}

// Mouse and touch: the column under the pointer. Keyboard drags have no pointer, so use overlap instead.
const collision: CollisionDetection = (args) =>
  args.pointerCoordinates ? pointerWithin(args) : rectIntersection(args);

const reducedMotion = () =>
  window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

// One client's plans as a Kanban board (the Plans tab): Still planning → Waiting for approval → Approved, ready to
// film. Approved plans stay in that column while they are filmed, edited and posted (the stage menu on the card
// shows where each one is). Which column a plan is in is
// worked out from its data (lib/steps.ts). Any card can move to any column, both ways, with or without shots: Waiting
// sends it, Approved approves it (manager only), and Still planning takes the send or the approval back.
export function ShortlistBoard(p: Props) {
  const [dragId, setDragId] = useState<string | null>(null);
  // A plan dropped on Waiting without shots: it stays put and says why.
  // What the last move did, for screen readers.
  const [said, setSaid] = useState("");
  const focusAfter = useRef<string | null>(null);
  const canDecide = useApp().role === "manager";
  const manager = useManagerName();
  // The approved plan (and where it is going) waiting for "Continue?" before its approval is taken back.
  // The plan whose bin was clicked: a pop-up asks before it is deleted.
  const [toDelete, setToDelete] = useState<string | null>(null);
  // The review-link pop-up, opened from "Get review link" on a waiting card.
  const [linkOpen, setLinkOpen] = useState(false);
  // The approver's link for the client being shown: null url = turned off here.
  const [link, setLink] = useState<{ clientId: string; url: string | null } | null>(null);
  const [linkError, setLinkError] = useState("");
  const [copied, setCopied] = useState(false);

  // One card per Research video (1 Dec 2026): when a video has more than one plan, only the one furthest along
  // shows (approved, then waiting, then still planning). The others stay saved, just not on the board.
  const RANK: Record<string, number> = { approved: 3, waiting: 2, saved: 1 };
  const all = p.ideas.filter((i) => i.clientId === p.client.id);
  const lead = new Map<number, SavedIdea>();
  for (const i of all) {
    const n = p.videoNoById?.get(i.videoId);
    if (n === undefined) continue;
    const held = lead.get(n);
    if (!held || (RANK[i.status] ?? 0) > (RANK[held.status] ?? 0)) lead.set(n, i);
  }
  const mine = all.filter((i) => {
    const n = p.videoNoById?.get(i.videoId);
    return n === undefined || lead.get(n)?.id === i.id;
  });
  // "No plan yet" cards for Research videos without a plan: hidden for now (1 Dec 2026). Set to true to bring them back.
  const SHOW_NO_PLAN = false;
  const noPlan = SHOW_NO_PLAN
    ? (p.researchVideos ?? []).filter((r) => !lead.has(r.number)).sort((a, b) => a.number - b.number)
    : [];
  const signalsById = useProduction(p.client.id);
  const formatOf = (i: SavedIdea) =>
    p.formatById.get(p.videoById.get(i.videoId)?.formatId ?? "");
  const nameOf = (i?: SavedIdea) => {
    const v = i && p.videoById.get(i.videoId);
    return v ? planName(v, formatOf(i)) : t("plan.board.thePlan");
  };
  // Everything a card needs, worked out once per render.
  const infoOf = (i: SavedIdea) => {
    const shots = shotsOf(i, formatOf(i));
    const sig = signalsById[i.id] ?? {};
    const step = stepOf(i, shots, sig);
    // The column follows the plan's approval status, so a move always lands where it was dropped, even for a plan
    // with a finished or posted video (1 Dec 2026: cards are always draggable, from any column to any other).
    const column: Column = i.status === "waiting" ? "waiting" : i.status === "approved" ? "approved" : "planning";
    // Any other column, for every role (1 Dec 2026). Taking an approval back still asks first (move()).
    const targets = COLUMNS.filter((c) => c !== column);
    return { step, column, targets };
  };
  const infos = new Map(mine.map((i) => [i.id, infoOf(i)]));
  const byDue = (a: SavedIdea, b: SavedIdea) => a.dueDate.localeCompare(b.dueDate);
  const inColumn = (c: Column) => mine.filter((i) => infos.get(i.id)?.column === c);
  const lists: Record<Column, SavedIdea[]> = {
    // In Research's order (Video 1, 2, …); plans not filed under a Research video follow, by due date.
    planning: inColumn("planning").sort((a, b) => (p.videoNoById?.get(a.videoId) ?? 1e9) - (p.videoNoById?.get(b.videoId) ?? 1e9) || byDue(a, b)),
    waiting: inColumn("waiting").sort((a, b) => (a.sentAt ?? 0) - (b.sentAt ?? 0) || byDue(a, b)),
    // Every approved plan, whatever its production stage.
    approved: inColumn("approved").sort(byDue),
  };
  const approvedCount = mine.filter((i) => i.status === "approved").length;
  const progress = Math.min(approvedCount / Math.max(p.client.monthlyTarget, 1), 1) * 100;
  const shownLink = link?.clientId === p.client.id ? link.url : null;
  const dragging = mine.find((i) => i.id === dragId);
  const dragTargets = dragging ? (infos.get(dragging.id)?.targets ?? null) : null;

  // Opened from a pipeline chip: bring that stage into view (after App's scroll-to-top on screen change).
  const { focus, onFocusDone } = p;
  useEffect(() => {
    if (!focus) return;
    const frame = requestAnimationFrame(() => {
      document
        .getElementById(`board-${columnForStatus[focus]}`)
        ?.scrollIntoView({ block: "start", inline: "start" });
      onFocusDone?.();
    });
    return () => cancelAnimationFrame(frame);
  }, [focus, onFocusDone]);

  // After a move the card re-renders in its new column: keep keyboard focus on it.
  useEffect(() => {
    const id = focusAfter.current;
    if (!id) return;
    focusAfter.current = null;
    requestAnimationFrame(() =>
      document.querySelector<HTMLElement>(`[data-plan="${id}"]`)?.focus(),
    );
  });

  const sensors = useSensors(
    // A small distance (mouse) or a short hold (touch) so clicks on "Open plan" and scrolling still work.
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 180, tolerance: 8 },
    }),
    useSensor(KeyboardSensor, { coordinateGetter: columnKeys }),
  );

  const update = (
    ids: Set<string>,
    patch: (i: SavedIdea) => Partial<SavedIdea>,
  ) =>
    p.onChangeIdeas((prev) =>
      prev.map((i) => (ids.has(i.id) ? { ...i, ...patch(i) } : i)),
    );

  // Making the link again returns the client's existing one, so this is safe to call more than once.
  const makeLink = () => {
    setLinkError("");
    createShareLink(p.client.id)
      .then((l) => setLink({ clientId: p.client.id, url: l.url }))
      .catch((e: Error) => setLinkError(e.message));
  };
  const turnOff = () => {
    setLinkError("");
    revokeClientLinks(p.client.id)
      .then(() => setLink({ clientId: p.client.id, url: null }))
      .catch((e: Error) => setLinkError(e.message));
  };
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(shownLink ?? "");
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setLinkError(t("plan.board.copyFailed"));
    }
  };

  // Send for approval (dragging a card into Waiting for approval). The due date and the note to the approver are
  // set on the plan page. A plan with no shots of its own keeps the ones it shows now (none for a saved idea), so it
  // still reads "No shots yet" instead of borrowing the original video's shots.
  const send = (ids: Set<string>) => {
    const sentAt = Date.now();
    update(ids, (i) => ({
      status: "waiting",
      sentAt,
      rejectReason: undefined,
      rejectTags: undefined,
      ...(i.shots ? {} : { shots: shotsOf(i, formatOf(i)) }),
    }));
  };

  const remove = (id: string) =>
    p.onChangeIdeas((prev) => prev.filter((i) => i.id !== id));

  // Every move (mouse, touch, keyboard drag or the Move to menu) comes through here. A move only does what the
  // plan can really do (send, approve, stage); the card then lands in the step its data says.
  // Moves apply at once, with no confirm step, from any column to any other (1 Dec 2026).
  const move = (idea: SavedIdea, to: Column) => {
    if (!infos.get(idea.id)?.targets.includes(to)) return; // only its own column
    apply(idea, to);
  };
  const apply = (idea: SavedIdea, to: Column) => {
    const name = nameOf(idea);
    if (to === "planning") {
      backToPlanning(idea);
      setSaid(t("plan.board.said.moved", { name, step: columnTitle(to) }));
      return;
    }
    const step = stepOfColumn(to);
    if (step === "filming" && idea.status !== "approved") {
      // Approve (any role can drag to Approved). From Still planning too, so it skips patchFor, which
      // only approves waiting plans. Keep the shots it shows now, so a plan approved with none reads "No shots yet".
      if (!idea.shots) update(new Set([idea.id]), () => ({ shots: shotsOf(idea, formatOf(idea)) }));
      p.onDecide(idea.id, { kind: "approved" });
    } else {
      const patch = step && patchFor(idea, step, signalsById[idea.id] ?? {}, canDecide);
      if (!step || !patch) return;
      if (step === "storyboard" && idea.status !== "approved") send(new Set([idea.id]));
      else update(new Set([idea.id]), () => patch);
    }
    focusAfter.current = idea.id;
    setSaid(t("plan.board.said.moved", { name, step: columnTitle(to) }));
  };

  // Back to Still planning (from waiting or approved): it returns to the team's list with the shots written so far,
  // ready to send again. Moving out of Approved undoes the approval and the production stage.
  const backToPlanning = (idea: SavedIdea) => {
    update(new Set([idea.id]), () => ({
      status: "saved",
      sentAt: undefined,
      rejectReason: undefined,
      rejectTags: undefined,
      approvedAt: undefined,
      managerNote: undefined,
      shotComments: undefined,
      stage: undefined,
      postedAt: undefined,
      shots: shotsOf(idea, formatOf(idea)),
    }));
    focusAfter.current = idea.id;
  };
  const ideaOf = (id: string | number) => mine.find((i) => i.id === id);
  const announcements: Announcements = {
    onDragStart: ({ active }) => t("plan.board.ann.pickedUp", { name: nameOf(ideaOf(active.id)) }),
    onDragOver: ({ active, over }) =>
      over
        ? t("plan.board.ann.over", { name: nameOf(ideaOf(active.id)), step: columnTitle(over.id as Column) })
        : t("plan.board.ann.notOver", { name: nameOf(ideaOf(active.id)) }),
    // The board's own status line says what the drop did.
    onDragEnd: () => undefined,
    onDragCancel: ({ active }) =>
      t("plan.board.ann.cancel", { name: nameOf(ideaOf(active.id)) }),
  };

  const onDragStart = ({ active }: DragStartEvent) => {
    setDragId(String(active.id));
  };
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    setDragId(null);
    const idea = ideaOf(active.id);
    if (!idea) return;
    const here = infos.get(idea.id)?.column ?? "planning";
    if (over && over.id !== here) move(idea, over.id as Column);
    else setSaid(t("plan.board.said.stayed", { name: nameOf(idea), step: columnTitle(here) }));
  };

  const card = (idea: SavedIdea) => {
    const v = p.videoById.get(idea.videoId);
    if (!v) return null;
    const info = infos.get(idea.id);
    if (!info) return null;
    return (
      <li key={idea.id}>
        <PlanCard
          idea={idea}
          video={v}
          format={p.formatById.get(v.formatId)}
          videoNo={p.videoNoById?.get(idea.videoId)}
          title={p.videoTitleById?.get(idea.videoId)}
          column={info.column}
          targets={info.targets}
          onOpenPlan={() => p.onOpenPlan(idea.id)}
          onRemove={() => setToDelete(idea.id)}
          cutSentBack={signalsById[idea.id]?.cutSentBack}
          actions={
            <>
              {/* "Make the video" (approved) and "Take back" (waiting) were removed from the cards (1 Dec 2026);
                  a plan can still be dragged back to Still planning. */}
              {idea.status === "waiting" && (
                <button
                  type="button"
                  className="board-card-link"
                  onClick={() => {
                    setCopied(false);
                    setLinkOpen(true);
                    if (!shownLink) makeLink();
                  }}
                >
                  {/* A link icon and grey text, no button fill (1 Dec 2026). */}
                  <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M10 13a5 5 0 0 0 7.07 0l3-3a5 5 0 0 0-7.07-7.07l-1.5 1.5" />
                    <path d="M14 11a5 5 0 0 0-7.07 0l-3 3a5 5 0 0 0 7.07 7.07l1.5-1.5" />
                  </svg>
                  {t("plan.board.getLink")}
                </button>
              )}
            </>
          }
        />
      </li>
    );
  };

  const empty: Record<Column, string> = {
    planning: t("plan.board.empty.idea"),
    waiting: canDecide ? t("plan.board.empty.storyboardManager") : t("plan.board.empty.storyboardTeam", { manager }),
    approved: canDecide ? t("plan.board.empty.filmingManager") : t("plan.board.empty.filmingTeam", { manager }),
  };

  const extra: Partial<Record<Column, React.ReactNode>> = {
    // The review link is on each waiting card. Only the manager gets a button here, to review the waiting plans;
    // team members no longer see "Preview as {manager}".
    waiting:
      canDecide && lists.waiting.length > 0 ? (
        <div className="board-link">
          <button className="btn btn-ghost btn-sm board-review" onClick={p.onReview}>
            {t("plan.board.review", { n: lists.waiting.length })}
          </button>
        </div>
      ) : undefined,
  };
  const dragVideo = dragging && p.videoById.get(dragging.videoId);
  const motion = !reducedMotion();

  return (
    <section className="client board">
      <header className="client-head">
        <div>
          <h1>{t("plan.board.title")}</h1>
          <p className="muted plans-intro">{t("plan.board.intro")}</p>
          {/* This month's approvals as a progress bar under the intro (was a ring on the right, 1 Dec 2026). */}
          <div className="plans-progress">
            <span className="plans-progress-text">
              <span className="plans-progress-num">{approvedCount}</span>{" "}
              <span className="muted">{progressLabel(approvedCount, p.client.monthlyTarget)}</span>{" "}
              <span className="muted">{t("plan.board.approvedThisMonth")}</span>
            </span>
            <div
              className="plans-progress-track"
              role="progressbar"
              aria-label={t("plan.board.approvedThisMonth")}
              aria-valuemin={0}
              aria-valuemax={p.client.monthlyTarget}
              aria-valuenow={Math.min(approvedCount, p.client.monthlyTarget)}
            >
              <span className="plans-progress-fill" style={{ width: `${progress}%` }} />
            </div>
          </div>
        </div>
      </header>

      {/* The three columns always show, even with no plans yet: each empty column says what goes there. */}
      <DndContext
          sensors={sensors}
          collisionDetection={collision}
          accessibility={{
            announcements,
            screenReaderInstructions: { draggable: t("plan.board.instructions") },
          }}
          onDragStart={onDragStart}
          onDragEnd={onDragEnd}
          onDragCancel={() => setDragId(null)}
        >
          <div className={`plans-board pb-board${dragging ? " is-dragging" : ""}`}>
            {COLUMNS.map((c) => (
              <PlanColumn
                key={c}
                column={c}
                count={lists[c].length + (c === "planning" ? noPlan.length : 0)}
                canDrop={dragTargets ? dragTargets.includes(c) : null}
                empty={empty[c]}
                extra={extra[c]}
              >
                {lists[c].length || (c === "planning" && noPlan.length) ? (
                  <ul className="board-list">
                    {lists[c].map((i) => card(i))}
                    {c === "planning" && noPlan.map((r) => (
                      <li key={`research-${r.number}`}>
                        <div className="board-card plans-card plans-card-empty">
                          <span className="plans-card-empty-frame" aria-hidden="true" />
                          <div className="board-card-body">
                            <span className="plans-card-videono">{t("plan.card.videoNo", { n: r.number })}</span>
                            <strong className="plans-card-hook">{r.title}</strong>
                            <span className="plans-card-handle">{t("plan.card.noPlan")}</span>
                          </div>
                          {p.onOpenResearch && (
                            <div className="board-card-actions">
                              <button type="button" className="btn btn-primary btn-sm" onClick={p.onOpenResearch}>{t("plan.card.addInResearch")}</button>
                            </div>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : undefined}
              </PlanColumn>
            ))}
          </div>
          {linkOpen && (
            <ReviewLinkDialog
              manager={manager}
              url={shownLink}
              error={linkError}
              copied={copied}
              onCopy={copyLink}
              onTurnOff={turnOff}
              onClose={() => setLinkOpen(false)}
            />
          )}
          {toDelete && (
            <ConfirmDelete
              name={nameOf(p.ideas.find((i) => i.id === toDelete))}
              onCancel={() => setToDelete(null)}
              onConfirm={() => {
                remove(toDelete);
                setToDelete(null);
              }}
            />
          )}
          <p className="sr-only" role="status" aria-live="polite">
            {said}
          </p>
          {createPortal(
            <DragOverlay
              dropAnimation={
                motion
                  ? { duration: 200, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" }
                  : null
              }
            >
              {dragging && dragVideo ? (
                <div className="board-card plans-card plans-card-lifted">
                  <PlanCardBody
                    idea={dragging}
                    video={dragVideo}
                    format={formatOf(dragging)}
                    videoNo={p.videoNoById?.get(dragging.videoId)}
                    title={p.videoTitleById?.get(dragging.videoId)}
                    cutSentBack={signalsById[dragging.id]?.cutSentBack}
                  />
                </div>
              ) : null}
            </DragOverlay>,
            document.body,
          )}
        </DndContext>
    </section>
  );
}
