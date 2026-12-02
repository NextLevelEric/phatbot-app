"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase";

type CancelledWorkout = {
  id: string;
  workout_name_snapshot: string;
  started_at: string;
};

const pageSize = 20;

export default function CancelledWorkoutHistory() {
  const [workouts, setWorkouts] = useState<CancelledWorkout[]>([]);
  const [page, setPage] = useState(0);
  const [request, setRequest] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const s = createSupabaseBrowserClient();
        const { data: { user } } = await s.auth.getUser();
        if (!user || !active) return;
        const start = page * pageSize;
        const { data, error } = await s.from("workout_sessions")
          .select("id,workout_name_snapshot,started_at")
          .eq("athlete_user_id", user.id)
          .eq("status", "cancelled")
          .order("started_at", { ascending: false })
          .order("id")
          .range(start, start + pageSize);
        if (error) throw error;
        if (!active) return;
        setWorkouts(previous => [...previous.slice(0, start), ...data.slice(0, pageSize)]);
        setHasMore(data.length > pageSize);
      } catch {
        if (active) setFailed(true);
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => { active = false; };
  }, [page, request]);

  return (
    <details id="cancelled-workouts" className="rounded-2xl border border-zinc-800 p-4">
      <summary className="cursor-pointer py-2 font-black">Cancelled workouts</summary>
      {workouts.length > 0 && (
        <ul className="mt-2 divide-y divide-zinc-800">
          {workouts.map(workout => (
            <li key={workout.id}>
              <Link href={`/sessions/${workout.id}`} className="flex min-h-12 flex-wrap items-center justify-between gap-2 py-3">
                <span>
                  <span className="block font-bold">{workout.workout_name_snapshot}</span>
                  <span className="text-xs text-zinc-400">{new Date(workout.started_at).toLocaleDateString()}</span>
                </span>
                <span className="text-sm font-bold text-zinc-300">Recover →</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {loading && <p role="status" className="py-2 text-sm text-zinc-400">Loading cancelled workouts…</p>}
      {!loading && !failed && !workouts.length && <p className="py-2 text-sm text-zinc-400">No cancelled workouts.</p>}
      {failed && <p role="alert" className="py-2 text-sm text-zinc-400">Couldn’t load cancelled workouts. Check your connection and try again.</p>}
      {!loading && (hasMore || failed) && (
        <button type="button" className="min-h-11 rounded-xl border border-zinc-700 px-3 text-sm font-bold" onClick={() => {
          setLoading(true);
          if (failed) { setFailed(false); setRequest(value => value + 1); }
          else setPage(value => value + 1);
        }}>{failed ? "Try Again" : "Load More"}</button>
      )}
    </details>
  );
}
