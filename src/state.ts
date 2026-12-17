import { appendFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { Caller } from './access.ts'
import { data } from './data.ts'

type Action =
  | { tool: 'reschedule_session', student_id: string, session_id: string, previous_start: string, new_datetime: string }
  | { tool: 'escalate_to_coach', student_id: string, task_id: string, coach_id: string, reason: string, summary: string }
  | { tool: 'log_feedback', student_id: string, feedback_id: string, text: string }

const defaultLog = fileURLToPath(new URL('../actions_log.jsonl', import.meta.url))

export function createState(logPath = defaultLog) {
  // All requests occur in the same month because meta.now is fixed.
  const moves = new Map<string, number>()
  return {
    sessions: structuredClone(data.sessions),
    moves,
    record({ caller_id, role }: Caller, action: Action) {
      const line = JSON.stringify({ timestamp: data.meta.now, caller_id, role, ...action })
      appendFileSync(logPath, line + '\n', { mode: 0o600 })
    },
    reset() {
      writeFileSync(logPath, '', { mode: 0o600 })
      this.sessions = structuredClone(data.sessions)
      moves.clear()
    },
  }
}

export type State = ReturnType<typeof createState>
