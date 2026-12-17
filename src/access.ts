import { data, type Session, type Student } from './data.ts'
import { ToolError } from './errors.ts'

export type Caller = { role: 'teen' | 'parent' | 'coach', caller_id: string }

function deny(): never {
  // Missing and out-of-scope IDs must be indistinguishable to the caller.
  throw new ToolError('forbidden', 'No access for this identity or resource.')
}

function assignedTo(student: Student, coach: typeof data.coaches[number]) {
  return student.coach_id === coach.coach_id && coach.student_ids.includes(student.student_id)
}

function roster({ role, caller_id }: Caller): Student[] {
  switch (role) {
    case 'teen': {
      const self = data.students.find(s => s.student_id === caller_id)
      return self ? [self] : deny()
    }
    case 'parent': {
      const parent = data.parents.find(p => p.parent_id === caller_id)
      if (!parent) deny()
      return data.students.filter(s =>
        parent.student_ids.includes(s.student_id) && s.parent_ids.includes(caller_id))
    }
    case 'coach': {
      const coach = data.coaches.find(c => c.coach_id === caller_id)
      if (!coach) deny()
      return data.students.filter(s => assignedTo(s, coach))
    }
  }
}

export function authorize(caller: Caller, sessions: Session[]) {
  const students = roster(caller)
  const student = (id: string) => students.find(s => s.student_id === id) ?? deny()

  return {
    caller, students, student,
    assignedCoach(id: string) {
      const owner = student(id)
      const coach = data.coaches.find(c => assignedTo(owner, c))
      if (!coach) throw new ToolError('not_found', 'No confirmed coach assignment.')
      return coach.coach_id
    },
    session(id: string) {
      const session = sessions.find(s => s.session_id === id) ?? deny()
      return { session, owner: student(session.student_id) }
    },
    faqs: data.faqs.filter(f => f.audience === 'all' ||
      (caller.role === 'coach' && f.audience === 'internal')),
  }
}

export type Access = ReturnType<typeof authorize>
