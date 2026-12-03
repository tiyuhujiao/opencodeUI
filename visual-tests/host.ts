import type { Page } from '@playwright/test'

export type VisualHostOptions = {
  theme?: 'light' | 'dark'
  pendingQuestion?: boolean
}

export async function installVisualHost(
  page: Page,
  options: VisualHostOptions = {}
): Promise<void> {
  await page.addInitScript((settings) => {
    const scope = window as unknown as {
      acquireVsCodeApi?: () => {
        postMessage: (message: unknown) => void
        getState: () => unknown
        setState: (state: unknown) => unknown
      }
      __visualMessages?: unknown[]
    }

    window.localStorage.setItem('opencode-ui.theme', settings.theme ?? 'light')
    window.localStorage.setItem('opencode-ui.language', 'en')
    scope.__visualMessages = []

    const now = 1_796_200_000_000
    const transcript = [
      {
        id: 'visual-user',
        created: now,
        role: 'user',
        parts: [{ type: 'text', text: 'Review the module boundaries in this workspace.' }]
      },
      {
        id: 'visual-assistant',
        created: now + 1,
        role: 'assistant',
        parts: [
          { type: 'reasoning', text: 'I am checking the focused responsibilities and their callers.' },
          {
            type: 'tool',
            toolName: 'bash',
            status: 'completed',
            raw: {
              state: {
                input: { command: 'npm test' },
                output: 'All focused tests passed.'
              }
            }
          },
          { type: 'text', text: 'The current behavior is preserved across the extracted boundaries.' }
        ]
      },
      {
        id: 'visual-todos',
        created: now + 2,
        role: 'assistant',
        parts: [
          {
            type: 'tool',
            toolName: 'todowrite',
            status: 'completed',
            raw: {
              state: {
                input: {
                  todos: [
                    { content: 'Map the existing responsibilities', status: 'completed', priority: 'high' },
                    { content: 'Verify the extracted module contracts', status: 'in_progress', priority: 'high' },
                    { content: 'Run the full release checks', status: 'pending', priority: 'medium' }
                  ]
                }
              }
            }
          }
        ]
      }
    ]

    const providerDraft = {
      originalId: 'openai',
      nativeJson: '{}',
      id: 'openai',
      configId: 'openai',
      custom: true,
      name: 'OpenAI',
      api: '',
      npm: '@ai-sdk/openai',
      env: ['OPENAI_API_KEY'],
      whitelist: [],
      blacklist: [],
      baseURL: 'https://api.openai.com/v1',
      enterpriseUrl: '',
      setCacheKey: null,
      timeout: null,
      headerTimeout: null,
      chunkTimeout: null,
      headers: [],
      credential: {
        mode: 'store',
        initialMode: 'store',
        value: '',
        env: 'OPENAI_API_KEY',
        hasConfigValue: false,
        hasStoreValue: true,
        connected: true
      },
      optionExtrasJson: '{}',
      providerExtrasJson: '{}',
      models: [
        {
          originalId: 'gpt-4.1',
          nativeJson: '{}',
          id: 'gpt-4.1',
          apiModelId: 'gpt-4.1',
          name: 'GPT-4.1',
          description: 'General-purpose model for coding and analysis.',
          api: '',
          npm: '@ai-sdk/openai',
          family: 'gpt',
          releaseDate: '',
          status: 'active',
          experimental: false,
          attachment: true,
          reasoning: true,
          temperature: true,
          toolCall: true,
          interleaved: null,
          limit: { context: 1_047_576, input: 1_000_000, output: 32_768 },
          cost: {
            input: 2,
            output: 8,
            cacheRead: 0.5,
            cacheWrite: null,
            contextOver200k: { input: null, output: null, cacheRead: null, cacheWrite: null }
          },
          modalities: { input: ['text', 'image'], output: ['text'] },
          headers: [],
          optionsJson: '{}',
          variantsJson: '{}',
          extrasJson: '{}'
        }
      ]
    }

    const providerSettingsSnapshot = {
      scope: 'global',
      path: 'C:\\visual-workspace\\opencode.json',
      exists: true,
      revision: 'visual-revision',
      workspaceAvailable: true,
      sources: [
        {
          id: 'visual-source',
          path: 'C:\\visual-workspace\\opencode.json',
          providerIds: ['openai']
        }
      ],
      sourceId: 'visual-source',
      catalog: [
        {
          id: 'openai',
          label: 'OpenAI',
          source: 'api',
          api: '',
          npm: '@ai-sdk/openai',
          builtIn: false,
          connected: false,
          credentialStored: true,
          credentialType: 'api',
          configuredInScope: true,
          env: ['OPENAI_API_KEY'],
          modelCount: 1,
          authMethods: []
        }
      ],
      configured: [providerDraft]
    }

    const pendingQuestion = settings.pendingQuestion
      ? {
          questionId: 'visual-question',
          sessionId: 'visual-session',
          questions: [
            {
              header: 'Deployment target',
              question: 'Where should this change be deployed?',
              options: [
                { label: 'Staging', description: 'Deploy to the shared staging environment.' },
                { label: 'Production', description: 'Deploy to the production environment.' }
              ],
              multiple: false,
              custom: true
            },
            {
              header: 'Release notes',
              question: 'Should the release note mention the internal refactor?',
              options: [
                { label: 'Yes', description: 'Include a short maintenance note.' },
                { label: 'No', description: 'Keep the release note focused on user-visible changes.' }
              ],
              multiple: false,
              custom: false
            }
          ]
        }
      : undefined

    const activeRun = settings.pendingQuestion
      ? {
          requestId: 'visual-run',
          revision: 1,
          sessionId: 'visual-session',
          startedAt: now,
          promptText: 'Review the module boundaries in this workspace.',
          placeholderTitle: 'Module boundary review',
          startedNewSession: false,
          transcript: [],
          assistantIndex: 0,
          pendingQuestion
        }
      : undefined

    const makeResponse = (message: Record<string, unknown>): Record<string, unknown> | null => {
      const requestId = typeof message.requestId === 'string' ? message.requestId : ''
      switch (message.type) {
        case 'webview.ready':
          return {
            type: 'webview.ready.ack',
            requestId,
            ok: true,
            payload: {
              hostKind: 'local-windows',
              isSupportedHost: true,
              workspaceFolderPath: 'C:\\visual-workspace',
              lastSelectedModel: 'openai/gpt-4.1',
              lastSelectedAgent: 'build',
              queue: {
                items: [
                  {
                    id: 'queue-visual-1',
                    message: 'Confirm the unchanged queue editing flow',
                    createdAt: now,
                    attachmentCount: 1,
                    locked: false
                  },
                  {
                    id: 'queue-visual-2',
                    message: 'Run the final verification suite',
                    createdAt: now + 1,
                    attachmentCount: 0,
                    locked: false
                  }
                ]
              },
              ...(activeRun ? { activeRun } : {})
            }
          }
        case 'sessions.list':
          return {
            type: 'sessions.list.response',
            requestId,
            ok: true,
            payload: {
              sessions: [{
                id: 'visual-session',
                title: 'Module boundary review',
                updated: '2026-12-02T00:00:00.000Z'
              }]
            }
          }
        case 'session.export':
          return {
            type: 'session.export.response',
            requestId,
            ok: true,
            payload: { messages: transcript }
          }
        case 'providers.list':
          return {
            type: 'providers.list.response',
            requestId,
            ok: true,
            payload: { providers: [{ id: 'openai', label: 'OpenAI' }] }
          }
        case 'models.list':
          return {
            type: 'models.list.response',
            requestId,
            ok: true,
            payload: {
              models: [{
                name: 'openai/gpt-4.1',
                variants: ['low', 'medium', 'high'],
                supportsThinking: true,
                contextWindow: 1_047_576
              }]
            }
          }
        case 'agents.list':
          return {
            type: 'agents.list.response',
            requestId,
            ok: true,
            payload: {
              agents: [{ name: 'build', isPrimary: true, displayName: 'Build' }]
            }
          }
        case 'composer.resources.list':
          return {
            type: 'composer.resources.list.response',
            requestId,
            ok: true,
            payload: { commands: [], skills: [], mcpServers: [] }
          }
        case 'selfcheck.run':
          return {
            type: 'selfcheck.response',
            requestId,
            ok: true,
            payload: {
              hostKind: 'local-windows',
              isSupportedHost: true,
              opencodeBinary: 'opencode',
              opencode: {
                binary: 'opencode',
                minimumVersion: '1.0.0',
                isCompatible: true,
                version: '1.18.15'
              },
              health: { ok: true, version: '1.18.15' },
              sessions: { ok: true, count: 1 },
              models: { ok: true, count: 1 },
              agents: { ok: true, count: 1 }
            }
          }
        case 'provider.settings.get':
          return {
            type: 'provider.settings.get.response',
            requestId,
            ok: true,
            payload: providerSettingsSnapshot
          }
        default:
          return null
      }
    }

    scope.acquireVsCodeApi = () => ({
      postMessage(message) {
        const request = message as Record<string, unknown>
        scope.__visualMessages?.push(request)
        const response = makeResponse(request)
        if (response) {
          window.setTimeout(() => {
            window.dispatchEvent(new MessageEvent('message', { data: response }))
          }, 0)
        }
      },
      getState: () => ({ selectedSessionId: 'visual-session' }),
      setState: (state) => state
    })
  }, options)
}
