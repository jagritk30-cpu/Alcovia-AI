import type { Access } from './access.ts'
import { data, type Session } from './data.ts'
import { ToolError } from './errors.ts'
import type { State } from './state.ts'

function present({ session_id, student_id, type, mentor_name, start, duration_min, status, summary_for_family }: Session) {
  return {
    session_id, student_id, type, mentor_name, start, duration_min, status,
    summary: summary_for_family?.trim() || null,
  }
}

export function listSessions(state: State, studentId: string, status?: 'upcoming' | 'past') {
  const sessions = state.sessions
    .filter(s => s.student_id === studentId)
    .filter(s => {
      if (status === 'upcoming') return s.status === 'scheduled' && Date.parse(s.start) > data.now
      if (status === 'past') return Date.parse(s.start) <= data.now && s.status !== 'cancelled'
      return true
    })
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
    .map(present)
  return { sessions }
}

// F016 describes the break spanning the December/January in these fixtures.
const breakStart = Date.parse('2026-12-30T00:00:00+05:30')
const breakEnd = Date.parse('2027-01-04T00:00:00+05:30')
const notice = 12 * 60 * 60 * 1000 // F017 supersedes F002

function conflicts(sessions: Session[], target: Session, start: number) {
  const end = start + target.duration_min * 60_000
  if (start < breakEnd && end > breakStart) return true
  return sessions.some(other => {
    if (other === target || other.status !== 'scheduled') return false
    if (other.student_id !== target.student_id && other.mentor_id !== target.mentor_id) return false
    const otherStart = Date.parse(other.start)
    return start < otherStart + other.duration_min * 60_000 && end > otherStart
  })
}

export function reschedule(state: State, access: Access, session_id: string, new_datetime: string) {
  const { session, owner } = access.session(session_id)
  const student_id = owner.student_id
  const previous = Date.parse(session.start)
  const next = Date.parse(new_datetime)
  const count = state.moves.get(student_id) ?? 0

  if (owner.status !== 'active' || session.status !== 'scheduled' || previous <= data.now) {
    throw new ToolError('invalid_request', 'Only upcoming scheduled sessions of active students can move.')
  }
  if (!Number.isFinite(next) || next <= data.now || next === previous) {
    throw new ToolError('invalid_request', 'Choose a different future time.')
  }
  if (Math.min(previous, next) - data.now < notice || count >= 3) {
    throw new ToolError('invalid_request', 'Allow 12 hours’ notice and at most three moves per student per month.')
  }
  if (conflicts(state.sessions, session, next)) {
    throw new ToolError('invalid_request', 'That time is unavailable. Choose another time.')
  }

  // Single process, no await between checking and committing. A failed append leaves state intact.
  state.record(access.caller, {
    tool: 'reschedule_session', student_id, session_id, previous_start: session.start, new_datetime,
  })
  session.start = new_datetime
  state.moves.set(student_id, count + 1)
  return { session: present(session) }
}
