# Workout recovery release checklist

## Migration order

1. Merge [PR #78](https://github.com/NextLevelEric/phatbot-app/pull/78) before [PR #81](https://github.com/NextLevelEric/phatbot-app/pull/81). PR #78 owns `20261008080000_fix_train_together_eager_ambiguous_columns.sql` and the change to `get_live_workout_room_standings`.
2. After authorization, apply the two migrations to staging in timestamp order. Apply `20261008080000_fix_train_together_eager_ambiguous_columns.sql` first and `20261202134856_workout_completion_recovery.sql` second. The latter leaves the room standings function owned by #78 and adds the lifecycle transaction, inactivity handling, and program rotation guard.
3. Verify both staging migrations before testing the updated app. Production rollout requires approval. The client requires the lifecycle migration. No environment variable or workout-data backfill is required.

## Automated verification

- Run `npm test`, `npm run typecheck`, and `npm run build`. The history replay test verifies that a backdated completion becomes the next workout's comparison and gives its PRs the confirmed timestamp.
- Run `node scripts/test-optional-program-days.mjs` against disposable PGlite. Point `PHATBOT_PGLITE_MODULE` to the installed PGlite module if it is outside the checkout. Before #78 lands, point `PHATBOT_PR78_MIGRATION` to a local copy of the exact migration from #78 to include the Train Together recovery case. The test detects that migration in the repository automatically once it lands.
- The SQL cases cover both a full natural wrap and a skipped optional day followed by a wrap. In each case the old workout completes while the new turn stays due. Tests also check repeated completion and conflicting timestamps, ownership, pause and undo, active-workout conflicts, preservation of sets and notes, the original competition period, and restored room membership through #78's function.

## Staging and real-device acceptance

- On an iPhone in the native shell, enable VoiceOver. Log 13 sets across five exercises and leave one exercise empty. Scroll the workout and open **More actions → Cancel Workout**. Verify that **Keep Training** receives focus, dismiss the dialog and check where focus returns, then cancel and verify **Undo Cancellation** is reachable. Repeat for an empty workout and in landscape with increased text size.
- Disconnect one phone during a completion or cancellation, reconnect and retry. Use two signed-in devices to race **Complete Workout** against **Cancel Workout**, then repeat with **Start Workout** against **Resume Workout** from History. Verify one state transition wins, the original workout remains accessible, and at most one workout is active.
- Recover a workout that sits between two other workouts from the same template. Use a completion time near midnight local time. Check **History**, the report date, the following workout's previous performance, the recovered PR date, and eligibility in the original open competition period.
- In a two-athlete Train Together room, pause and cancel one workout, then recover it with the earlier completion time. On the other phone check the same member in Beast and Eager Beaver, and verify there is one completed entry after derived scoring refreshes.
- Recover a legacy program workout and verify that it stays in History. With no captured cursor revision, the guard skips advancement if the assignment was updated since that workout began. Use the currently prescribed day to confirm normal advancement still works.

Finalized awards and weekly reports follow their snapshot rules. Disposable database tests use one connection. Staging must exercise concurrent requests through PostgREST and the deployed leaderboard refresh.
