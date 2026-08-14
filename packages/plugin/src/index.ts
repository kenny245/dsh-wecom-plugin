import type { Context } from 'cordis'

export const name = 'dsh-wecom-archive'

export interface Config {
  serviceUrl: string
  audience: string
  timeoutMs: number
  serviceToken: string
}

export interface SearchRequest {
  query: string
  auditReason?: string
}

export interface TodoDraftRequest {
  selectedMessageIds: string[]
  auditReason?: string
}

export interface ArchiveSearchResult {
  messageId: string
  conversationId: string
  sentAt: string
  excerpt: string
  citation: { messageId: string; sentAt: string }
}

export interface TodoDraftResult {
  items: Array<{
    task: string
    assignee: string | null
    deadline: string | null
    sources: Array<{ messageId: string; sentAt: string }>
    confirmation: 'high' | 'medium' | 'low'
    uncertainties: string[]
  }>
}

export interface WeComArchiveClient {
  search(request: SearchRequest): Promise<ArchiveSearchResult[]>
  draftTodos(request: TodoDraftRequest): Promise<TodoDraftResult>
}

export class ArchiveServiceClientError extends Error {
  public readonly code: 'PLUGIN_CONFIG_INVALID' | 'PLUGIN_SERVICE_UNAVAILABLE' | 'PLUGIN_SERVICE_REJECTED'

  constructor(code: 'PLUGIN_CONFIG_INVALID' | 'PLUGIN_SERVICE_UNAVAILABLE' | 'PLUGIN_SERVICE_REJECTED') {
    super(code)
    this.name = 'ArchiveServiceClientError'
    this.code = code
  }
}

function validateConfig(config: Config): void {
  const url = new URL(config.serviceUrl)
  if (url.protocol !== 'https:' || !config.audience.trim() || !config.serviceToken.trim() || config.timeoutMs < 1) {
    throw new ArchiveServiceClientError('PLUGIN_CONFIG_INVALID')
  }
}

async function postJson<T>(config: Config, path: string, body: object): Promise<T> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), config.timeoutMs)
  try {
    const response = await fetch(new URL(path, config.serviceUrl), {
      method: 'POST',
      headers: {
        authorization: `Bearer ${config.serviceToken}`,
        'content-type': 'application/json',
        'x-dsh-audience': config.audience
      },
      body: JSON.stringify(body),
      signal: controller.signal
    })
    if (!response.ok) {
      throw new ArchiveServiceClientError('PLUGIN_SERVICE_REJECTED')
    }
    return await response.json() as T
  } catch (error) {
    if (error instanceof ArchiveServiceClientError) {
      throw error
    }
    throw new ArchiveServiceClientError('PLUGIN_SERVICE_UNAVAILABLE')
  } finally {
    clearTimeout(timeout)
  }
}

export function createWeComArchiveClient(config: Config): WeComArchiveClient {
  validateConfig(config)
  return {
    search: (request) => postJson<ArchiveSearchResult[]>(config, '/v1/search', request),
    draftTodos: (request) => postJson<TodoDraftResult>(config, '/v1/todo-drafts', request)
  }
}

declare module 'cordis' {
  interface Context {
    wecomArchive: WeComArchiveClient
  }
}

export function apply(ctx: Context, config: Config): void {
  ctx.provide('wecomArchive', createWeComArchiveClient(config))
}
