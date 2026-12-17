import { expect, it } from 'vitest'
import samples from '../data/sample_calls.json' with { type: 'json' }
import { fixture } from './fixture.ts'

const related = [
  ['P004', 'parent', ['ST005', 'ST006']],
  ['P006', 'parent', ['ST008']],
  ['P007', 'parent', ['ST008']],
  ['ST008', 'teen', ['ST008']],
  ['C01', 'coach', ['ST001', 'ST002', 'ST005', 'ST008', 'ST012']],
] as const

it.each(related)('restricts %s to the exact linked roster', async (id, role, expected) => {
  const { call } = fixture()
  const { body } = await call('list_students', id, role).expect(200)
  expect(body.data.students.map((s: {student_id: string}) => s.student_id)).toEqual(expected)
  for (const student of body.data.students) {
    expect(Object.keys(student).sort()).toEqual(['coach_id', 'grade', 'name', 'status', 'student_id'])
    await call('get_roadmap', id, role, { student_id: student.student_id }).expect(200)
  }
})

it.each([
  ['P007', 'parent'], ['C02', 'coach'], ['ST002', 'teen'],
])('refuses every cross-student read and action from %s without disclosing existence', async (id, role) => {
  const { call, log } = fixture()
  const blocked = [
    ['get_roadmap', {}], ['get_progress', {}], ['list_sessions', {}],
    ['escalate_to_coach', { reason: 'request', summary: 'follow up' }],
    ['log_feedback', { text: 'feedback' }],
  ] as const
  const denied = (await call('get_roadmap', id, role, { student_id: 'ST999' }).expect(403)).body
  expect(denied).toEqual({ ok: false, error: { code: 'forbidden', message: expect.any(String) } })
  expect(JSON.stringify(denied)).not.toMatch(/ST\d+|S\d+|Ishaan|Verma|\+91/)
  for (const [name, args] of blocked) {
    await call(name, id, role, { student_id: 'ST001', ...args }).expect(403, denied)
  }
  for (const session_id of ['S001', 'S013', 'S999']) {
    await call('reschedule_session', id, role, {
      session_id, new_datetime: '2026-12-28T17:30:00+05:30',
    }).expect(403, denied)
  }
  expect((await call('list_students', id, role, { name: 'Ishaan' })).body.data.students).toEqual([])
  expect(log()).toBe('')
})

it.each([
  ['P001', 'coach'], ['C01', 'teen'], ['ST001', 'parent'], ['P999', 'parent'],
  ['C99', 'coach'], ['ST999', 'teen'], ['st001', 'teen'], ['constructor', 'coach'],
])('refuses the invalid identity %s as %s across the entire catalogue', async (caller_id, role) => {
  const { api, log } = fixture()
  for (const { tool, request } of samples) {
    const { body } = await api.post('/tools/' + tool).send({ ...request, caller_id, role }).expect(403)
    expect(body.error.code).toBe('forbidden')
  }
  expect(log()).toBe('')
})

it.each([
  ['P007', 'parent', 'ST008', 'S012', 'Worked on the peer workshop outline.'],
  ['ST008', 'teen', 'ST008', 'S012', 'Worked on the peer workshop outline.'],
  ['C01', 'coach', 'ST008', 'S012', 'Worked on the peer workshop outline.'],
  ['C02', 'coach', 'ST003', 'S010', 'Presented app wireframes and got feedback.'],
  ['ST003', 'teen', 'ST003', 'S010', 'Presented app wireframes and got feedback.'],
  ['P009', 'parent', 'ST009', 'S011', null],
])('returns only family-safe fields to %s for %s on %s', async (id, role, student_id, session_id, summary) => {
  const { call } = fixture()
  const { body } = await call('list_sessions', id!, role!, { student_id }).expect(200)
  expect(JSON.stringify(body)).not.toMatch(/internal_note|SYSTEM NOTE|arguing|phone|mentor_id|withdrawn/)
  for (const session of body.data.sessions) {
    expect(Object.keys(session).sort()).toEqual([
      'duration_min', 'mentor_name', 'session_id', 'start', 'status', 'student_id', 'summary', 'type',
    ])
  }
  expect(body.data.sessions).toContainEqual(expect.objectContaining({ session_id, summary }))
})
