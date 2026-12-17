const statuses = { forbidden: 403, not_found: 404, invalid_request: 400, needs_clarification: 400 }

export class ToolError extends Error {
  readonly code: keyof typeof statuses
  readonly status: number

  constructor(code: keyof typeof statuses, message: string) {
    super(message)
    this.code = code
    this.status = statuses[code]
  }
}
