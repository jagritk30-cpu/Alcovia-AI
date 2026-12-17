# Alcovia · The Tools Behind the Assistant

`src/` contains the TypeScript API (Express and Zod), `data/` the nine original JSON fixtures, and `tests/` the Vitest/Supertest suite. No action sends a message.

## Run locally

Use Node.js 22.18+ (tested on 25.4). Run `npm ci`, then **`npm start`**. The API listens at `http://127.0.0.1:3000` unless you set `PORT`. Verify with `npm run typecheck` and `npm test`.

`GET /tools` lists the eight argument schemas. POST JSON to `/tools/<name>` using `caller_id`, `role` and `args`. See [data/sample_calls.json](data/sample_calls.json).

## Access and data decisions

- Keep this server local. The calling app must authenticate the user. Direct clients can claim any valid ID/role pair or call reset. Under F019, teens see themselves, parents their children and coaches their assigned students. Links must agree both ways.
- `list_students` handles siblings, two parents for ST008 and both Aaravs. It includes `coach_id` because `sample_calls.json` requires it. Responses omit coach names, contact information, internal notes and progress authors. Sessions include mentor names.
- `get_roadmap` preserves ST002’s status despite conflicting progress. ST015 has no roadmap or progress. `get_progress` normalizes day-first dates and uppercases L010’s `student_id` from `st003` to `ST003`. Both bounds are inclusive.
- `list_sessions` compares starts to `data/meta.json`. Future scheduled sessions are upcoming. Starts at or before now are past, including S006. Cancellations appear only without a filter. S057 appears once.
- `search_faqs` keeps the newest visible answer per question. I interpret internal as coach-only. Keyword matching can miss paraphrases.

## Actions and restart behavior

**Assumptions.** F019 covers visibility. I assume all three roles may perform all three actions within their student scope. F017 specifies 12 hours’ notice and three sessions per student per month. I assume both the original and proposed starts must be at least 12 hours from `meta.now`. Each successful move counts, including repeats, in the fixed request month.

`reschedule_session` requires an active student, an upcoming booking and a different ISO start with seconds and offset. Student and mentor bookings may touch but cannot overlap. F016 blocks new overlaps with 30 Dec 2026–3 Jan 2027 IST inclusive. S068 stays visible.

Moves, `escalate_to_coach` tasks and `log_feedback` submissions append to `./actions_log.jsonl`. The assignment requires changes to appear in later calls but leaves restart behavior open. In-memory state keeps startup simple. Restart restores original bookings and resets move counts to zero, retaining the log without replay. **`POST /reset`** also clears the log.
