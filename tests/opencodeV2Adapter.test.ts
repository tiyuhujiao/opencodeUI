import { describe, expect, it, vi } from 'vitest';
import {
  createOpencodeV2AdapterState,
  formatServeErrorBody,
  normalizeSessionMessages,
  requestOpencodeV2Json
} from '../src/bridge/opencodeV2Adapter';

const endpoint = {
  baseUrl: 'http://127.0.0.1:4096',
  password: 'secret'
};

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}

function call(
  fetchMock: ReturnType<typeof vi.fn>,
  pathname: string,
  options: {
    method?: string;
    body?: string;
    includeCwd?: boolean;
    cwd?: string;
  } = {}
) {
  return requestOpencodeV2Json(
    createOpencodeV2AdapterState(),
    fetchMock as never,
    endpoint,
    pathname,
    {
      method: options.method ?? 'GET',
      body: options.body,
      includeCwd: options.includeCwd ?? true,
      cwd: options.cwd ?? '/workspace'
    },
    options.cwd ?? '/workspace'
  );
}

function nativeProviderFetcher(snapshot: {
  providers: unknown[];
  integrations: unknown[];
  models?: unknown[];
  credentials?: unknown[];
}) {
  const requests: Array<{ path: string; method: string; body?: unknown; headers?: Record<string, string> }> = [];
  const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(input)).pathname;
    const method = init?.method ?? 'GET';
    requests.push({
      path, method,
      ...(typeof init?.body === 'string' ? { body: JSON.parse(init.body) as unknown } : {}),
      headers: init?.headers as Record<string, string> | undefined
    });
    if (path === '/api/provider') return json({ data: snapshot.providers });
    if (path === '/api/model') return json({ data: snapshot.models ?? [] });
    if (path === '/api/integration') return json({ data: snapshot.integrations });
    if (path === '/api/credential' && method === 'GET') return json({ data: snapshot.credentials ?? [] });
    if (path.endsWith('/connect/key') && method === 'POST') return json({});
    if (path.endsWith('/connect/oauth') && method === 'POST') {
      return json({ data: {
        attemptID: 'attempt-owned', url: 'https://auth.test', mode: 'code', instructions: '',
        time: { created: Date.now(), expires: Date.now() + 60_000 }
      } });
    }
    if (path.endsWith('/connect/oauth/attempt-owned') && method === 'GET') {
      return json({ data: { status: 'complete' } });
    }
    if (method === 'DELETE' || (path.endsWith('/complete') && method === 'POST')) {
      return new Response(null, { status: 204 });
    }
    throw new Error(`Unexpected ${method} ${path}`);
  });
  return { fetchMock, requests };
}

describe('OpenCode V2 adapter', () => {
  it('retains native config source order without forwarding configuration or credential values', async () => {
    const entries = [
      {
        type: 'document',
        path: 'C:\\Users\\example\\.config\\opencode\\opencode.jsonc',
        info: { providers: { demo: { settings: { apiKey: 'private-key' } } } }
      },
      {
        type: 'directory',
        path: '/workspace/.opencode',
        content: 'private-content'
      },
      {
        type: 'document',
        path: '/workspace/.opencode/opencode.jsonc',
        info: { agents: { build: { request: { headers: { Authorization: 'private-header' } } } } },
        headers: { authorization: 'private-top-level-header' }
      }
    ];
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      expect(new URL(String(input)).pathname).toBe('/api/config');
      return json(entries);
    });

    const result = await call(fetchMock, '/config/sources');

    expect(result).toEqual([
      { type: 'document', path: 'C:\\Users\\example\\.config\\opencode\\opencode.jsonc' },
      { type: 'directory', path: '/workspace/.opencode' },
      { type: 'document', path: '/workspace/.opencode/opencode.jsonc' }
    ]);
    expect(JSON.stringify(result)).not.toContain('private-');
    expect(entries[0]?.info).toEqual({
      providers: { demo: { settings: { apiKey: 'private-key' } } }
    });
  });

  it('filters malformed, inline, URI, and non-absolute config sources', async () => {
    const fetchMock = vi.fn(async () => json([
      null,
      [],
      'config',
      { type: 'unknown', path: '/workspace/config.json' },
      { type: 'document' },
      { type: 'document', path: null },
      { type: 'document', path: 42 },
      { type: 'document', path: '' },
      { type: 'document', path: '  ' },
      { type: 'document', path: 'opencode.jsonc' },
      { type: 'document', path: '~/opencode.jsonc' },
      { type: 'document', path: 'C:opencode.jsonc' },
      { type: 'directory', path: '\\opencode' },
      { type: 'document', path: 'https://example.test/config.json' },
      { type: 'document', path: 'file:///workspace/opencode.jsonc' },
      { type: 'document', path: 'OPENCODE_CONFIG_CONTENT' },
      { type: 'document', path: '/workspace/config\u0000.json' },
      { type: 'directory', path: '\\\\server\\share\\opencode' },
      { type: 'document', path: '/workspace/opencode.jsonc' }
    ]));

    await expect(call(fetchMock, '/config/sources')).resolves.toEqual([
      { type: 'directory', path: '\\\\server\\share\\opencode' },
      { type: 'document', path: '/workspace/opencode.jsonc' }
    ]);
    for (const value of [undefined, null, {}, { data: [] }]) {
      const malformed = vi.fn(async () => json(value));
      await expect(call(malformed, '/config/sources')).resolves.toEqual([]);
    }
  });

  it('binds config source discovery to the explicit or default directory and preserves unscoped requests', async () => {
    const requests: Array<{ path: string; directory?: string }> = [];
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      requests.push({
        path: url.pathname + url.search,
        directory: (init?.headers as Record<string, string> | undefined)?.['x-opencode-directory']
      });
      return json([]);
    });

    await call(fetchMock, '/config/sources', { cwd: '/workspace/中文' });
    await requestOpencodeV2Json(
      createOpencodeV2AdapterState(), fetchMock as never, endpoint, '/config/sources',
      undefined, '/default-workspace'
    );
    await call(fetchMock, '/config/sources', { includeCwd: false });

    expect(requests).toEqual([
      { path: '/api/config', directory: encodeURIComponent('/workspace/中文') },
      { path: '/api/config', directory: encodeURIComponent('/default-workspace') },
      { path: '/api/config', directory: undefined }
    ]);
  });

  it('binds a new session to the request directory through the V2 payload', async () => {
    const fetched: Array<{ url: string; init?: RequestInit }> = [];
    const fetchMock = vi.fn(
      async (input: string | URL | Request, init?: RequestInit) => {
        fetched.push({ url: String(input), init });
        return json({
          data: {
            id: 'ses_created',
            projectID: 'project',
            title: 'Created',
            time: { created: 1_000, updated: 1_000 },
            location: { directory: '/workspace' }
          }
        });
      }
    );

    const result = await call(fetchMock, '/session', {
      method: 'POST',
      body: JSON.stringify({ title: 'Created' })
    });

    expect(result).toMatchObject({
      id: 'ses_created',
      directory: '/workspace'
    });
    expect(fetched).toHaveLength(1);
    expect(new URL(fetched[0]!.url).pathname).toBe('/api/session');
    expect(JSON.parse(String(fetched[0]!.init?.body))).toEqual({
      title: 'Created',
      location: { directory: '/workspace' }
    });
  });

  it('adds Basic auth, filters sessions by directory, and follows pagination cursors', async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input));
      expect(url.searchParams.get('directory')).toBe('/workspace');
      expect(url.searchParams.get('archived')).toBe('false');
      if (url.searchParams.get('cursor') === 'older') {
        return json({
          data: [
            {
              id: 'ses_older',
              projectID: 'project',
              title: 'Older',
              time: { created: 1_000, updated: 2_000 },
              location: { directory: '/workspace' }
            }
          ],
          cursor: {}
        });
      }
      expect(url.searchParams.get('order')).toBe('desc');
      return json({
        data: [
          {
            id: 'ses_newer',
            projectID: 'project',
            title: 'Newer',
            time: { created: 3_000, updated: 4_000 },
            location: { directory: '/workspace' }
          }
        ],
        cursor: { next: 'older' }
      });
    });

    const result = await call(fetchMock, '/session');

    expect(result).toEqual([
      expect.objectContaining({
        id: 'ses_newer',
        projectId: 'project',
        directory: '/workspace',
        updated: new Date(4_000).toISOString()
      }),
      expect.objectContaining({ id: 'ses_older' })
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const firstInit = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(firstInit.headers).toMatchObject({
      authorization: `Basic ${Buffer.from('opencode:secret').toString('base64')}`,
      'x-opencode-directory': encodeURIComponent('/workspace')
    });
  });

  it('normalizes V2 transcript messages into the existing info/parts contract', async () => {
    const fetchMock = vi.fn(async () =>
      json({
        data: [
          {
            id: 'msg_assistant',
            type: 'assistant',
            agent: 'build',
            model: { providerID: 'openai', id: 'gpt-5' },
            finish: 'stop',
            cost: 0,
            tokens: {
              input: 4,
              output: 2,
              reasoning: 1,
              cache: { read: 3, write: 0 }
            },
            time: { created: 11, streamed: 12, completed: 13 },
            content: [
              { type: 'reasoning', text: 'Think first' },
              { type: 'text', text: 'Done' },
              {
                type: 'tool',
                id: 'tool_1',
                name: 'read',
                state: {
                  status: 'completed',
                  input: { filePath: '/workspace/a.ts' },
                  content: [{ type: 'text', text: 'file body' }]
                },
                time: { created: 12, completed: 13 }
              }
            ]
          },
          {
            id: 'msg_user',
            type: 'user',
            text: 'Inspect this file',
            files: [{ uri: 'file:///workspace/a.ts', name: 'a.ts' }],
            time: { created: 10 }
          }
        ],
        cursor: {}
      })
    );

    const result = await call(fetchMock, '/session/ses_1/message');

    expect(result).toEqual([
      {
        info: expect.objectContaining({
          id: 'msg_user',
          sessionID: 'ses_1',
          role: 'user'
        }),
        parts: expect.arrayContaining([
          expect.objectContaining({ type: 'file', filename: 'a.ts' }),
          expect.objectContaining({ type: 'text', text: 'Inspect this file' })
        ])
      },
      {
        info: expect.objectContaining({
          id: 'msg_assistant',
          parentID: 'msg_user',
          role: 'assistant',
          providerID: 'openai',
          modelID: 'gpt-5',
          time: expect.objectContaining({ completed: 13 })
        }),
        parts: expect.arrayContaining([
          expect.objectContaining({ type: 'reasoning', text: 'Think first' }),
          expect.objectContaining({ type: 'text', text: 'Done' }),
          expect.objectContaining({
            type: 'tool',
            tool: 'read',
            state: expect.objectContaining({
              status: 'completed',
              output: 'file body'
            })
          })
        ])
      }
    ]);
  });

  it('preserves token-only and cost-only assistant messages without filling missing cost with zero', () => {
    const result = normalizeSessionMessages([
      { id: 'msg_tokens', type: 'assistant', tokens: { output: 0 }, content: [] },
      { id: 'msg_cost', type: 'assistant', cost: 0, content: [] },
      { id: 'msg_empty', type: 'assistant', tokens: {}, content: [] },
      { id: 'msg_invalid', type: 'assistant', cost: -1, content: [] },
      { id: 'msg_text', type: 'assistant', content: [{ type: 'text', text: 'Done' }] }
    ], 'ses_1');
    expect(result.map((message) => message.info.id)).toEqual([
      'msg_tokens', 'msg_cost', 'msg_text'
    ]);
    expect(result[0]?.info.tokens).toEqual({ output: 0 });
    expect(result[0]?.info).not.toHaveProperty('cost');
    expect(result[1]?.info.cost).toBe(0);
    expect(result[1]?.info).not.toHaveProperty('tokens');
    expect(result[2]?.info).not.toHaveProperty('cost');
    expect(result[2]?.info).not.toHaveProperty('tokens');
  });

  it('preserves synthetic text and non-object errors for reviewed-source validation', () => {
    const result = normalizeSessionMessages([
      {
        id: 'msg_synthetic',
        type: 'assistant',
        finish: 'stop',
        content: [
          { type: 'text', text: 'Visible response.' },
          { type: 'text', text: 'Injected context.', synthetic: true }
        ]
      },
      {
        id: 'msg_failed',
        type: 'assistant',
        finish: 'stop',
        error: 'Provider failed.',
        content: [{ type: 'text', text: 'Partial response.' }]
      },
      { id: 'msg_idle', type: 'idle', outcome: 'failed', error: 'Turn failed.', time: { created: 100 } }
    ], 'ses_1');
    expect(result[0]?.parts).toEqual([
      expect.objectContaining({ type: 'text', text: 'Visible response.' }),
      expect.objectContaining({ type: 'text', text: 'Injected context.', synthetic: true })
    ]);
    expect(result[0]?.parts[0]).not.toHaveProperty('synthetic');
    expect(result[1]?.info.error).toBe('Turn failed.');
    expect(result[1]?.info.finish).toBe('failed');
    const failed = normalizeSessionMessages([{
      id: 'msg_failed', type: 'assistant', finish: 'stop', error: 'Provider failed.',
      content: [{ type: 'text', text: 'Partial response.' }]
    }], 'ses_1');
    expect(failed[0]?.info.error).toBe('Provider failed.');
  });

  it('switches agent and model before admitting prompt input', async () => {
    const requests: Array<{ path: string; body?: string }> = [];
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      requests.push({
        path: url.pathname,
        ...(typeof init?.body === 'string' ? { body: init.body } : {})
      });
      if (url.pathname.endsWith('/agent') || url.pathname.endsWith('/model')) {
        return new Response(null, { status: 204 });
      }
      return json({
        data: {
          id: 'msg_queued',
          sessionID: 'ses_1',
          type: 'user'
        }
      });
    });

    await call(fetchMock, '/session/ses_1/prompt_async', {
      method: 'POST',
      body: JSON.stringify({
        messageID: 'msg_queued',
        agent: 'plan',
        model: { providerID: 'openai', modelID: 'gpt-5' },
        variant: 'high',
        parts: [
          { type: 'text', text: 'Continue' },
          {
            type: 'file',
            url: 'file:///workspace/a.ts',
            filename: 'a.ts',
            mime: 'text/plain'
          }
        ]
      })
    });

    expect(requests.map((request) => request.path)).toEqual([
      '/api/session/ses_1/agent',
      '/api/session/ses_1/model',
      '/api/session/ses_1/prompt'
    ]);
    expect(JSON.parse(requests[2]?.body ?? '{}')).toEqual({
      id: 'msg_queued',
      text: 'Continue',
      files: [
        {
          uri: 'file:///workspace/a.ts',
          name: 'a.ts',
          description: 'text/plain'
        }
      ],
      delivery: 'queue'
    });
  });

  it('maps session-scoped permission and question replies', async () => {
    const requests: Array<{ path: string; method: string; body?: string }> = [];
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      requests.push({
        path: url.pathname + url.search,
        method: init?.method ?? 'GET',
        ...(typeof init?.body === 'string' ? { body: init.body } : {})
      });
      if (url.pathname.endsWith('/form/frm_1')) {
        return json({
          data: {
            id: 'frm_1',
            sessionID: 'ses_1',
            title: 'Questions',
            fields: [
              { key: 'q0', type: 'string' },
              { key: 'enabled', type: 'boolean' },
              { key: 'q1', type: 'multiselect', options: [], custom: true }
            ]
          }
        });
      }
      return new Response(null, { status: 204 });
    });

    await call(fetchMock, '/permission/per_1/reply?sessionID=ses_1', {
      method: 'POST',
      body: JSON.stringify({ reply: 'once' })
    });
    await call(fetchMock, '/question/frm_1/reply?sessionID=ses_1', {
      method: 'POST',
      body: JSON.stringify({ answers: [['Yes'], ['A', 'B']] })
    });

    expect(requests).toEqual([
      {
        path: '/api/session/ses_1/permission/per_1/reply',
        method: 'POST',
        body: JSON.stringify({ decision: 'once' })
      },
      {
        path: '/api/session/ses_1/form/frm_1',
        method: 'GET'
      },
      {
        path: '/api/session/ses_1/form/frm_1/reply',
        method: 'POST',
        body: JSON.stringify({ answer: { q0: 'Yes', q1: ['A', 'B'] } })
      }
    ]);
  });

  it('finds question forms through their nested metadata', async () => {
    const fetchMock = vi.fn(async () =>
      json({
        data: [
          {
            id: 'frm_question',
            sessionID: 'ses_1',
            title: 'Questions',
            metadata: { kind: 'question' },
            fields: [
              {
                key: 'q0',
                type: 'string',
                title: 'Choose',
                description: 'Which option?',
                options: [{ value: 'one', label: 'One' }]
              }
            ]
          },
          {
            id: 'frm_other',
            sessionID: 'ses_1',
            title: 'Other',
            metadata: { kind: 'other' },
            fields: []
          }
        ]
      })
    );

    await expect(call(fetchMock, '/question')).resolves.toEqual([
      expect.objectContaining({
        id: 'frm_question',
        sessionID: 'ses_1',
        questions: [
          expect.objectContaining({
            header: 'Choose',
            question: 'Which option?'
          })
        ]
      })
    ]);
  });

  it('answers only active conditional form fields', async () => {
    const requests: Array<{ path: string; body?: string }> = [];
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const path = new URL(String(input)).pathname;
      requests.push({
        path,
        ...(typeof init?.body === 'string' ? { body: init.body } : {})
      });
      if (path.endsWith('/form/frm_conditional')) {
        return json({
          data: {
            id: 'frm_conditional',
            sessionID: 'ses_1',
            fields: [
              { key: 'mode', type: 'string' },
              {
                key: 'detail',
                type: 'string',
                when: [{ key: 'mode', op: 'eq', value: 'advanced' }]
              },
              {
                key: 'note',
                type: 'string',
                when: [{ key: 'mode', op: 'neq', value: 'advanced' }]
              }
            ]
          }
        });
      }
      return new Response(null, { status: 204 });
    });

    await call(fetchMock, '/question/frm_conditional/reply?sessionID=ses_1', {
      method: 'POST',
      body: JSON.stringify({ answers: [['simple'], ['lost detail'], ['visible note']] })
    });

    expect(JSON.parse(requests[1]!.body!)).toEqual({
      answer: {
        mode: 'simple',
        note: 'visible note'
      }
    });
  });

  it('maps V2 MCP controls and location reload to their native endpoints', async () => {
    const requests: Array<{ path: string; method: string }> = [];
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      requests.push({
        path: new URL(String(input)).pathname,
        method: init?.method ?? 'GET'
      });
      return new Response(null, { status: 204 });
    });

    await call(fetchMock, '/mcp/playwright/connect', { method: 'POST' });
    await call(fetchMock, '/mcp/playwright/disconnect', { method: 'POST' });
    await call(fetchMock, '/config/reload', { method: 'POST' });

    expect(requests).toEqual([
      {
        path: '/api/experimental/mcp/playwright/connect',
        method: 'POST'
      },
      {
        path: '/api/experimental/mcp/playwright/disconnect',
        method: 'POST'
      },
      {
        path: '/api/location/reload',
        method: 'POST'
      }
    ]);
  });

  it('normalizes provider models without forwarding provider secrets', async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const path = new URL(String(input)).pathname;
      if (path === '/api/provider') {
        return json({
          location: { directory: '/workspace' },
          data: [
            {
              id: 'openai',
              name: 'OpenAI',
              activation: 'enabled',
              package: '@opencode/ai/openai',
              settings: { apiKey: 'must-not-leak' }
            }
          ]
        });
      }
      if (path === '/api/model') {
        return json({
          location: { directory: '/workspace' },
          data: [
            {
              id: 'gpt-5',
              providerID: 'openai',
              name: 'GPT-5',
              capabilities: {
                tools: true,
                input: ['text', 'image'],
                output: ['text']
              },
              variants: [{ id: 'high', settings: { reasoningEffort: 'high' } }],
              time: { released: 1 },
              cost: [{ input: 1, output: 2, cache: { read: 0.1, write: 0.2 } }],
              status: 'active',
              limit: { context: 100_000, output: 10_000 }
            }
          ]
        });
      }
      if (path === '/api/integration') {
        return json({
          location: { directory: '/workspace' },
          data: [
            {
              id: 'openai',
              name: 'OpenAI',
              methods: [{ type: 'key' }],
              connections: [{ type: 'credential', method: 'key' }]
            }
          ]
        });
      }
      throw new Error(`Unexpected path ${path}`);
    });

    const result = await call(fetchMock, '/provider');
    const serialized = JSON.stringify(result);

    expect(serialized).not.toContain('must-not-leak');
    expect(result).toMatchObject({
      all: [
        {
          id: 'openai',
          name: 'OpenAI',
          models: {
            'gpt-5': expect.objectContaining({
              variants: [
                { id: 'high', settings: { reasoningEffort: 'high' } }
              ]
            })
          }
        }
      ]
    });
  });

  it('normalizes V2 agents and drops hidden agents', async () => {
    const fetchMock = vi.fn(async () =>
      json({
        data: [
          {
            id: 'build',
            name: 'Build',
            mode: 'primary',
            description: 'The default agent.'
          },
          {
            id: 'general',
            name: 'General',
            mode: 'subagent'
          },
          {
            id: 'hidden',
            name: 'Hidden',
            mode: 'primary',
            hidden: true
          },
          {
            id: 'omo-oracle',
            name: 'OMo Oracle',
            mode: 'primary',
            description: 'Preset agent installed by omo.'
          }
        ]
      })
    );

    await expect(call(fetchMock, '/agent')).resolves.toEqual([
      {
        id: 'build',
        name: 'build',
        displayName: 'Build',
        isPrimary: true,
        description: 'The default agent.'
      },
      {
        id: 'general',
        name: 'general',
        displayName: 'General',
        isPrimary: false,
        description: ''
      },
      {
        id: 'omo-oracle',
        name: 'omo-oracle',
        displayName: 'OMo Oracle',
        isPrimary: true,
        description: 'Preset agent installed by omo.'
      }
    ]);
  });

  it('distinguishes built-in and custom providers and scopes auth methods', async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const path = new URL(String(input)).pathname;
      if (path === '/api/provider') {
        return json({
          data: [
            {
              id: 'openai',
              name: 'OpenAI',
              activation: 'enabled',
              integrationID: 'openai',
              package: '@opencode/ai/providers/openai',
              settings: { baseURL: 'https://api.openai.com/v1' }
            },
            {
              id: 'my-custom',
              name: 'My Custom',
              activation: 'enabled',
              package: '@ai-sdk/openai-compatible',
              settings: { baseURL: 'https://custom.test/v1' }
            }
          ]
        });
      }
      if (path === '/api/model') return json({ data: [] });
      if (path === '/api/integration') {
        return json({
          data: [
            { id: 'openai', methods: [{ type: 'key' }], connections: [] },
            { id: 'my-custom', methods: [{ type: 'key' }], connections: [] }
          ]
        });
      }
      throw new Error(`Unexpected path ${path}`);
    });

    const providers = (await call(fetchMock, '/provider')) as {
      all: Array<Record<string, unknown>>;
    };
    expect(providers.all).toEqual([
      expect.objectContaining({
        id: 'openai',
        source: 'builtin',
        api: 'https://api.openai.com/v1'
      }),
      expect.objectContaining({
        id: 'my-custom',
        source: 'config',
        api: 'https://custom.test/v1'
      })
    ]);

    const auth = (await call(fetchMock, '/provider/auth')) as Record<
      string,
      unknown
    >;
    expect(Object.keys(auth)).toEqual(['openai']);
  });

  describe.each(['catalog-first', 'owner-first'])('精确 integration ownership（%s）', (order) => {
    it.each([
      { integrationID: 'acme', owner: 'acme' },
      { integrationID: 'acme-auth', owner: 'acme-auth' },
      { integrationID: undefined, owner: 'acme' }
    ])('所有状态与 key/OAuth 操作仅归属 $owner（integrationID=$integrationID）', async ({ integrationID, owner }) => {
      const integrations = ['openai', 'acme', 'acme-auth'].map((id) => ({
        id,
        methods: [{ type: 'key' }, { type: 'oauth', id: `${id}-oauth`, label: `${id} login` }],
        connections: [{ type: 'credential', id: `cred-${id}`, method: id === 'openai' ? 'oauth' : 'key' }]
      }));
      if (order === 'owner-first') integrations.reverse();
      const { fetchMock, requests } = nativeProviderFetcher({
        providers: [
          { id: 'openai', name: 'OpenAI', integrationID: 'openai' },
          { id: 'acme', name: 'Acme', canonical: 'openai', ...(integrationID ? { integrationID } : {}) }
        ],
        integrations
      });
      const state = createOpencodeV2AdapterState();
      const request = (path: string, method = 'GET', body?: unknown) => requestOpencodeV2Json(
        state, fetchMock as never, endpoint, path,
        { method, ...(body ? { body: JSON.stringify(body) } : {}), cwd: '/workspace' }, '/workspace'
      );

      await expect(request('/provider')).resolves.toMatchObject({ connected: ['openai', 'acme'] });
      await expect(request('/auth')).resolves.toEqual([
        { id: 'openai', label: 'OpenAI', type: 'oauth' },
        { id: 'acme', label: 'Acme', type: 'api' }
      ]);
      const auth = await request('/provider/auth') as Record<string, unknown>;
      if (integrationID) {
        expect(auth.acme).toEqual([
          expect.objectContaining({ type: 'api' }),
          expect.objectContaining({ type: 'oauth', label: `${owner} login` })
        ]);
      } else {
        expect(auth).not.toHaveProperty('acme');
      }
      await request('/auth/acme', 'PUT', { key: 'acme-key' });
      await request('/auth/acme', 'DELETE');
      await request('/provider/acme/oauth/authorize', 'POST', { method: 1 });
      await request('/provider/acme/oauth/callback', 'POST', { method: 1, attemptID: 'attempt-owned', code: 'code' });
      await request('/provider/acme/oauth/authorize', 'POST', { method: 1 });
      await request('/provider/acme/oauth/cancel', 'POST', { method: 1, attemptID: 'attempt-owned' });

      const writes = requests.filter((entry) => entry.method !== 'GET');
      expect(writes.map((entry) => [entry.method, entry.path])).toEqual([
        ['POST', `/api/integration/${owner}/connect/key`],
        ['DELETE', `/api/credential/cred-${owner}`],
        ['POST', `/api/integration/${owner}/connect/oauth`],
        ['POST', `/api/integration/${owner}/connect/oauth/attempt-owned/complete`],
        ['POST', `/api/integration/${owner}/connect/oauth`],
        ['DELETE', `/api/integration/${owner}/connect/oauth/attempt-owned`]
      ]);
      expect(writes[0]?.body).toEqual({ key: 'acme-key', label: 'API key' });
      expect(writes[2]?.body).toEqual({ methodID: `${owner}-oauth`, answer: {} });
    });

    it('不会以 canonical 连接冒充未连接的自定义 provider', async () => {
      const integrations = [
        { id: 'openai', methods: [{ type: 'key' }], connections: [{ type: 'credential', id: 'cred-openai', method: 'key' }] },
        { id: 'acme', methods: [{ type: 'key' }], connections: [] }
      ];
      if (order === 'owner-first') integrations.reverse();
      const { fetchMock } = nativeProviderFetcher({
        providers: [
          { id: 'openai', name: 'OpenAI', integrationID: 'openai' },
          { id: 'acme', name: 'Acme', canonical: 'openai' }
        ], integrations
      });
      await expect(call(fetchMock, '/provider')).resolves.toMatchObject({ connected: ['openai'] });
      await expect(call(fetchMock, '/auth')).resolves.toEqual([{ id: 'openai', label: 'OpenAI', type: 'api' }]);
    });
  });

  it.each(['missing', undefined])('缺少 integration 时不回退 canonical 或其他 provider（%s）', async (integrationID) => {
    const { fetchMock, requests } = nativeProviderFetcher({
      providers: [
        { id: 'openai', name: 'OpenAI', integrationID: 'openai' },
        { id: 'acme', name: 'Acme', canonical: 'openai', ...(integrationID ? { integrationID } : {}) }
      ],
      integrations: [
        { id: 'openai', methods: [{ type: 'key' }, { type: 'oauth', id: 'openai-oauth' }],
          connections: [{ type: 'credential', id: 'cred-openai', method: 'key' }] },
        ...(integrationID ? [{ id: 'acme', methods: [{ type: 'key' }], connections: [{ type: 'credential', id: 'cred-acme' }] }] : [])
      ],
      credentials: [{ integrationID: 'openai', active: true, value: { type: 'key', key: 'foreign-key' } }]
    });
    await expect(call(fetchMock, '/provider')).resolves.toMatchObject({ connected: ['openai'] });
    await expect(call(fetchMock, '/auth')).resolves.toEqual([{ id: 'openai', label: 'OpenAI', type: 'api' }]);
    expect(await call(fetchMock, '/provider/auth')).not.toHaveProperty('acme');
    await expect(call(fetchMock, '/auth/acme/key')).resolves.toEqual({});
    await expect(call(fetchMock, '/auth/acme', { method: 'PUT', body: JSON.stringify({ key: 'new-key' }) })).rejects.toThrow('was not found');
    await expect(call(fetchMock, '/auth/acme', { method: 'DELETE' })).resolves.toBeUndefined();
    await expect(call(fetchMock, '/provider/acme/oauth/authorize', { method: 'POST', body: JSON.stringify({ method: 1 }) })).rejects.toThrow('was not found');
    expect(requests.every((entry) => entry.method === 'GET')).toBe(true);
    expect(requests.some((entry) => entry.path === '/api/credential')).toBe(false);
  });

  it('保留完整 native 模型元数据、全部 cost tiers 和原生 variants，不改写输入', async () => {
    const model = {
      id: 'alias', modelID: 'upstream-model', providerID: 'acme', canonical: 'openai', name: 'Native alias',
      package: 'aisdk:@ai-sdk/openai-compatible', settings: { reasoningEffort: 'medium', custom: { nested: [1, 2] } },
      headers: { 'X-Model': 'native' }, body: { service_tier: 'priority', custom: { enabled: true } },
      capabilities: { tools: true, input: ['text', 'image'], output: ['text'], temperature: false,
        reasoning: { supported: true, effort: ['low', 'high'], budget: { min: 100 }, toggle: true }, unknown: { keep: true } },
      compatibility: { reasoningField: 'reasoning_content', maxTokensField: 'max_completion_tokens', custom: true },
      variants: [
        { id: 'high', settings: { reasoningEffort: 'high', unknown: 1 }, body: { service_tier: 'default' }, headers: { 'X-Variant': 'high' }, metadata: { keep: [3] } },
        { id: 'fast', settings: { temperature: 0 }, body: { speed: 'fast' } }
      ],
      cost: [
        { input: 1, output: 2, cache: { read: 0, write: 0.1 }, extra: 'base' },
        { tier: { type: 'context', size: 100_000 }, input: 3, output: 4, cache: { read: 1, write: 2 } },
        { tier: { type: 'context', size: 300_000 }, input: 5, output: 6, cache: { read: 3, write: 4 } }
      ],
      time: { released: 1, custom: 2 }, limit: { context: 400_000, input: 350_000, output: 50_000, extra: 1 },
      status: 'active', enabled: true, metadata: { keep: { all: true } }
    };
    const before = JSON.stringify(model);
    const { fetchMock } = nativeProviderFetcher({
      providers: [{ id: 'acme', package: 'native-provider', settings: { apiKey: 'provider-secret' }, metadata: { token: 'metadata-secret' } }],
      integrations: [], models: [model]
    });
    const payload = await call(fetchMock, '/provider') as { all: Array<{ models: Record<string, unknown> }> };
    expect(payload.all[0]?.models.alias).toEqual(model);
    expect(JSON.stringify(payload)).not.toContain('provider-secret');
    expect(JSON.stringify(payload)).not.toContain('metadata-secret');
    expect(JSON.stringify(model)).toBe(before);
  });

  it('模型列表尊重明确的 reasoning.supported 并保留旧版兼容推断', async () => {
    const { fetchMock } = nativeProviderFetcher({ providers: [], integrations: [], models: [
      { id: 'native', providerID: 'acme', capabilities: { reasoning: { supported: true } }, variants: [] },
      { id: 'disabled', providerID: 'acme', capabilities: { reasoning: { supported: false } }, variants: [{ id: 'fast' }], compatibility: { reasoningField: 'reasoning' } },
      { id: 'legacy', providerID: 'acme', variants: [{ id: 'high' }] }
    ] });
    await expect(call(fetchMock, '/model')).resolves.toEqual([
      expect.objectContaining({ name: 'acme/native', supportsThinking: true, variants: [] }),
      expect.objectContaining({ name: 'acme/disabled', supportsThinking: false, variants: ['fast'] }),
      expect.objectContaining({ name: 'acme/legacy', supportsThinking: true, variants: ['high'] })
    ]);
  });

  it('仅在内部 key route 读取精确 owner 的 active API-key，保留 Basic Auth 和工作区绑定且不缓存 key', async () => {
    const snapshot = {
      providers: [{ id: 'acme alias', canonical: 'openai', integrationID: 'acme-owned' }],
      integrations: [{ id: 'openai' }, { id: 'acme alias' }, { id: 'acme-owned' }],
      credentials: [
        { id: 'foreign', integrationID: 'openai', active: true, value: { type: 'key', key: 'foreign-secret' } },
        { id: 'same-id', integrationID: 'acme alias', active: true, value: { type: 'key', key: 'wrong-id-secret' } },
        { id: 'inactive', integrationID: 'acme-owned', active: false, value: { type: 'key', key: 'inactive-secret' } },
        { id: 'active', integrationID: 'acme-owned', active: true, value: { type: 'key', key: 'owned-secret' } }
      ]
    };
    const { fetchMock, requests } = nativeProviderFetcher(snapshot);
    const state = createOpencodeV2AdapterState();
    const requestKey = () => requestOpencodeV2Json(state, fetchMock as never, endpoint, '/auth/acme%20alias/key',
      { includeCwd: false, cwd: '/workspace/中文' }, '/default-workspace');
    await expect(requestKey()).resolves.toEqual({ key: 'owned-secret' });
    snapshot.credentials[3]!.value.key = 'rotated-secret';
    await expect(requestKey()).resolves.toEqual({ key: 'rotated-secret' });
    expect(requests.filter((entry) => entry.path === '/api/credential')).toHaveLength(2);
    expect(JSON.stringify([...state.providerCache.values()])).not.toContain('-secret');
    for (const entry of requests) {
      expect(entry.headers).toMatchObject({
        authorization: `Basic ${Buffer.from('opencode:secret').toString('base64')}`,
        'x-opencode-directory': encodeURIComponent('/workspace/中文')
      });
    }
    const cached = [...state.providerCache.values()];
    for (const entry of cached) expect(JSON.stringify(await entry.promise)).not.toContain('-secret');
  });

  it.each([
    { title: 'OAuth', active: [{ value: { type: 'oauth', access: 'private-access', refresh: 'private-refresh', key: 'fake-key' } }] },
    { title: 'external', active: [{ value: { type: 'external', metadata: { key: 'external-secret' } } }] },
    { title: 'no active', active: [{ active: false, value: { type: 'key', key: 'inactive-secret' } }] },
    { title: 'missing active', active: [{ active: undefined, value: { type: 'key', key: 'unselected-secret' } }] },
    { title: 'key conflict', active: [{ value: { type: 'key', key: 'one' } }, { value: { type: 'key', key: 'two' } }] },
    { title: 'mixed conflict', active: [{ value: { type: 'key', key: 'one' } }, { value: { type: 'oauth', access: 'private-access' } }] },
    { title: 'empty key', active: [{ value: { type: 'key', key: '' } }] },
    { title: 'missing key', active: [{ value: { type: 'key' } }] }
  ])('内部 key route 不泄露 $title 凭据或其他 provider 的 key', async ({ active }) => {
    const { fetchMock } = nativeProviderFetcher({
      providers: [{ id: 'acme', canonical: 'openai' }], integrations: [{ id: 'openai' }, { id: 'acme' }],
      credentials: [
        { integrationID: 'openai', active: true, value: { type: 'key', key: 'foreign-secret' } },
        ...active.map((entry) => ({ integrationID: 'acme', active: true, ...entry }))
      ]
    });
    await expect(call(fetchMock, '/auth/acme/key')).resolves.toEqual({});
  });

  it('内部 key route 在省略 options 时使用默认目录', async () => {
    const { fetchMock, requests } = nativeProviderFetcher({ providers: [{ id: 'acme' }], integrations: [{ id: 'acme' }] });
    await expect(requestOpencodeV2Json(createOpencodeV2AdapterState(), fetchMock as never, endpoint,
      '/auth/acme/key', undefined, '/default-workspace')).resolves.toEqual({});
    for (const entry of requests) expect(entry.headers?.['x-opencode-directory']).toBe(encodeURIComponent('/default-workspace'));
  });

  it('keeps the provider location when includeCwd is false', async () => {
    const requests: Array<{
      path: string;
      headers?: Record<string, string>;
    }> = [];
    const fetchMock = vi.fn(
      async (input: string | URL | Request, init?: RequestInit) => {
        const path = new URL(String(input)).pathname;
        requests.push({
          path,
          headers: init?.headers as Record<string, string> | undefined
        });
        if (path === '/api/provider') {
          return json({ data: [{ id: 'my-custom', name: 'My Custom' }] });
        }
        if (path === '/api/model') return json({ data: [] });
        if (path === '/api/integration') return json({ data: [] });
        throw new Error(`Unexpected path ${path}`);
      }
    );

    await call(fetchMock, '/provider/auth', { includeCwd: false });

    expect(requests).toHaveLength(3);
    for (const request of requests) {
      expect(request.headers?.['x-opencode-directory']).toBe(
        encodeURIComponent('/workspace')
      );
    }
  });

  it('does not treat time.streamed as a completion time', async () => {
    const fetchMock = vi.fn(async () =>
      json({
        data: [
          {
            id: 'msg_assistant',
            type: 'assistant',
            content: [{ type: 'text', text: 'Hello' }],
            time: { created: 2, streamed: 3 }
          },
          {
            id: 'msg_user',
            type: 'user',
            text: 'Hi',
            time: { created: 1 }
          }
        ],
        cursor: {}
      })
    );

    const result = (await call(
      fetchMock,
      '/session/ses_1/message'
    )) as Array<{ info: { time: Record<string, unknown> } }>;
    expect(result[1]?.info.time.completed).toBeUndefined();
    expect(result[1]?.info.time.streamed).toBe(3);
  });

  it('keeps hidden fields in the native form and defaults declared options to closed', async () => {
    const fetchMock = vi.fn(async () =>
      json({
        data: [
          {
            id: 'frm_question',
            sessionID: 'ses_1',
            metadata: { kind: 'question' },
            fields: [
              {
                key: 'q0',
                type: 'string',
                title: 'Choose',
                description: 'Which option?',
                options: [{ value: 'one', label: 'One' }]
              },
              {
                key: 'hidden',
                type: 'string',
                title: 'Hidden',
                description: 'Internal',
                hidden: true
              },
              {
                key: 'q1',
                type: 'multiselect',
                title: 'Multi',
                description: 'Pick several',
                options: [],
                custom: false
              }
            ]
          }
        ]
      })
    );

    const result = (await call(fetchMock, '/question')) as Array<{
      questions: unknown[];
    }>;
    expect(result[0]?.questions).toEqual([
      {
        header: 'Choose',
        question: 'Which option?',
        options: [{ label: 'One', description: 'One' }],
        multiple: false,
        custom: false
      },
      {
        header: 'Multi',
        question: 'Pick several',
        options: [],
        multiple: true,
        custom: false
      }
    ]);
  });

  it('polls auto OAuth until the attempt completes', async () => {
    vi.useFakeTimers();
    try {
      const state = createOpencodeV2AdapterState();
      let statusCalls = 0;
      const fetchMock = vi.fn(async (input: string | URL | Request) => {
        const path = new URL(String(input)).pathname;
        if (path === '/api/provider') {
          return json({
            data: [
              {
                id: 'openai',
                integrationID: 'openai',
                activation: 'auto',
                package: '@opencode/ai/providers/openai'
              }
            ]
          });
        }
        if (path === '/api/model') return json({ data: [] });
        if (path === '/api/integration') {
          return json({
            data: [
              {
                id: 'openai',
                methods: [{ type: 'oauth', id: 'm1', label: 'Sign in' }],
                connections: []
              }
            ]
          });
        }
        if (path === '/api/integration/openai/connect/oauth') {
          return json({
            data: { attemptID: 'con_1', url: 'https://auth.test', mode: 'auto',
              instructions: '', time: { created: Date.now(), expires: Date.now() + 60_000 } }
          });
        }
        if (path === '/api/integration/openai/connect/oauth/con_1') {
          statusCalls += 1;
          return json({
            data: { status: statusCalls < 3 ? 'pending' : 'complete',
              time: { created: Date.now(), expires: Date.now() + 60_000 } }
          });
        }
        throw new Error(`Unexpected path ${path}`);
      });
      const options = {
        method: 'POST',
        body: JSON.stringify({ method: 0 }),
        includeCwd: true,
        cwd: '/workspace'
      };

      await expect(
        requestOpencodeV2Json(
          state,
          fetchMock as never,
          endpoint,
          '/provider/openai/oauth/authorize',
          options,
          '/workspace'
        )
      ).resolves.toMatchObject({
        url: 'https://auth.test',
        method: 'auto'
      });

      const callback = requestOpencodeV2Json(
        state,
        fetchMock as never,
        endpoint,
        '/provider/openai/oauth/callback',
        options,
        '/workspace'
      );
      await vi.advanceTimersByTimeAsync(2_000);
      await expect(callback).resolves.toBe(true);
      expect(statusCalls).toBe(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('honors forceRefresh for provider snapshots', async () => {
    const state = createOpencodeV2AdapterState();
    let providerCalls = 0;
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const path = new URL(String(input)).pathname;
      if (path === '/api/provider') {
        providerCalls += 1;
        return json({ data: [{ id: 'openai', name: 'OpenAI' }] });
      }
      if (path === '/api/model') return json({ data: [] });
      if (path === '/api/integration') return json({ data: [] });
      throw new Error(`Unexpected path ${path}`);
    });
    const callProvider = (forceRefresh: boolean) =>
      requestOpencodeV2Json(
        state,
        fetchMock as never,
        endpoint,
        '/provider',
        { method: 'GET', includeCwd: true, cwd: '/workspace', forceRefresh },
        '/workspace'
      );

    await callProvider(false);
    await callProvider(false);
    expect(providerCalls).toBe(1);
    await callProvider(true);
    expect(providerCalls).toBe(2);
  });

  it('retries a provider list that is still settling', async () => {
    vi.useFakeTimers();
    try {
      const state = createOpencodeV2AdapterState();
      let providerCalls = 0;
      const fetchMock = vi.fn(async (input: string | URL | Request) => {
        const path = new URL(String(input)).pathname;
        if (path === '/api/provider') {
          providerCalls += 1;
          return json({
            data: providerCalls >= 2 ? [{ id: 'openai', name: 'OpenAI' }] : []
          });
        }
        if (path === '/api/model') return json({ data: [] });
        if (path === '/api/integration') return json({ data: [] });
        throw new Error(`Unexpected path ${path}`);
      });

      const promise = requestOpencodeV2Json(
        state,
        fetchMock as never,
        endpoint,
        '/provider',
        { method: 'GET', includeCwd: true, cwd: '/workspace' },
        '/workspace'
      );
      await vi.advanceTimersByTimeAsync(1_000);
      const result = (await promise) as { all: unknown[] };
      expect(result.all).toHaveLength(1);
      expect(providerCalls).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('surfaces native external forms without implicitly acknowledging or cancelling them', async () => {
    const requested: Array<{ path: string; method: string; search: string }> = [];
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      requested.push({
        path: url.pathname,
        method: init?.method ?? 'GET',
        search: url.search
      });
      if (url.pathname === '/api/form') {
        return json({
          data: [
            {
              id: 'frm_websearch',
              sessionID: 'ses_1',
              title: 'Web Search',
              metadata: { kind: 'websearch.provider' },
              fields: [
                {
                  key: 'choice',
                  type: 'string',
                  description: 'Allow OpenCode to search the web?',
                  required: true,
                  custom: false,
                  options: [
                    { value: 'allow', label: 'Allow search' },
                    { value: 'disable', label: 'Disable web search' }
                  ]
                }
              ]
            },
            {
              id: 'frm_external',
              sessionID: 'ses_1',
              title: 'Authorize',
              metadata: { kind: 'mcp-elicitation' },
              fields: [{ key: 'url', type: 'external', url: 'https://example.com' }]
            }
          ]
        });
      }
      return new Response(null, { status: 204 });
    });

    const result = (await call(fetchMock, '/question')) as Array<{
      id: string;
      metadata: { kind: string };
      questions: Array<{ header: string; options: Array<{ label: string }> }>;
    }>;

    expect(result).toEqual([
      expect.objectContaining({
        id: 'frm_websearch',
        metadata: expect.objectContaining({ kind: 'websearch.provider' }),
        questions: [
          expect.objectContaining({
            header: 'choice',
            options: [
              { label: 'Allow search', description: 'Allow search' },
              { label: 'Disable web search', description: 'Disable web search' }
            ]
          })
        ]
      }),
      expect.objectContaining({
        id: 'frm_external', questions: [],
        form: expect.objectContaining({
          fields: [{ key: 'url', type: 'external', url: 'https://example.com' }]
        })
      })
    ]);
    expect(requested.every((request) => request.method === 'GET')).toBe(true);
  });

  it('submits option values instead of their rendered labels', async () => {
    const bodies: string[] = [];
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const path = new URL(String(input)).pathname;
      if (path === '/api/session/ses_1/form/frm_web') {
        return json({
          data: {
            id: 'frm_web',
            sessionID: 'ses_1',
            fields: [
              {
                key: 'choice',
                type: 'string',
                options: [
                  { value: 'allow', label: 'Allow search' },
                  { value: 'disable', label: 'Disable web search' }
                ]
              }
            ]
          }
        });
      }
      if (typeof init?.body === 'string') {
        bodies.push(init.body);
      }
      return new Response(null, { status: 204 });
    });

    await call(fetchMock, '/question/frm_web/reply?sessionID=ses_1', {
      method: 'POST',
      body: JSON.stringify({ answers: [['Disable web search']] })
    });

    expect(JSON.parse(bodies[0]!)).toEqual({ answer: { choice: 'disable' } });
  });

  it('turns V2 JSON error bodies into readable messages', () => {
    expect(
      formatServeErrorBody(
        JSON.stringify({ _tag: 'UnauthorizedError', message: 'Authentication required' }),
        401
      )
    ).toBe('Authentication required');
    expect(
      formatServeErrorBody(
        JSON.stringify({ _tag: 'InvalidRequestError', message: 'Invalid location', field: 'location' }),
        400
      )
    ).toBe('Invalid location（location）');
    expect(formatServeErrorBody('plain failure', 500)).toBe('plain failure');
    expect(formatServeErrorBody('   ', 502)).toBe('OpenCode serve 请求失败（502）。');
  });
});
