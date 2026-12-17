import type { Faq } from './data.ts'

const filler = new Set(`a an the is are be been being do does did can could would should will
  i me my we our you your they their it this that there have has how what when where who which
  if of for from in on with about by and to at as per each get need please tell show much many often
  policy rules rule available allowed any latest current`.split(/\s+/))

const synonyms = [
  'programme program programmes programs', 'session sessions', 'mentor mentors mentoring',
  'coach coaches', 'parent parents', 'student students teen teens', 'workshop workshops',
  'report reports', 'refund refunds refundable', 'payment payments pay paying',
  'discount discounts', 'sibling siblings', 'certificate certificates', 'application applications',
  'escalation escalations', 'hour hours', 'month months monthly', 'day days', 'minute minutes',
  'reschedule rescheduled rescheduling move moving postpone', 'change changing switch replace',
  'miss missed missing misses', 'pause paused pausing', 'contact reach message',
  'long length duration', 'held schedule timings', 'track tracking tracked',
  'protected protection privacy private', 'method methods options', 'university college',
  'instalments installments instalment installment', 'fee fees', 'limit limits', 'card cards',
  'see view visible access', 'reply respond response', 'fast quickly soon', 'week weeks',
]
const aliases = new Map<string, string>()
for (const group of synonyms) {
  const words = group.split(' ')
  for (const word of words) aliases.set(word, words[0])
}

function terms(text: string) {
  const words = text.toLowerCase().replace(/['’]s\b/g, '').match(/[\p{L}\p{N}]+/gu) ?? []
  return new Set(words.filter(w => !filler.has(w)).map(w => aliases.get(w) ?? w))
}

// Searchable qualifiers for each question topic. Matching arbitrary answer
// words would turn "change my coach" into a hit on the mentor-change FAQ.
const qualifiers = new Map(Object.entries({
  programme: 'age long year teens',
  long: 'minutes coach check ins one',
  miss: 'without notice mentor',
  contact: 'reply fast time app',
  report: 'frequency monthly',
  download: 'link',
  workshop: 'time frequency',
  change: 'long take time weeks',
  pause: 'weeks exams travel',
  roadmap: 'goals milestones',
  payment: 'UPI banking cards quarterly instalments fees',
  sibling: 'family second child programme offer',
  winter: 'session dates december january long',
  reschedule: 'notice hours time times minimum maximum monthly limit advance mentor',
  refund: 'window days pro rata period deadline programme long request',
  data: 'see parent',
  retention: 'renewal approval',
  escalation: 'reply time resolution',
  support: 'time',
}))

const generic = new Set(['help', 'student', 'parent', 'coach', 'mentor', 'session', 'offer', 'long', 'time'])
const answerTopics = new Set(['upi', 'instalments', 'renewal', 'milestones', 'check'])

function score(faq: Faq, query: string[]) {
  const question = terms(faq.question)
  const context = terms([...question].map(w => qualifiers.get(w) ?? '').join(' '))
  if (!query.every(w => question.has(w) || context.has(w))) return 0
  const hits = query.filter(w => question.has(w)).length
  if (!hits && !query.some(w => answerTopics.has(w))) return 0
  return 1 + hits
}

function queryTerms(query: string) {
  const words = terms(query)
  const normalized = query.toLowerCase().replace(/\s+/g, ' ')
  if (words.has('change') && words.has('session') && !words.has('mentor')) {
    words.delete('change')
    words.add('reschedule')
  }
  // A question about a location, price, count or personal record needs
  // evidence for that intent, even if the subject occurs in many FAQs.
  if (/\bwhere\b/.test(normalized) && !words.has('download')) return []
  if (/\bhow much\b/.test(normalized) && !['notice', 'time', 'discount', 'refund'].some(w => words.has(w))) return []
  if (/\bhow (often|many (mentor )?sessions)\b/.test(normalized) && !words.has('reschedule')) words.add('frequency')
  if (words.size === 1 && words.has('progress') && /\b(my|our)\b/.test(normalized)) return []
  const asksDuration = words.has('long') && (words.has('session') || words.has('mentor'))
  if (!asksDuration && [...words].every(w => generic.has(w))) return []
  return [...words]
}

export function searchFaqs(visible: Faq[], query: string) {
  const words = queryTerms(query)
  if (!words.length) return { results: [] }

  const latest = new Map<string, Faq>()
  for (const faq of visible) {
    const key = faq.question.trim().toLowerCase()
    const previous = latest.get(key)
    if (!previous || faq.updated_at > previous.updated_at) latest.set(key, faq)
  }
  const matches = [...latest.values()]
    .map(faq => ({ faq, rank: score(faq, words) }))
    .filter(m => m.rank > 0)
    .sort((a, b) => b.rank - a.rank || a.faq.question.length - b.faq.question.length ||
      b.faq.updated_at.localeCompare(a.faq.updated_at))
  const results = matches.filter(m => m.rank === matches[0].rank)
    .map(({ faq: { faq_id, question, answer, updated_at } }) => ({ faq_id, question, answer, updated_at }))
  return { results }
}
