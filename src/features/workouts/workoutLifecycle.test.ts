import { describe, expect, it } from "vitest";
import { parseLocalCompletionTime, workoutActionError } from "./workoutLifecycle";

describe("workout recovery", () => {
  it("converts an athlete-confirmed local time into the matching instant", () => {
    expect(parseLocalCompletionTime("2026-09-20T16:15")).toBe(
      new Date(2026, 8, 20, 16, 15).toISOString(),
    );
  });

  it("requires a complete date and time and rejects normalized invalid dates", () => {
    for (const value of ["", "2026-09-20", "2026-02-30T16:15", "2026-09-20T25:15"]) {
      expect(parseLocalCompletionTime(value)).toBeNull();
    }
  });

  it("gives actionable messages for conflicts and ambiguous network failures", () => {
    expect(workoutActionError("resume", "PT409")).toContain("Another workout");
    expect(workoutActionError("complete", "PT422")).toContain("completion date and time");
    expect(workoutActionError("cancel")).toContain("Check your connection");
  });
});
