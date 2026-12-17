import { expect, it } from 'vitest'
import { fixture } from './fixture.ts'

it('keeps both Aaravs in scope and handles dirty whitespace and case', async () => {
  const { call } = fixture()
  const list = async (name: string) => (await call('list_students', 'C02', 'coach', { name })).body.data.students
  expect(await list(' AARav ')).toMatchObject([{ student_id: 'ST003' }, { student_id: 'ST011' }])
  expect(await list('aarav   khanna')).toMatchObject([{ name: 'aarav khanna' }])
  expect(await list('.*')).toEqual([])
})

it('distinguishes an absent roadmap from empty progress and session history', async () => {
  const { call } = fixture()
  const args = { student_id: 'ST015' }
  const { body } = await call('get_roadmap', 'P015', 'parent', args).expect(404)
  expect(body.error.code).toBe('not_found')
  expect((await call('get_progress', 'P015', 'parent', args)).body.data.entries).toEqual([])
  expect((await call('list_sessions', 'P015', 'parent', { ...args, status: 'past' })).body.data.sessions).toEqual([])
  expect((await call('list_sessions', 'P015', 'parent', args)).body.data.sessions).toMatchObject([{ session_id: 'S068' }])
})

it('does not rewrite a roadmap using contradictory free-text progress', async () => {
  const { call } = fixture()
  const args = { student_id: 'ST002' }
  const roadmap = (await call('get_roadmap', 'ST002', 'teen', args)).body.data
  expect(roadmap.goals[0].milestones[1]).toMatchObject({ title: 'Build the first prototype', status: 'done' })
  const { entries } = (await call('get_progress', 'ST002', 'teen', args)).body.data
  expect(entries.at(-1)).toMatchObject({ log_id: 'L057', text: expect.stringContaining('still pending') })
})

it.each([
  ['ST002', '2026-12-17', 'L006'], ['ST006', '2026-12-07', 'L023'],
  ['ST011', '2026-11-09', 'L042'], ['ST003', '2026-11-02', 'L010'],
])('normalizes fixture dates and IDs before inclusive filtering for %s', async (student_id, date, log_id) => {
  const { body } = await fixture().call('get_progress', student_id, 'teen', { student_id, from: date, to: date })
  expect(body.data.entries).toEqual([{ student_id, date, log_id, text: expect.any(String) }])
})

it.each([
  [{}, ['L001', 'L003', 'L002', 'L004']],
  [{ from: '2026-11-22' }, ['L002', 'L004']],
  [{ to: '2026-11-17' }, ['L001', 'L003']],
  [{ from: '2026-11-17', to: '2026-11-22' }, ['L003', 'L002']],
  [{ to: '2025-12-31' }, []],
])('sorts progress with bounds %j', async (bounds, expected) => {
  const { body } = await fixture().call('get_progress', 'C01', 'coach', { student_id: 'ST001', ...bounds })
  expect(body.data.entries.map((e: {log_id: string}) => e.log_id)).toEqual(expected)
})

it.each([
  ['ST002', 'past', ['S019', 'S006', 'S017', 'S018']],
  ['ST002', 'upcoming', ['S020']],
  ['ST007', 'upcoming', ['S007', 'S040']],
  ['ST004', 'upcoming', ['S028']],
  ['ST004', undefined, ['S025', 'S026', 'S027', 'S009', 'S028']],
  ['ST012', 'past', ['S058', 'S059', 'S057']],
  ['ST013', 'upcoming', []],
])('classifies %s sessions by actual instant and status (%s)', async (student_id, status, expected) => {
  const { body } = await fixture().call('list_sessions', student_id, 'teen', { student_id, status }).expect(200)
  expect(body.data.sessions.map((s: {session_id: string}) => s.session_id)).toEqual(expected)
})

it.each([
  ['refund policy', 'F018'], ['how do I reschedule a session?', 'F017'],
  ['how much notice to move my session?', 'F017'], ['mentor session duration', 'F004'],
  ['can I switch mentors?', 'F010'], ['sibling discount', 'F015'], ['winter break', 'F016'],
  ['WhatsApp support hours', 'F022'], ['how is student data protected', 'F019'],
  ['workshop timings', 'F009'], ['payment methods', 'F014'], ['how do I contact my coach?', 'F006'],
])('retrieves only current relevant FAQ for %s', async (query, faq_id) => {
  const { body } = await fixture().call('search_faqs', 'P002', 'parent', { query }).expect(200)
  expect(body.data.results).toEqual([{
    faq_id, question: expect.any(String), answer: expect.any(String), updated_at: expect.any(String),
  }])
})

it.each(['scholarships', 'what is the price of a mentor session?', 'retention discount',
  'escalation SLA', 'student phone numbers', 'the', '???', 'internal', 'mentor salary'])(
  'does not fall back to a guess or leak internal material for %s', async query => {
    const { call } = fixture()
    for (const [id, role] of [['ST002', 'teen'], ['P002', 'parent']]) {
      expect((await call('search_faqs', id, role, { query })).body.data.results).toEqual([])
    }
  })

it('lets coaches retrieve internal policies', async () => {
  const { call } = fixture()
  for (const [query, faq_id] of [['retention discount', 'F020'], ['escalation SLA', 'F021']]) {
    const { body } = await call('search_faqs', 'C03', 'coach', { query })
    expect(body.data.results).toMatchObject([{ faq_id }])
  }
})

it('returns the newest exact answer for every FAQ question, including coach-only topics', async () => {
  const { call } = fixture()
  const { default: faqs } = await import('../data/faqs.json', { with: { type: 'json' } })
  for (const { question } of faqs) {
    const current = faqs.filter(f => f.question === question)
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at))[0]
    const { body } = await call('search_faqs', 'C02', 'coach', { query: question }).expect(200)
    expect(body.data.results).toEqual([{
      question, faq_id: current.faq_id, answer: current.answer, updated_at: current.updated_at,
    }])
  }
})

it.each(['Can I change my coach?', 'How much are sessions?', 'How many sessions do I get?'])(
  'does not use incidental answer words to guess at %s', async query => {
    const { body } = await fixture().call('search_faqs', 'P004', 'parent', { query })
    expect(body.data.results).toEqual([])
  })

it.each([
  ['how many times can I reschedule a session per month?', 'F017'],
  ['what is the latest refund window?', 'F018'],
  ['can I pay in installments?', 'F014'],
  ['coach check-in duration', 'F004'],
])('matches alternate phrasing for %s', async (query, faq_id) => {
  const { body } = await fixture().call('search_faqs', 'ST006', 'teen', { query })
  expect(body.data.results).toMatchObject([{ faq_id }])
})

it.each(['Who is my coach?', 'When is my session?', 'Who is my mentor?', 'How many students are there?',
  'How many mentor sessions can I get?', 'Where are workshops held?', 'I need help', 'How is my progress?'])(
  'declines unsupported FAQ intent for %s', async query => {
    const { body } = await fixture().call('search_faqs', 'ST002', 'teen', { query }).expect(200)
    expect(body.data.results).toEqual([])
  })

it.each([
  ['How many sessions can I reschedule each month?', 'F017'],
  ['What is the refund policy for the programme?', 'F018'],
  ['How long do I have to request a refund?', 'F018'],
  ['Can I pay by card?', 'F014'], ['Who can see my data?', 'F019'],
  ['How long does it take to change my mentor?', 'F010'],
  ['How long is the winter break?', 'F016'], ['How fast do coaches reply?', 'F006'],
  ['Does the programme offer a sibling discount?', 'F015'],
])('finds supported FAQ paraphrases for %s', async (query, faq_id) => {
  const { body } = await fixture().call('search_faqs', 'ST002', 'teen', { query }).expect(200)
  expect(body.data.results).toMatchObject([{ faq_id }])
})
