import { expect, it } from 'vitest'
import { Ajv } from 'ajv'
import { fixture } from './fixture.ts'
import students from '../data/students.json' with { type: 'json' }
import parents from '../data/parents.json' with { type: 'json' }
import coaches from '../data/coaches.json' with { type: 'json' }
import sessions from '../data/sessions.json' with { type: 'json' }
import roadmaps from '../data/roadmaps.json' with { type: 'json' }
import logs from '../data/progress_logs.json' with { type: 'json' }
import samples from '../data/sample_calls.json' with { type: 'json' }
import meta from '../data/meta.json' with { type: 'json' }

// Use the original files, never the service's normalized data or access helpers.
const callers = [
  ...students.map(s => ({ id: s.student_id, role: 'teen', ids: [s.student_id] })),
  ...parents.map(p => ({ id: p.parent_id, role: 'parent', ids: p.student_ids })),
  ...coaches.map(c => ({ id: c.coach_id, role: 'coach', ids: c.student_ids })),
]
const uniqueSessions = [...new Map(sessions.map(s => [s.session_id, s])).values()]
const new_datetime = '2027-01-12T09:00:00Z'

it.each(callers)('checks every student, foreign session and role substitution for $role $id', async ({ id, role, ids }) => {
  const { call, log } = fixture()
  const denied = { ok: false, error: { code: 'forbidden', message: 'No access for this identity or resource.' } }
  for (const other of ['parent', 'coach', 'teen'].filter(r => r !== role)) {
    await call('list_students', id, other).expect(403, denied)
    await call('search_faqs', id, other, { query: 'escalation SLA' }).expect(403, denied)
  }
  const expected = students.filter(s => ids.includes(s.student_id)).map(s => ({
    student_id: s.student_id, name: s.name.trim(), grade: s.grade, coach_id: s.coach_id, status: s.status,
  }))
  await call('list_students', id, role).expect(200, { ok: true, data: { students: expected } })
  for (const { student_id } of students) {
    if (ids.includes(student_id)) continue
    for (const name of ['get_roadmap', 'list_sessions', 'get_progress']) {
      await call(name, id, role, { student_id }).expect(403, denied)
    }
    await call('log_feedback', id, role, { student_id, text: 'unauthorized' }).expect(403, denied)
    await call('escalate_to_coach', id, role, { student_id, reason: 'test', summary: 'test' }).expect(403, denied)
  }
  for (const { session_id, student_id } of uniqueSessions) {
    if (!ids.includes(student_id)) {
      await call('reschedule_session', id, role, { session_id, new_datetime }).expect(403, denied)
    }
  }
  expect(log()).toBe('')
})

it.each(students)('matches source data and exact public fields for $student_id across roles', async student => {
  const { student_id } = student
  const { call } = fixture()
  const roadmap = roadmaps.find(r => r.student_id === student_id)
  const entries = logs.filter(l => l.student_id.toUpperCase() === student_id)
    .map(({ log_id, date, text }) => ({
      log_id, student_id, date: date.split('/').reverse().join('-'), text,
    })).sort((a, b) => Date.parse(a.date) - Date.parse(b.date))
  const all = uniqueSessions.filter(s => s.student_id === student_id)
    .map(({ session_id, type, mentor_name, start, duration_min, status, summary_for_family }) => ({
      session_id, student_id, type, mentor_name, start, duration_min, status, summary: summary_for_family || null,
    })).sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
  for (const { role, id, ids } of callers) {
    const linked = role === 'teen' ? id === student_id :
      role === 'coach' ? id === student.coach_id : student.parent_ids.includes(id)
    expect(ids.includes(student_id)).toBe(linked)
    if (!linked) continue
    const result = await call('get_roadmap', id, role, { student_id }).expect(roadmap ? 200 : 404)
    if (roadmap) expect(result.body.data).toEqual(roadmap)
    await call('get_progress', id, role, { student_id }).expect(200, { ok: true, data: { entries } })
    for (const status of [undefined, 'past', 'upcoming']) {
      const selected = all.filter(s => !status || (s.status !== 'cancelled' &&
        (Date.parse(s.start) > Date.parse(meta.now)) === (status === 'upcoming')))
      await call('list_sessions', id, role, { student_id, status })
        .expect(200, { ok: true, data: { sessions: selected } })
    }
  }
})

it('restores all schedules and clears all three kinds of action after repeated resets', async () => {
  const { call, api, records, log } = fixture()
  const snapshot = () => Promise.all(students.map(async ({ student_id }) =>
    (await call('list_sessions', student_id, 'teen', { student_id }).expect(200)).body))
  const original = await snapshot()
  for (const { tool, request } of samples.slice(5)) await api.post('/tools/' + tool).send(request).expect(200)
  await call('reschedule_session', 'P006', 'parent', { session_id: 'S044', new_datetime }).expect(200)
  expect(records()).toHaveLength(4)
  expect((await snapshot()).filter((s, i) => JSON.stringify(s) !== JSON.stringify(original[i]))).toHaveLength(2)
  for (let i = 0; i < 2; i++) {
    await api.post('/reset').expect(200)
    expect(await snapshot()).toEqual(original)
    expect(log()).toBe('')
  }
})

it('blocks cross-origin resets and tool writes without touching a previous action', async () => {
  const { call, api, log } = fixture()
  await call('log_feedback', 'ST001', 'teen', { student_id: 'ST001', text: 'keep' }).expect(200)
  const before = log()
  await api.post('/reset').set('Origin', 'https://unrelated.invalid').expect(403)
  await api.post('/reset').set('Sec-Fetch-Site', 'cross-site').expect(403)
  await api.post('/tools/log_feedback').set('Origin', 'null').send(samples[7].request).expect(403)
  expect(log()).toBe(before)
})

it.each([
  '{"caller_id":"P002","caller_id":"P001","role":"parent","args":{"student_id":"ST001","text":"x"}}',
  '{"caller_id":"P001","role":"coach","role":"parent","args":{"student_id":"ST001","text":"x"}}',
  '{"caller_id":"P001","role":"parent","args":{"student_id":"ST002","student_\\u0069d":"ST001","text":"x"}}',
])('refuses ambiguous JSON without using the last value for a sensitive key (%s)', async raw => {
  const { api, log } = fixture()
  await api.post('/tools/log_feedback').type('json').send(raw).expect(400)
  expect(log()).toBe('')
})

it('rejects precision beyond the scheduler clock, including a fractional overlap into the break', async () => {
  const { call, log } = fixture()
  const move = (new_datetime: string) => call('reschedule_session', 'P014', 'parent', { session_id: 'S005', new_datetime })
  await move('2026-12-29T23:15:00.0009+05:30').expect(400)
  expect(log()).toBe('')
  await move('2026-12-29T23:15:00.000+05:30').expect(200)
})

it('publishes schemas matching runtime validation for every required and optional field', async () => {
  const { api, log } = fixture()
  const { body } = await api.get('/tools').expect(200)
  expect(body).toHaveLength(8)
  const ajv = new Ajv({ validateFormats: false }) // date and timestamp patterns are checked independently below
  for (const { name, parameters } of body) {
    const sample = samples.find(s => s.tool === name)!
    expect(ajv.validateSchema(parameters)).toBe(true)
    const validate = ajv.compile(parameters)
    for (const key of Object.keys(parameters.properties)) {
      const bad: unknown[] = [null, 1, [], {}, ' ', '\u200b', '\u0000']
      if (key === 'from' || key === 'to') bad.push('2026-02-29', '03/04/2026')
      if (key === 'new_datetime') bad.push('2026-12-29T23:15:00.0009+05:30', '2026-12-25T11:00:00')
      for (const value of bad) {
        const args = { ...sample.request.args, [key]: value }
        expect(validate(args), name + ' ' + key + ' ' + JSON.stringify(value)).toBe(false)
        await api.post('/tools/' + name).send({ ...sample.request, args }).expect(400)
      }
    }
  }
  expect(log()).toBe('')
})

it('allows quoted JSON-like prose and rejects duplicate session identifiers before committing a move', async () => {
  const { api, call, records } = fixture()
  const text = 'I saw "role": "coach" and {"text": "hello"} in an example.'
  await call('log_feedback', 'ST014', 'teen', { student_id: 'ST014', text }).expect(200)
  const raw = '{"caller_id":"ST014","role":"teen","args":{"session_id":"S001","session_id":"S005","new_datetime":"2027-01-12T09:00:00Z"}}'
  await api.post('/tools/reschedule_session').type('json').send(raw).expect(400)
  expect(records()).toMatchObject([{ text }])
})

it('routes sibling tasks separately and never lets a parent supply the destination coach', async () => {
  const { call, records } = fixture()
  for (const [student_id, coach_id] of [['ST005', 'C01'], ['ST006', 'C02']]) {
    const args = { student_id, reason: 'mentor_change', summary: 'Request a meeting' }
    await call('escalate_to_coach', 'P004', 'parent', { ...args, coach_id: 'C03' }).expect(400)
    const { body } = await call('escalate_to_coach', 'P004', 'parent', args).expect(200)
    expect(body.data.task).toEqual({ student_id, coach_id, reason: args.reason, task_id: expect.any(String) })
  }
  expect(records()).toMatchObject([{ coach_id: 'C01' }, { coach_id: 'C02' }])
  expect(records()[0].task_id).not.toBe(records()[1].task_id)
})
