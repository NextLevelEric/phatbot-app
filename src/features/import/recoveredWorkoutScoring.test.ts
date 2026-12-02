import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { backfillHistoricalIntelligence } from "./backfillHistoricalIntelligence";

describe("recovered workout history", () => {
  it("uses the confirmed completion time for comparisons and persisted PRs", async () => {
    const session = (id: string, date: string) => ({
      id, workout_name_snapshot: "Strength day", completed_at: date, notes: null,
    });
    const prior = session("prior", "2026-09-19T16:00:00Z");
    const recovered = session("recovered", "2026-09-20T16:00:00Z");
    const later = session("later", "2026-09-23T16:00:00Z");
    const exercise = (id: string, weight: number) => ({
      id: `${id}-exercise`, exercise_id: "bench", workout_session_id: id,
      exercise_name_snapshot: "Bench press", position: 1, notes: null, exercise: null,
      sets: [{ id: `${id}-set`, weight, reps: 8, partial_reps: 0, set_number: 1, set_type: "working" }],
    });
    const order = vi.fn().mockResolvedValue({ data: [prior, recovered, later] });
    const exerciseQuery = vi.fn().mockResolvedValue({
      data: [exercise("prior", 100), exercise("later", 105), exercise("recovered", 115)],
    });
    const eq = vi.fn().mockReturnValue({ order });
    eq.mockReturnValueOnce({ eq });
    const rpc = vi.fn().mockResolvedValue({ data: {} });
    const from = vi.fn((table: string) => ({
      select: () => table === "workout_sessions" ? { eq } : { in: exerciseQuery },
    }));
    await backfillHistoricalIntelligence({ from, rpc } as unknown as SupabaseClient, "athlete");

    expect(eq).toHaveBeenCalledWith("status", "completed");
    expect(order).toHaveBeenCalledWith("completed_at", { ascending: true });
    expect(rpc).toHaveBeenCalledOnce();
    const [operation, data] = rpc.mock.calls[0];
    expect(operation).toBe("backfill_athlete_training_intelligence");
    expect(data.p_exercise_scores).toEqual(expect.arrayContaining([
      expect.objectContaining({ workout_session_id: "recovered", comparison_exercise_session_id: "prior-exercise", result: "progression" }),
      expect.objectContaining({ workout_session_id: "later", comparison_exercise_session_id: "recovered-exercise", result: "regression" }),
    ]));
    const records = data.p_personal_records as { exercise_session_id: string; achieved_at: string; pr_type: string }[];
    expect(records).toContainEqual(expect.objectContaining({
      exercise_session_id: "recovered-exercise", pr_type: "heaviest_weight", achieved_at: recovered.completed_at,
    }));
    expect(records).not.toContainEqual(expect.objectContaining({
      exercise_session_id: "later-exercise", pr_type: "heaviest_weight",
    }));
  });
});
