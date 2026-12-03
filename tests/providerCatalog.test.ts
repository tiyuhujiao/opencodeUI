import { describe, expect, it } from 'vitest'
import { modelConfigToDraft } from '../src/providerSettings'
import {
  mergeConfiguredCatalogEntries,
  normalizeProviderCatalog,
  resolveStoredCredentialProviderIds,
  resolveStoredCredentialTypes
} from '../src/providerCatalog'

describe('provider settings catalog', () => {
  it('normalizes provider/auth payloads and keeps full model metadata for lazy loading', () => {
    const catalog = normalizeProviderCatalog(
      {
        connected: ['openai'],
        all: [
          {
            id: 'openai',
            name: 'OpenAI',
            source: 'custom',
            api: 'https://api.openai.com/v1',
            npm: '@ai-sdk/openai',
            env: ['OPENAI_API_KEY'],
            models: {
              'gpt-test': {
                id: 'gpt-test',
                providerID: 'openai',
                api: {
                  id: 'gpt-test-2026-08-01',
                  url: 'https://api.openai.com/v1',
                  npm: '@ai-sdk/openai'
                },
                name: 'GPT Test',
                description: 'Catalog description',
                capabilities: {
                  reasoning: true,
                  attachment: true,
                  temperature: false,
                  toolcall: true,
                  input: { text: true, image: true, audio: false },
                  output: { text: true, image: false }
                },
                cost: {
                  input: 1.25,
                  output: 10,
                  cache: { read: 0.125, write: 1.5 },
                  experimentalOver200K: {
                    input: 2.5,
                    output: 15,
                    cache: { read: 0.25, write: 2 }
                  }
                },
                limit: { context: 128000, output: 16000 },
                variants: { high: { reasoningEffort: 'high' } }
              }
            }
          }
        ]
      },
      {
        openai: [
          { type: 'api', label: 'API key' },
          {
            type: 'oauth',
            label: 'Sign in',
            prompts: [{
              type: 'select',
              key: 'deployment',
              message: 'Deployment',
              options: [{ label: 'Public', value: 'public', hint: 'Recommended' }]
            }]
          }
        ]
      }
    )

    expect(catalog.entries).toEqual([
      expect.objectContaining({
        id: 'openai',
        label: 'OpenAI',
        builtIn: true,
        connected: true,
        credentialStored: false,
        credentialType: null,
        api: 'https://api.openai.com/v1',
        npm: '@ai-sdk/openai',
        modelCount: 1,
        authMethods: [
          { type: 'api', label: 'API key', prompts: [] },
          {
            type: 'oauth',
            label: 'Sign in',
            prompts: [{
              type: 'select',
              key: 'deployment',
              message: 'Deployment',
              options: [{ label: 'Public', value: 'public', hint: 'Recommended' }]
            }]
          }
        ]
      })
    ])
    expect(catalog.modelsByProvider.get('openai')).toEqual([
      expect.objectContaining({
        id: 'gpt-test',
        apiModelId: 'gpt-test-2026-08-01',
        name: 'GPT Test',
        description: 'Catalog description',
        reasoning: true,
        attachment: true,
        temperature: false,
        toolCall: true,
        limit: { context: 128000, input: null, output: 16000 },
        cost: {
          input: 1.25,
          output: 10,
          cacheRead: 0.125,
          cacheWrite: 1.5,
          contextOver200k: {
            input: 2.5,
            output: 15,
            cacheRead: 0.25,
            cacheWrite: 2
          }
        },
        modalities: { input: ['text', 'image'], output: ['text'] },
        extrasJson: '{}'
      })
    ])
    expect(catalog.modelsByProvider.get('openai')?.[0].variantsJson).toContain('reasoningEffort')
  })

  it('原生目录保留 modelID/package、全部成本层级、原生 overlays/variants 与未知元数据', () => {
    const model = {
      id: 'local-alias', modelID: 'upstream-model', providerID: 'acme', name: 'Native model',
      package: 'aisdk:@ai-sdk/openai-compatible', canonical: 'openai', description: 'Native description',
      settings: { temperature: 0.2, nested: { values: [1, 2] } },
      body: { service_tier: 'priority', nested: { keep: true } }, headers: { 'X-Model': 'native' },
      compatibility: { reasoningField: 'reasoning_content', maxTokensField: 'max_completion_tokens', unknown: 'keep' },
      capabilities: { tools: true, input: ['text', 'image'], output: ['text'], temperature: false,
        reasoning: { supported: true, effort: ['low', 'high'], budget: { min: 100, max: 1000 }, toggle: true }, unknown: { keep: true } },
      variants: [
        { id: 'high', settings: { reasoningEffort: 'high', nested: { keep: [1] } }, body: { service_tier: 'default' }, headers: { 'X-Variant': 'high' }, extra: { keep: true } },
        { id: 'fast', body: { speed: 'fast' } }
      ],
      cost: [
        { tier: { type: 'context', size: 100_000 }, input: 2, output: 4, cache: { read: 0.2, write: 0.4 }, extra: { keep: true } },
        { input: 1, output: 2, cache: { read: 0.1, write: 0.2 } },
        { tier: { type: 'context', size: 300_000 }, input: 3, output: 6, cache: { read: 0.3, write: 0.6 } }
      ],
      time: { released: 1 }, limit: { context: 400_000, input: 350_000, output: 50_000 },
      status: 'active', metadata: { custom: [1, { keep: true }] }
    }
    const before = JSON.stringify(model)
    const catalog = normalizeProviderCatalog({ all: [{ id: 'acme', source: 'config', models: { 'local-alias': model } }] }, {})
    const draft = catalog.modelsByProvider.get('acme')?.[0]
    expect(draft).toEqual(modelConfigToDraft('local-alias', { ...model, releaseDate: new Date(1).toISOString() }))
    expect(draft).toMatchObject({
      id: 'local-alias', apiModelId: 'upstream-model', npm: '@ai-sdk/openai-compatible',
      reasoning: true, toolCall: true, attachment: true, temperature: false,
      releaseDate: new Date(1).toISOString(),
      limit: { context: 400_000, input: 350_000, output: 50_000 }
    })
    expect(JSON.parse(draft!.optionsJson)).toEqual(model.settings)
    const variants = JSON.parse(draft!.variantsJson)
    expect(Object.keys(variants)).toEqual(['high', 'fast'])
    expect(variants.high).toMatchObject({
      settings: model.variants[0]!.settings, body: model.variants[0]!.body,
      headers: model.variants[0]!.headers, extra: model.variants[0]!.extra
    })
    expect(variants.fast).toMatchObject({ body: model.variants[1]!.body })
    expect(variants.high).not.toHaveProperty('options')
    expect(JSON.parse(draft!.cost.tiersJson!)).toEqual(model.cost.filter((cost) => 'tier' in cost))
    const native = JSON.parse(draft!.nativeJson!)
    expect(native).toMatchObject({ body: model.body, compatibility: model.compatibility, capabilities: model.capabilities, metadata: model.metadata })
    expect(JSON.stringify(model)).toBe(before)
  })

  it.each([
    { modelID: 'native-id', settings: { custom: true } },
    { capabilities: { reasoning: { supported: true, toggle: true } } },
    { body: { custom: true }, metadata: { custom: [1] } },
    { variants: [{ id: 'high', settings: { effort: 'high' }, body: { custom: true } }] },
    { cost: [{ input: 1, output: 2, cache: { read: 0, write: 0 } }] }
  ])('识别稀疏 native 形状并交由 modelConfigToDraft 保留完整数据 %#', (model) => {
    const catalog = normalizeProviderCatalog({ all: [{ id: 'native', models: [{ id: 'm', name: 'Native', ...model }] }] }, {})
    expect(catalog.modelsByProvider.get('native')).toEqual([modelConfigToDraft('m', { id: 'm', name: 'Native', ...model })])
  })

  it('V1 数组式能力目录仍转换 api.id、旧版 capabilities 与 object variants', () => {
    const catalog = normalizeProviderCatalog({ all: [{ id: 'v1', models: {
      alias: {
        id: 'alias', api: { id: 'old-upstream-id' }, name: 'V1 Model',
        capabilities: { reasoning: true, attachment: true, toolcall: true, input: ['text', 'image'], output: ['text'] },
        options: { temperature: 0.5 }, variants: { high: { reasoningEffort: 'high' } }
      }
    } }] }, {})
    const draft = catalog.modelsByProvider.get('v1')?.[0]
    expect(draft).toMatchObject({ id: 'alias', apiModelId: 'old-upstream-id', reasoning: true, attachment: true, toolCall: true,
      modalities: { input: ['text', 'image'], output: ['text'] } })
    expect(JSON.parse(draft!.variantsJson)).toEqual({ high: { reasoningEffort: 'high' } })
    expect(JSON.parse(draft!.optionsJson)).toEqual({ temperature: 0.5 })
  })

  it('provider 元数据/未知字段不裸传 secret，native 模型递归脱敏且不修改原始目录', () => {
    const model = {
      id: 'm', modelID: 'upstream', name: 'Native',
      settings: { apiKey: 'secret-settings', safe: { accessToken: 'secret-nested', keep: 1 } },
      body: { Authorization: 'secret-body', safe: { password: 'secret-body-nested', keep: true } },
      headers: { Authorization: 'secret-header', 'X-Visible': 'keep' },
      compatibility: { custom: { token: 'secret-compatibility', keep: true } },
      capabilities: { tools: true, input: ['text'], output: ['text'], metadata: { secret: 'secret-capability', keep: true } },
      variants: [{ id: 'high', settings: { apiKey: 'secret-variant', nested: { password: 'secret-variant-nested', keep: true } }, headers: { authorization: 'secret-variant-header' }, body: { accessToken: 'secret-variant-body', keep: true } }],
      metadata: { token: 'secret-metadata', safe: [{ api_key: 'secret-array', keep: true }] }
    }
    const payload = { all: [{
      id: 'native', source: 'config', name: 'Native', api: 'https://native.test/v1', npm: 'native-package',
      settings: { apiKey: 'secret-provider' }, headers: { authorization: 'secret-provider-header' },
      body: { token: 'secret-provider-body' }, metadata: { accessToken: 'secret-provider-metadata' }, models: { m: model }
    }] }
    const before = JSON.stringify(payload)
    const catalog = normalizeProviderCatalog(payload, {})
    const serialized = JSON.stringify({ entries: catalog.entries, models: [...catalog.modelsByProvider] })
    expect(serialized).not.toContain('secret-')
    expect(serialized).toContain('keep')
    expect(JSON.stringify(payload)).toBe(before)
  })

  it('保留已有 releaseDate 且忽略超出 Date 范围的原生释放时间', () => {
    const catalog = normalizeProviderCatalog({ all: [{ id: 'native', models: {
      valid: { modelID: 'valid', releaseDate: '2026-01-01', time: { released: 1 } },
      invalid: { modelID: 'invalid', time: { released: 1e30 } }
    } }] }, {})
    expect(catalog.modelsByProvider.get('native')?.find((model) => model.id === 'valid')?.releaseDate).toBe('2026-01-01')
    expect(catalog.modelsByProvider.get('native')?.find((model) => model.id === 'invalid')?.releaseDate).toBe('')
  })

  it('adds configured custom providers that are absent from the upstream catalog', () => {
    const merged = mergeConfiguredCatalogEntries([], [
      {
        id: 'custom',
        name: 'Custom gateway',
        npm: '@ai-sdk/openai-compatible',
        api: '',
        env: ['CUSTOM_API_KEY'],
        credential: { connected: false, hasStoreValue: true }
      }
    ])
    expect(merged).toEqual([
      expect.objectContaining({
        id: 'custom',
        label: 'Custom gateway',
        source: 'config',
        builtIn: false,
        credentialStored: true,
        credentialType: 'api',
        configuredInScope: true
      })
    ])
  })

  it('reconciles auth-list display labels with case-sensitive provider IDs and ignores OAuth', () => {
    const result = resolveStoredCredentialProviderIds(
      [
        { id: 'cpa8317', label: 'CPA8317', type: 'api' },
        { id: 'openai', label: 'OpenAI', type: 'oauth' },
        { id: 'my-gateway', label: 'My Gateway', type: 'api' }
      ],
      [
        { id: 'CPA8317', label: 'CPA8317' },
        { id: 'openai', label: 'OpenAI' },
        { id: 'custom-id', label: 'My Gateway' }
      ]
    )

    expect([...result]).toEqual(['CPA8317', 'custom-id'])

    expect([...resolveStoredCredentialTypes(
      [
        { id: 'cpa8317', label: 'CPA8317', type: 'api' },
        { id: 'openai', label: 'OpenAI', type: 'oauth' }
      ],
      [
        { id: 'CPA8317', label: 'CPA8317' },
        { id: 'openai', label: 'OpenAI' }
      ]
    )]).toEqual([['CPA8317', 'api'], ['openai', 'oauth']])
  })
})
