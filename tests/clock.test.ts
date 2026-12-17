import { expect, it, vi } from 'vitest'
import { fixture } from './fixture.ts'

// Change only the imported reference clock in this test file. S007 starts
// exactly at this instant, 90 minutes later than the supplied meta.now.
vi.mock('../data/meta.json', () => ({
  default: { now: '2026-12-21T11:30:00+05:30', timezone: 'Asia/Kolkata' },
}))

it('uses the reference clock for classification, notice and logging even with an unrelated host date', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    vi.setSystemTime('2040-03-18T00:00:00Z')
    const { call, records } = fixture()
    for (const status of ['past', 'upcoming']) {
      const { body } = await call('list_sessions', 'P008', 'parent', { student_id: 'ST007', status }).expect(200)
      const ids = body.data.sessions.map((s: { session_id: string }) => s.session_id)
      expect(ids).toEqual(status === 'past' ? ['S037', 'S038', 'S039', 'S007'] : ['S040'])
    }
    const move = (new_datetime: string) => call('reschedule_session', 'P014', 'parent', { session_id: 'S005', new_datetime })
    await move('2026-12-21T17:59:59.999Z').expect(400)
    await move('2026-12-21T13:00:00-05:00').expect(200)
    expect(records()).toMatchObject([{ timestamp: '2026-12-21T11:30:00+05:30' }])
  } finally {
    vi.useRealTimers()
  }
})
