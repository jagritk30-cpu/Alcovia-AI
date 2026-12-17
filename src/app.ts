import express, { type ErrorRequestHandler } from 'express'
import { z } from 'zod'
import { authorize } from './access.ts'
import { ToolError } from './errors.ts'
import { checkJson, checkOrigin, envelope } from './request.ts'
import { createState } from './state.ts'
import { tools } from './tools.ts'

const errors: ErrorRequestHandler = (error, _req, res, _next) => {
  if (error instanceof ToolError) {
    res.status(error.status).json({ ok: false, error: { code: error.code, message: error.message } })
    return
  }
  const badInput = error.status >= 400 && error.status < 500
  res.status(badInput ? 400 : 500).json({
    ok: false,
    error: { code: 'invalid_request', message: badInput ? 'Invalid JSON request.' : 'Could not complete request.' },
  })
}

export function createApp(logPath?: string) {
  const state = createState(logPath)
  const app = express()
  app.disable('x-powered-by')
  app.enable('case sensitive routing')
  app.enable('strict routing')
  app.use(checkOrigin)
  app.use(express.json({ limit: '32kb', verify: checkJson }))
  app.get('/tools', (_req, res) => res.json(tools.map(t => t.definition)))
  for (const { definition, invoke } of tools) {
    app.post('/tools/' + definition.name, (req, res) => {
      const parsed = envelope.safeParse(req.body)
      if (!parsed.success) throw new ToolError('invalid_request', 'Expected caller_id, role and an args object.')
      const { caller_id, role, args } = parsed.data
      const access = authorize({ caller_id, role }, state.sessions)
      res.json({ ok: true, data: invoke(args, access, state) })
    })
  }
  app.post('/reset', (req, res) => {
    const hasBody = req.headers['transfer-encoding'] || Number(req.headers['content-length']) > 0
    if (hasBody && !z.strictObject({}).safeParse(req.body).success) {
      throw new ToolError('invalid_request', 'Reset takes no arguments.')
    }
    state.reset()
    res.json({ ok: true, data: {} })
  })
  app.use(() => { throw new ToolError('not_found', 'Unknown endpoint.') })
  app.use(errors)
  return app
}
