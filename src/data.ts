import students from '../data/students.json' with { type: 'json' }
import coaches from '../data/coaches.json' with { type: 'json' }
import parents from '../data/parents.json' with { type: 'json' }
import roadmaps from '../data/roadmaps.json' with { type: 'json' }
import logs from '../data/progress_logs.json' with { type: 'json' }
import sessions from '../data/sessions.json' with { type: 'json' }
import faqs from '../data/faqs.json' with { type: 'json' }
import meta from '../data/meta.json' with { type: 'json' }

export type Session = typeof sessions[number]
export type Student = typeof students[number]
export type Faq = typeof faqs[number]

function freezeTree<T extends object>(value: T): Readonly<T> {
  for (const child of Object.values(value)) {
    if (child && typeof child === 'object') freezeTree(child)
  }
  return Object.freeze(value)
}

// Collapse exact duplicates (S057). Never choose between conflicting owners or times.
const uniqueSessions = new Map<string, Session>()
for (const session of sessions) {
  const previous = uniqueSessions.get(session.session_id)
  if (previous && JSON.stringify(previous) !== JSON.stringify(session)) {
    throw new Error('Conflicting session records')
  }
  uniqueSessions.set(session.session_id, session)
}

const progress = logs.map(({ log_id, student_id, date, text }) => ({
  log_id,
  student_id: student_id.toUpperCase(),
  date: date.replace(/^(\d{2})\/(\d{2})\/(\d{4})$/, '$3-$2-$1'),
  text,
}))

export const data = freezeTree({
  students, coaches, parents, roadmaps, progress, faqs, meta,
  sessions: [...uniqueSessions.values()],
  now: Date.parse(meta.now),
})
