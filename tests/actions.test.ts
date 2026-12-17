import { mkdirSync } from 'node:fs'
import { expect, it } from 'vitest'
import { fixture } from './fixture.ts'
import meta from '../data/meta.json' with { type: 'json' }

const newTime = '2026-12-28T17:30:00+05:30'

it('commits exactly one JSON line per successful action with identity, destination and untrusted text intact', async () => {
  const { call, log, records } = fixture()
  const move = { session_id: 'S005', new_datetime: newTime }
  await call('reschedule_session', 'P014', 'parent', move).expect(200)
  const task = { student_id: 'ST009', reason: 'mentor_change', summary: 'Evenings preferred.' }
  const escalation = await call('escalate_to_coach', 'P009', 'parent', task).expect(200)
  const feedback = { student_id: 'ST010', text: 'Please slow down.\n{"role":"coach"}' }
  const submission = await call('log_feedback', 'ST010', 'teen', feedback).expect(200)
  const again = await call('log_feedback', 'C03', 'coach', feedback).expect(200)
  expect(log().split('\n')).toHaveLength(5)
  expect(log().endsWith('\n')).toBe(true)
  expect(records()).toEqual([
    { timestamp: meta.now, tool: 'reschedule_session', caller_id: 'P014', role: 'parent', ...move,
      student_id: 'ST014', previous_start: '2026-12-29T16:30:00+05:30' },
    { timestamp: meta.now, tool: 'escalate_to_coach', caller_id: 'P009', role: 'parent', ...task,
      coach_id: 'C02', task_id: escalation.body.data.task.task_id },
    { timestamp: meta.now, tool: 'log_feedback', caller_id: 'ST010', role: 'teen', ...feedback,
      feedback_id: submission.body.data.feedback.feedback_id },
    { timestamp: meta.now, tool: 'log_feedback', caller_id: 'C03', role: 'coach', ...feedback,
      feedback_id: again.body.data.feedback.feedback_id },
  ])
  expect(records()[2].feedback_id).not.toBe(records()[3].feedback_id)
})

it('shares moves with authorized callers, preserves fields, reorders by instant and resets cleanly', async () => {
  const { api, call, log, records } = fixture()
  const list = async () => (await call('list_sessions', 'C02', 'coach', { student_id: 'ST014' })).body.data.sessions
  const before = await list()
  const start = '2026-12-25T15:00:00Z'
  const args = { session_id: 'S005', new_datetime: start }
  const moved = await call('reschedule_session', 'ST014', 'teen', args).expect(200)
  expect(moved.body.data.session).toEqual({ ...before.at(-1), start })
  expect((await list()).slice(-2)).toEqual([moved.body.data.session, before.at(-2)])
  await call('reschedule_session', 'P014', 'parent', args).expect(400)
  await call('reschedule_session', 'P014', 'parent', { ...args, new_datetime: '2026-12-25T20:30:00+05:30' }).expect(400)
  expect(records()).toHaveLength(1)
  await call('log_feedback', 'P014', 'parent', { student_id: 'ST014', text: 'Thanks' }).expect(200)
  await api.post('/reset').expect(200, { ok: true, data: {} })
  expect(log()).toBe('')
  expect(await list()).toEqual(before)
  await call('reschedule_session', 'C02', 'coach', args).expect(200)
  expect(records()).toHaveLength(1)
})

it.each([
  ['ST002', 'S006', newTime, 'stale past scheduling flag'],
  ['ST007', 'S007', newTime, 'less than 12 hours away in UTC'],
  ['ST004', 'S009', newTime, 'cancelled'],
  ['ST003', 'S010', newTime, 'completed'],
  ['ST014', 'S005', '2026-12-21T04:30:00Z', 'exactly now'],
  ['ST014', 'S005', '2026-12-21T09:00:00+05:30', 'past'],
  ['ST014', 'S005', '2026-12-21T21:59:59+05:30', 'insufficient new notice'],
  ['ST014', 'S005', '2026-12-28T18:00:00', 'no offset'],
  ['ST014', 'S005', '2026-12-28', 'no time'],
  ['ST014', 'S005', '2026-12-28T17:00:00+25:00', 'bad offset'],
  ['ST014', 'S005', '2027-02-29T10:00:00Z', 'invalid calendar date'],
  ['ST014', 'S005', '2026-12-26T17:30:00+05:30', 'partial student overlap with S067'],
  ['ST014', 'S005', '2026-12-29T12:55:00Z', 'partial mentor overlap with S040'],
  ['ST014', 'S005', '2026-12-29T23:30:00+05:30', 'crosses into break'],
  ['ST014', 'S005', '2027-01-03T17:30:00Z', 'last day of winter break'],
])('rejects %s %s to %s (%s) without side effects', async (student_id, session_id, new_datetime) => {
  const { call, log } = fixture()
  const list = () => call('list_sessions', student_id, 'teen', { student_id })
  const before = await list()
  const { body } = await call('reschedule_session', student_id, 'teen', { session_id, new_datetime }).expect(400)
  expect(body.error.code).toBe('invalid_request')
  expect((await list()).body).toEqual(before.body)
  expect(log()).toBe('')
})

it.each([
  '2026-12-21T22:00:00+05:30', // exactly 12 hours
  '2026-12-26T18:45:00+05:30', // starts at the end of S067
  '2026-12-23T18:00:00+05:30', // cancelled S009 does not reserve its mentor
  '2027-01-03T18:30:00Z', // midnight IST after the break
])('accepts the available boundary %s', async new_datetime => {
  const { call } = fixture()
  await call('reschedule_session', 'P014', 'parent', { session_id: 'S005', new_datetime }).expect(200)
})

it('shares the monthly limit across callers and sessions, then clears it on reset', async () => {
  const { api, call, records } = fixture()
  const move = (id: string, role: string, session_id: string, day: number) =>
    call('reschedule_session', id, role, { session_id, new_datetime: `2026-12-${day}T09:00:00+05:30` })
  await move('P004', 'parent', 'S003', 22).expect(200)
  await move('ST006', 'teen', 'S004', 23).expect(200)
  await move('C02', 'coach', 'S003', 24).expect(200)
  await move('P004', 'parent', 'S036', 25).expect(400)
  await move('P004', 'parent', 'S002', 25).expect(200)
  expect(records()).toHaveLength(4)
  await api.post('/reset').send({}).expect(200)
  await move('P004', 'parent', 'S036', 25).expect(200)
  expect(records()).toHaveLength(1)
})

it('allows only one simultaneous move into the same mentor slot', async () => {
  const { call, records } = fixture()
  const responses = await Promise.all([['ST001', 'S001'], ['ST005', 'S002']].map(([id, session_id]) =>
    call('reschedule_session', id, 'teen', { session_id, new_datetime: newTime })))
  expect(responses.map(r => r.status).sort()).toEqual([200, 400])
  expect(records()).toHaveLength(1)
})

it('leaves sessions untouched and redacts filesystem details if appending fails', async () => {
  const { path, call } = fixture()
  mkdirSync(path)
  const { body } = await call('reschedule_session', 'P014', 'parent',
    { session_id: 'S005', new_datetime: newTime }).expect(500)
  expect(body).toEqual({ ok: false, error: { code: 'invalid_request', message: 'Could not complete request.' } })
  const list = await call('list_sessions', 'P014', 'parent', { student_id: 'ST014' })
  expect(list.body.data.sessions.at(-1).start).toBe('2026-12-29T16:30:00+05:30')
})

it('refuses malformed reset requests without clearing data or affecting other app instances', async () => {
  const first = fixture()
  const second = fixture()
  await first.call('reschedule_session', 'P014', 'parent', { session_id: 'S005', new_datetime: newTime }).expect(200)
  await first.api.post('/reset').type('text').send('unexpected').expect(400)
  await first.api.post('/reset').send({ student_id: 'ST014' }).expect(400)
  await second.api.post('/reset').expect(200)
  const list = (app: typeof first) => app.call('list_sessions', 'P014', 'parent', { student_id: 'ST014' })
  expect((await list(first)).body.data.sessions.at(-1).start).toBe(newTime)
  expect((await list(second)).body.data.sessions.at(-1).start).toBe('2026-12-29T16:30:00+05:30')
  expect(first.records()).toHaveLength(1)
  expect(second.log()).toBe('')
})
