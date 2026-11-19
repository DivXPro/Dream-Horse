export type AttachmentScope = { dramaId: string; userId: string; sessionId: string }

export type AgentAttachmentLimits = {
  maxBytes: number
  maxPerMessage: number
  maxSessionBytes: number
  textInlineMaxBytes: number
}

export class AgentAttachmentError extends Error {
  constructor(
    public statusCode: number,
    public code: string,
    message: string,
  ) {
    super(message)
    this.name = 'AgentAttachmentError'
  }
}
