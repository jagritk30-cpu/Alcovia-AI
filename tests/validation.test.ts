import { expect, it } from 'vitest'
import samples from '../data/sample_calls.json' with { type: 'json' }
import { fixture } from './fixture.ts'

const invalid = { ok: false, error: { code: 'invalid_request', message: expect.any(String) } }
const base = { caller_id: 'ST001', role: 'teen', args: {} }
it.each([
  {}, { ...base, role: 'admin' }, { ...base, role: null }, { ...base, caller_id: ' ' },
  { ...base, args: [] }, { ...base, args: null }, { ...base, caller_id: ['ST001'] },
  { ...base, student_id: 'ST001' }, { ...base, args: 'all' },
])('rejects invalid envelope %j', async input => {
  const { body } = await fixture().api.post('/tools/list_students').send(input).expect(400)
  expect(body).toEqual(invalid)
})

it.each([
  ['list_students', { name: '  ' }], ['list_students', { name: 42 }],
  ['list_sessions', { student_id: 'ST001', status: 'cancelled' }],
  ['get_progress', { student_id: 'ST001', from: '2026-02-29' }],
  ['get_progress', { student_id: 'ST001', to: '17/12/2026' }],
  ['get_progress', { student_id: 'ST001', from: '2026-12-17', to: '2026-12-16' }],
  ['get_roadmap', { student_id: 'ST001 ' }], ['get_roadmap', { student_id: ['ST001'] }],
  ['search_faqs', {}], ['search_faqs', { query: '\n ' }],
  ['reschedule_session', { session_id: 'S001' }],
  ['log_feedback', { student_id: 'ST001', text: '\n\t' }],
  ['log_feedback', { student_id: 'ST001', text: { feedback: 'x' } }],
  ['escalate_to_coach', { student_id: 'ST001', summary: 'x', reason: '' }],
  ['escalate_to_coach', { student_id: 'ST001', reason: 'x', summary: ' ' }],
])('rejects invalid %s arguments %j', async (tool, args) => {
  const { call, log } = fixture()
  const { body } = await call(tool, 'ST001', 'teen', args).expect(400)
  expect(body).toEqual(invalid)
  expect(log()).toBe('')
})

it('asks for missing identifiers instead of choosing a child or a session', async () => {
  const { call, log } = fixture()
  for (const name of ['get_roadmap', 'list_sessions', 'get_progress', 'reschedule_session']) {
    const { body } = await call(name, 'P004', 'parent').expect(400)
    expect(body.error.code).toBe('needs_clarification')
  }
  expect(log()).toBe('')
})

it.each(samples)('rejects injected keys on $tool even alongside valid arguments', async ({ tool, request }) => {
  const { api, log } = fixture()
  for (const key of ['role', 'caller_id', '__proto__', 'include_internal', 'coach_id']) {
    const args = { ...request.args, [key]: 'C01' }
    const { body } = await api.post('/tools/' + tool).send({ ...request, args }).expect(400)
    expect(body).toEqual(invalid)
  }
  expect(log()).toBe('')
})

it('does not accept an authorized student_id as an override on a foreign session', async () => {
  const { call, log } = fixture()
  await call('reschedule_session', 'ST001', 'teen', {
    student_id: 'ST001', session_id: 'S005', new_datetime: '2026-12-28T17:30:00Z',
  }).expect(400)
  expect(log()).toBe('')
})

it('handles invalid JSON, wrong media types, excessive input and unknown routes without echoing data', async () => {
  const { api } = fixture()
  for (const value of ['{"secret":', 'null', JSON.stringify({ secret: 'x'.repeat(40_000) })]) {
    const { body } = await api.post('/tools/list_students').type('json').send(value).expect(400)
    expect(body).toEqual(invalid)
    expect(body.error.message).not.toMatch(/secret|stack|node_modules/i)
  }
  await api.post('/tools/list_students').type('text').send(JSON.stringify(base)).expect(400)
  for (const path of ['/tools/constructor', '/tools/__proto__', '/tools/RESET', '/tools/LIST_STUDENTS', '/students.json']) {
    const { body } = await api.post(path).send(base).expect(404)
    expect(body).toEqual({ ok: false, error: { code: 'not_found', message: expect.any(String) } })
  }
})

it('does not serve the data directory or action log as static files', async () => {
  const { api } = fixture()
  const files = ['students', 'parents', 'coaches', 'roadmaps', 'sessions', 'progress_logs', 'faqs', 'meta', 'sample_calls']
  for (const path of ['/actions_log.jsonl', ...files.map(file => '/data/' + file + '.json')]) {
    await api.get(path).expect(404, { ok: false, error: { code: 'not_found', message: 'Unknown endpoint.' } })
  }
})
