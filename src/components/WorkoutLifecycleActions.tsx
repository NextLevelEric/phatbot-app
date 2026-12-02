"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { parseLocalCompletionTime, type WorkoutAction } from "@/features/workouts/workoutLifecycle";

const primary = "min-h-12 rounded-xl bg-white px-4 py-2 font-black text-black disabled:opacity-40";
const secondary = "min-h-11 rounded-xl border border-zinc-700 px-3 py-2 text-sm font-bold text-zinc-200 disabled:opacity-40";
const destructive = "min-h-11 rounded-xl border border-red-400/45 px-3 py-2 text-sm font-bold text-red-300 disabled:opacity-40";

type ActionProps = {
  busy: boolean;
  issue: string;
  message: string;
  perform: (action: WorkoutAction, completionTime?: string) => Promise<boolean>;
};

export function ActiveWorkoutActions({
  busy, issue, message, perform, paused, setCount, exerciseCount, skippedCount, saveNotes,
}: ActionProps & {
  paused: boolean;
  setCount: number;
  exerciseCount: number;
  skippedCount: number;
  saveNotes: () => void;
}) {
  const [prompt, setPrompt] = useState<"complete" | "cancel" | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const safeButton = useRef<HTMLButtonElement>(null);
  const promptTrigger = useRef<HTMLElement | null>(null);
  const moreActions = useRef<HTMLElement>(null);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (prompt && !element.open) {
      element.showModal();
      safeButton.current?.focus();
    } else if (!prompt && element.open) {
      element.close();
      promptTrigger.current?.focus();
    }
  }, [prompt]);

  async function submit(action: WorkoutAction) {
    if (await perform(action)) setPrompt(null);
  }

  const completeLabel = skippedCount ? `Complete Workout · Skip ${skippedCount}` : "Complete Workout";

  return (
    <section aria-label="Workout actions" className="sticky top-[env(safe-area-inset-top)] z-30 grid gap-2 rounded-2xl border border-zinc-700 bg-black px-3 py-3 shadow-lg">
      <button type="button" disabled={busy || !!issue} onClick={event => {
        promptTrigger.current = event.currentTarget;
        setPrompt("complete");
      }} className={primary}>Complete Workout</button>
      <div className="grid grid-cols-2 gap-2">
        <button type="button" disabled={busy} onClick={() => void submit(paused ? "resume" : "pause")} className={secondary}>
          {paused ? "Resume Workout" : "Pause Workout"}
        </button>
        <details className="relative">
          <summary ref={moreActions} className={`flex cursor-pointer list-none items-center justify-center ${secondary}`}>More actions</summary>
          <div className="absolute right-0 top-full mt-1 grid w-44 gap-2 rounded-xl border border-zinc-700 bg-black p-2 shadow-xl">
            {!paused && <button type="button" disabled={busy} onClick={event => { event.currentTarget.closest("details")?.removeAttribute("open"); saveNotes(); }} className={secondary}>Save Notes</button>}
            <button type="button" disabled={busy} onClick={event => {
              promptTrigger.current = moreActions.current;
              event.currentTarget.closest("details")?.removeAttribute("open");
              setPrompt("cancel");
            }} className={destructive}>Cancel Workout…</button>
          </div>
        </details>
      </div>
      {(message || issue || paused) && <p role="status" className="text-sm text-zinc-300">{message || issue || "Workout paused. Your sets are saved."}</p>}
      <dialog
        ref={dialog}
        aria-labelledby="workout-action-title"
        aria-describedby="workout-action-description"
        onCancel={event => { event.preventDefault(); if (!busy) setPrompt(null); }}
        className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem-env(safe-area-inset-top)-env(safe-area-inset-bottom))] w-[min(28rem,calc(100%-2rem))] overflow-y-auto rounded-2xl border border-zinc-700 bg-zinc-950 p-5 text-white backdrop:bg-black/75"
      >
        <h2 id="workout-action-title" className="text-xl font-black">{prompt === "complete" ? "Ready to finish?" : "What would you like to do?"}</h2>
        <p id="workout-action-description" className="mt-2 text-sm text-zinc-300">
          {prompt === "complete"
            ? skippedCount
              ? `${skippedCount} exercise${skippedCount === 1 ? " has" : "s have"} no logged sets and will be marked skipped in your report.`
              : "Finish this workout and open your report."
            : setCount
              ? `You’ve logged ${setCount} set${setCount === 1 ? "" : "s"} across ${exerciseCount} exercise${exerciseCount === 1 ? "" : "s"}. If you cancel, you can restore this workout from History.`
              : "This workout has no logged sets. If you cancel, you can still resume it from History."}
        </p>
        {message && <p role="status" className="mt-3 text-sm text-zinc-300">{message}</p>}
        {busy && <p role="status" className="mt-3 text-sm text-zinc-300">Saving workout…</p>}
        <div className="mt-4 grid gap-2">
          {!issue && <button type="button" disabled={busy} onClick={() => void submit("complete")} className={primary}>{completeLabel}</button>}
          <button ref={safeButton} type="button" disabled={busy} onClick={() => setPrompt(null)} className={secondary}>{paused ? "Keep Paused" : "Keep Training"}</button>
          {prompt === "cancel" && <>
            {!paused && setCount > 0 && <button type="button" disabled={busy} onClick={() => void submit("pause")} className={secondary}>Pause Workout</button>}
            <button type="button" disabled={busy} onClick={() => void submit("cancel")} className={destructive}>Cancel Workout</button>
          </>}
        </div>
      </dialog>
    </section>
  );
}

export function CancelledWorkoutActions({
  busy, issue, message, perform, justCancelled, cancelledAt, startedAt,
}: ActionProps & { justCancelled: boolean; cancelledAt: string | null; startedAt: string }) {
  const [time, setTime] = useState("");
  const [timeError, setTimeError] = useState("");
  const [useCustomTime, setUseCustomTime] = useState(false);
  const needsTime = !cancelledAt || useCustomTime;
  const title = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (justCancelled) title.current?.focus({ preventScroll: true });
  }, [justCancelled]);

  return (
    <section className="grid gap-3 rounded-2xl border border-zinc-700 bg-zinc-950 p-5">
      <h2 ref={title} tabIndex={-1} className="text-xl font-black">Workout cancelled</h2>
      <p className="text-sm text-zinc-300">Your logged sets and saved notes are still here.</p>
      {message && <p role="alert" className="text-sm text-zinc-200">{message}</p>}
      {busy && <p role="status" className="text-sm text-zinc-300">Saving workout…</p>}
      {justCancelled ? (
        <button type="button" disabled={busy} onClick={() => void perform("undo")} className={primary}>Undo Cancellation</button>
      ) : (
        <button type="button" disabled={busy} onClick={() => void perform("resume")} className={secondary}>Resume Workout</button>
      )}
      {!issue && (
        <form className="grid gap-3 border-t border-zinc-800 pt-3" onSubmit={event => {
          event.preventDefault();
          if (busy) return;
          const completionTime = needsTime ? parseLocalCompletionTime(time) : undefined;
          if (completionTime === null) {
            setTimeError("Enter a valid completion date and time in your device’s time zone.");
            return;
          }
          setTimeError("");
          void perform("complete", completionTime);
        }}>
          {cancelledAt && (
            <>
              {!needsTime && <p className="text-sm text-zinc-300">Completion will be recorded at the cancellation time, {new Date(cancelledAt).toLocaleString()}.</p>}
              <label className="flex min-h-11 items-center gap-2 text-sm text-zinc-300">
                <input type="checkbox" checked={useCustomTime} disabled={busy} onChange={event => {
                  setUseCustomTime(event.target.checked);
                  setTimeError("");
                }} />
                Use a different completion time
              </label>
            </>
          )}
          {needsTime && (
            <label className="grid gap-2 text-sm text-zinc-300">
              Enter the completion date and time in your device’s time zone. This workout started {new Date(startedAt).toLocaleString()}.
              <input type="datetime-local" required value={time} disabled={busy} aria-invalid={!!timeError} aria-describedby={timeError ? "recovery-date-error" : undefined} onChange={event => {
                setTime(event.target.value);
                setTimeError("");
              }} className="min-h-11 min-w-0 rounded-xl border border-zinc-700 bg-black px-3 text-white [color-scheme:dark]" />
            </label>
          )}
          {timeError && <p id="recovery-date-error" role="alert" className="text-sm text-red-300">{timeError}</p>}
          <button disabled={busy} className={justCancelled ? secondary : primary}>Mark as Completed</button>
        </form>
      )}
      <div className="flex flex-wrap gap-4 text-sm font-bold">
        <Link href="/reports#cancelled-workouts" className="flex min-h-11 items-center text-zinc-300">Workout History</Link>
        <Link href="/" className="flex min-h-11 items-center text-zinc-300">Go Home</Link>
      </div>
    </section>
  );
}
