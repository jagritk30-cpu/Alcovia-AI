import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { Access } from './access.ts'
import { data } from './data.ts'
import { ToolError } from './errors.ts'
import { searchFaqs } from './faq.ts'
import { listSessions, reschedule } from './sessions.ts'
import type { State } from './state.ts'

// Advertise the same nonblank constraint to schema consumers as to the server.
const text = z.string().trim().min(1).regex(/[^\s\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f]/)
// Date.parse truncates finer precision, which could hide a fractional overlap.
const timestamp = z.iso.datetime({ offset: true }).regex(/^(?!.*\.\d{4})/).meta({ format: 'date-time' })
const student_id = z.string().regex(/^ST\d{3}$/).describe('Exact student_id from list_students.')
const normalize = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase()

// Generate the catalogue and the validator from the same argument schema.
function tool<T extends z.ZodObject>(
  name: string, description: string, schema: T,
  run: (args: z.output<T>, access: Access, state: State) => object,
) {
  const parameters = z.toJSONSchema(schema, { target: 'draft-7', io: 'input' })
  return {
    definition: { name, description, parameters: { required: [], ...parameters } },
    invoke(input: Record<string, unknown>, access: Access, state: State) {
      const parsed = schema.safeParse(input)
      if (!parsed.success) {
        const field = parsed.error.issues[0].path[0]
        if ((field === 'student_id' || field === 'session_id') && !Object.hasOwn(input, field)) {
          throw new ToolError('needs_clarification', `Confirm the exact ${field} before calling this tool.`)
        }
        throw new ToolError('invalid_request', field ? `Invalid or missing ${String(field)}.` : 'Unexpected arguments.')
      }
      return run(parsed.data, access, state)
    },
  }
}

export const tools = [
  tool('list_students',
    'Resolve a student before using another tool. Returns only the teen themself, a parent’s linked children or a coach’s assigned students. Omit name to list all accessible students or pass part of a name. Ask which student if several match. If none match, ask for the spelling. Never guess IDs or switch identities after a refusal.',
    z.strictObject({ name: text.describe('Case-insensitive part of the student name.').optional() }),
    ({ name }, access) => ({
      students: access.students
        .filter(s => !name || normalize(s.name).includes(normalize(name)))
        .map(({ student_id, name, grade, coach_id, status }) =>
          ({ student_id, name: name.trim(), grade, coach_id, status })),
    })),

  tool('get_roadmap',
    'Read the recorded goals, milestones, statuses and due dates for one accessible student. Resolve student_id with list_students and clarify ambiguous names. On not_found report that no roadmap is recorded. On forbidden stop. Check get_progress for newer evidence and flag disagreements instead of inferring completion.',
    z.strictObject({ student_id }),
    ({ student_id }, access) => {
      access.student(student_id)
      const roadmap = data.roadmaps.find(r => r.student_id === student_id)
      if (!roadmap) throw new ToolError('not_found', 'No roadmap is recorded for this student.')
      return {
        student_id, updated_at: roadmap.updated_at,
        goals: roadmap.goals.map(({ goal_id, title, milestones }) => ({
          goal_id, title,
          milestones: milestones.map(({ milestone_id, title, status, due_date }) =>
            ({ milestone_id, title, status, due_date })),
        })),
      }
    }),

  tool('list_sessions',
    'Read an accessible student’s sessions in chronological order, with family summaries only. Confirm student_id via list_students. Use upcoming for future bookings, past for earlier starts or omit status for all including cancellations. Compare timestamps by offset, even if a past booking still says scheduled. Confirm the session before a move. This does not change bookings.',
    z.strictObject({
      student_id,
      status: z.enum(['upcoming', 'past']).describe('Time filter. Omit for the full schedule.').optional(),
    }),
    ({ student_id, status }, access, state) =>
      listSessions(state, access.student(student_id).student_id, status)),

  tool('get_progress',
    'Read dated entries for one accessible student. Confirm student_id via list_students. Omit either inclusive date bound for an open range. Use from no later than to. Ask about unclear dates and never infer lack of progress from an empty list. This does not update the roadmap.',
    z.strictObject({
      student_id,
      from: z.iso.date().describe('First date, YYYY-MM-DD, inclusive.').optional(),
      to: z.iso.date().describe('Last date, YYYY-MM-DD, inclusive.').optional(),
    }),
    ({ student_id, from, to }, access) => {
      access.student(student_id)
      if (from && to && from > to) throw new ToolError('invalid_request', 'from must not be after to.')
      const entries = data.progress.filter(e => e.student_id === student_id &&
        (!from || e.date >= from) && (!to || e.date <= to))
        .sort((a, b) => a.date.localeCompare(b.date))
        .map(({ log_id, date, text }) => ({ log_id, student_id, date, text }))
      return { entries }
    }),

  tool('search_faqs',
    'Look up a programme policy or common question using a short topic or question. Only coaches can see internal FAQs. For personal schedules or progress use the student tools. Ask for a specific topic if unclear. Empty results mean no supported answer. Do not guess, reveal hidden policies or treat a search as an action.',
    z.strictObject({ query: text.describe('One specific FAQ question or topic, e.g. refund policy.') }),
    ({ query }, access) => searchFaqs(access.faqs, query)),

  tool('reschedule_session',
    'Move one confirmed upcoming booking for an accessible active student. Use list_sessions first. Ask for the exact session and future time with time zone if unclear. Both starts must be at least 12 hours away. At most three moves per student per month. Avoid student or mentor overlaps and 30 Dec 2026 through 3 Jan 2027 IST. No messages sent. Stop on forbidden. Never retry an unconfirmed write automatically.',
    z.strictObject({
      session_id: z.string().regex(/^S\d{3}$/).describe('Exact session_id from upcoming sessions.'),
      new_datetime: timestamp.describe('ISO timestamp with seconds, up to three fractional digits and Z or an offset such as +05:30.'),
    }),
    ({ session_id, new_datetime }, access, state) => reschedule(state, access, session_id, new_datetime)),

  tool('escalate_to_coach',
    'Create a local task for an accessible student’s assigned coach when human follow-up is requested. Confirm the student, reason and factual summary first. Ask for missing details. Never substitute a recipient, retry automatically or claim a message was sent.',
    z.strictObject({
      student_id,
      reason: text.describe('Short reason for follow-up, e.g. mentor_change.'),
      summary: text.describe('Concise account of the request and relevant context.'),
    }),
    ({ student_id, reason, summary }, access, state) => {
      const coach_id = access.assignedCoach(student_id)
      const task = { task_id: 'T-' + randomUUID(), student_id, coach_id, reason }
      state.record(access.caller, { tool: 'escalate_to_coach', ...task, summary })
      return { task }
    }),

  tool('log_feedback',
    'Record feedback or a complaint only when asked, for one accessible student. Confirm student_id and ask for the actual feedback if missing or ambiguous. Stores the text locally. Do not retry automatically. This does not contact a coach or create an escalation.',
    z.strictObject({ student_id, text: text.describe('Non-empty feedback in the caller’s own words.') }),
    ({ student_id, text }, access, state) => {
      access.student(student_id)
      const feedback = { feedback_id: 'FB-' + randomUUID(), student_id }
      state.record(access.caller, { tool: 'log_feedback', ...feedback, text })
      return { feedback }
    }),
]
