import { Ajv } from 'ajv'
import { expect, it } from 'vitest'
import samples from '../data/sample_calls.json' with { type: 'json' }
import { fixture } from './fixture.ts'

it.each(samples)('matches sample $tool', async ({ tool, request, response }) => {
  const { api } = fixture()
  const { body } = await api.post('/tools/' + tool).send(request).expect(200)
  const expected = structuredClone(response)
  if (expected.data.task) expected.data.task.task_id = expect.stringMatching(/\S/)
  if (expected.data.feedback) expected.data.feedback.feedback_id = expect.stringMatching(/\S/)
  expect(body).toEqual(expected)
})

it('publishes eight valid, closed schemas that accept the supplied examples', async () => {
  const { body } = await fixture().api.get('/tools').expect(200)
  expect(body.map((t: { name: string }) => t.name)).toEqual(samples.map(s => s.tool))
  const ajv = new Ajv({ validateFormats: false })
  for (const [i, { name, description, parameters }] of body.entries()) {
    expect(name).toBe(samples[i].tool)
    expect(description.length).toBeGreaterThan(60)
    expect(parameters).toMatchObject({
      type: 'object', additionalProperties: false, required: expect.any(Array), properties: expect.any(Object),
    })
    const validate = ajv.compile(parameters)
    expect(validate(samples[i].request.args)).toBe(true)
    expect(validate({ ...samples[i].request.args, override: true })).toBe(false)
    for (const key of parameters.required) {
      const missing = { ...samples[i].request.args }
      Reflect.deleteProperty(missing, key)
      expect(validate(missing)).toBe(false)
    }
  }
})
