export type WorkoutAction = "complete" | "cancel" | "pause" | "resume" | "undo";
export const activeWorkoutChanged = "phatbot:active-workout-changed";

export function workoutActionError(action: WorkoutAction, code?: string) {
  switch (code) {
    case "PT409": return "Another workout is already active. Finish or cancel it before resuming this one.";
    case "PT422": return "Check the completion date and time. Use a time between the workout start and now.";
    case "PT423": return "Log at least one set before completing this workout.";
    case "PT412": return "This workout changed in another tab or device. Reload to see its current status.";
    case "PT404": return "This workout is unavailable. Check that you’re signed in to the right account.";
    case "PT401":
    case "PGRST301": return "Your sign-in expired. Sign in again and reopen this workout. Your logged sets are saved.";
    default: return `Couldn’t confirm the ${action === "undo" ? "undo" : action === "complete" ? "completion" : action === "cancel" ? "cancellation" : action} request. Check your connection and try again. Your logged sets are saved.`;
  }
}

export function parseLocalCompletionTime(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  return local === value ? date.toISOString() : null;
}
