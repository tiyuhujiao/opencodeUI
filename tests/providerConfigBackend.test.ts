import * as fs from 'node:fs/promises'
import { tmpdir } from 'node:os'
import * as path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  createEmptyProviderModelDraft, deleteProviderConfigDraft, modelConfigToDraft,
  providerConfigToDrafts, providerDraftToConfig, readProviderConfigDocument,
  resolveProviderConfigTarget, saveProviderConfigDraft, validateProviderDraft
} from '../src/providerSettings'
import { isEnvironmentReference, redactProviderConfigSecrets, restoreProviderConfigSecrets } from '../src/shared/providerConfigSecrets'
import { isProviderSettingsCostTiersJson, isWebviewRequestMessage } from '../src/shared/protocol'

const directories: string[] = []
afterEach(async () => { await Promise.all(directories.splice(0).map((directory) => fs.rm(directory, { recursive: true, force: true }))) })
async function temp() {
  const root = await fs.mkdtemp(path.join(tmpdir(), 'opencode-ui-provider-config-'))
  directories.push(root)
  return root
}
async function config(file: string, value: unknown) {
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, JSON.stringify(value), 'utf8')
}
function nativeProvider(model: Record<string, unknown>) {
  return { package: '@opencode/ai/providers/openai-compatible', models: { m: model } }
}
function draftFor(model: Record<string, unknown>) {
  const provider = nativeProvider(model)
  return { provider, draft: providerConfigToDrafts({ providers: { demo: provider } })[0] }
}
function modelWritten(provider: Record<string, unknown>, id = 'm') {
  return (provider.models as Record<string, Record<string, unknown>>)[id]
}

describe('provider config sources', () => {
  it('retains real ancestor/direct/.opencode sources in native precedence and only edits the selected source', async () => {
    const root = await temp()
    const workspace = path.join(root, 'project', 'child')
    await fs.mkdir(workspace, { recursive: true })
    const files = [path.join(root, 'opencode.json'), path.join(root, 'opencode.jsonc'),
      path.join(workspace, 'opencode.json'), path.join(root, '.opencode', 'opencode.json'),
      path.join(workspace, '.opencode', 'opencode.json'), path.join(workspace, '.opencode', 'opencode.jsonc')]
    for (const [index, file] of files.entries()) await config(file, { providers: { [`p${index}`]: { name: 'Before' } } })
    const options = { workspaceFolder: workspace, homeDir: path.join(root, 'home'), env: {}, configVersion: 'v2' as const }
    const document = await readProviderConfigDocument('workspace', options)
    expect(document.path).toBe(files[5])
    expect(document.sources.map((source) => source.path)).toEqual(files)
    expect(document.sources.map((source) => source.providerIds)).toEqual(files.map((_, index) => [`p${index}`]))
    expect(Object.keys(document.config.providers as object)).toEqual(['p5'])
    const selectedOptions = { ...options, sourcePath: files[0] }
    const selected = await readProviderConfigDocument('workspace', selectedOptions)
    const [draft] = providerConfigToDrafts(selected.config)
    draft.name = 'After'
    const saved = await saveProviderConfigDraft('workspace', selected.revision, draft, selectedOptions)
    expect(saved.path).toBe(files[0])
    expect(saved.raw).toContain('After')
    expect(await fs.readFile(files[5], 'utf8')).toContain('Before')
    await deleteProviderConfigDraft('workspace', saved.revision, draft.id, selectedOptions)
    expect(await fs.readFile(files[0], 'utf8')).not.toContain('p0')
    expect(await fs.readFile(files[5], 'utf8')).toContain('p5')
  })

  it('uses OPENCODE_CONFIG_DIR as the V2 global root, retains explicit files, and excludes global files from workspace discovery', async () => {
    const root = await temp()
    const globalRoot = path.join(root, 'global')
    const explicit = path.join(root, 'custom.jsonc')
    const workspace = path.join(globalRoot, 'child')
    await fs.mkdir(workspace, { recursive: true })
    const json = path.join(globalRoot, 'opencode.json')
    const jsonc = path.join(globalRoot, 'opencode.jsonc')
    await config(json, { providers: { low: {} } })
    await config(jsonc, { providers: { high: {} } })
    await config(explicit, { providers: { explicit: {} } })
    const options = { workspaceFolder: workspace, homeDir: root, configVersion: 'v2' as const,
      env: { OPENCODE_CONFIG_DIR: globalRoot, OPENCODE_CONFIG: explicit } }
    expect((await readProviderConfigDocument('global', options)).sources.map((source) => source.path)).toEqual([json, jsonc, explicit])
    expect(resolveProviderConfigTarget('global', options).path).toBe(explicit)
    expect(resolveProviderConfigTarget('workspace', options).path).toBe(path.join(workspace, 'opencode.json'))
    expect(() => resolveProviderConfigTarget('workspace', { ...options, sourcePath: jsonc })).toThrow('作用域')
    await fs.rm(explicit)
    expect(resolveProviderConfigTarget('global', options).path).toBe(jsonc)
    expect(() => resolveProviderConfigTarget('global', { ...options, sourcePath: explicit })).toThrow('来源')
  })

  it('exposes only a workspace/global-root JSON fallback when no files exist and rejects arbitrary selections', async () => {
    const root = await temp()
    const workspace = path.join(root, 'workspace')
    const globalRoot = path.join(root, 'global')
    const options = { workspaceFolder: workspace, homeDir: root, configVersion: 'v2' as const,
      env: { OPENCODE_CONFIG_DIR: globalRoot, OPENCODE_CONFIG: path.join(root, 'absent.jsonc') } }
    for (const scope of ['workspace', 'global'] as const) {
      const document = await readProviderConfigDocument(scope, options)
      expect(document.exists).toBe(false)
      expect(document.path).toBe(path.join(scope === 'workspace' ? workspace : globalRoot, 'opencode.json'))
      expect(document.sources).toEqual([{ path: document.path, revision: 'missing', providerIds: [] }])
      expect(() => resolveProviderConfigTarget(scope, { ...options, sourcePath: path.join(root, 'not-authorized.json') })).toThrow('来源')
    }
    expect((await readProviderConfigDocument('workspace', { env: {} })).sources).toEqual([])
  })

  it('rescans scope on every selected-source save and rejects deleted/moved sources', async () => {
    const root = await temp()
    const selected = path.join(root, 'opencode.jsonc')
    const other = path.join(root, 'opencode.json')
    await config(selected, { providers: { demo: {} } })
    await config(other, { providers: { keep: {} } })
    const options = { workspaceFolder: root, homeDir: root, env: {}, sourcePath: selected }
    const document = await readProviderConfigDocument('workspace', options)
    const [draft] = providerConfigToDrafts(document.config)
    await fs.rm(selected)
    await expect(saveProviderConfigDraft('workspace', document.revision, draft, options)).rejects.toThrow('来源')
    await expect(readProviderConfigDocument('workspace', { ...options, workspaceFolder: path.join(root, '..', 'elsewhere') })).rejects.toThrow('来源')
    expect(await fs.readFile(other, 'utf8')).toContain('keep')
  })

  it('refuses more than 128 sources instead of silently truncating authority', async () => {
    const root = await temp()
    let workspace = root
    for (let index = 0; index < 33; index++) {
      workspace = path.join(workspace, 'd')
      for (const subdir of ['', '.opencode']) for (const name of ['opencode.json', 'opencode.jsonc']) {
        await config(path.join(workspace, subdir, name), {})
      }
    }
    expect(() => resolveProviderConfigTarget('workspace', { workspaceFolder: workspace, homeDir: root, env: {} })).toThrow('128')
  })
})

describe('provider native round trips and secret isolation', () => {
  const model = {
    modelID: 'upstream', settings: { apiKey: 'secret-settings', nested: { refreshToken: 'secret-nested', keep: true } },
    headers: { Authorization: 'secret-model-header', 'X-Visible': 'keep' },
    body: { accessToken: 'secret-body', service_tier: 'priority' },
    compatibility: { maxTokensField: 'max_tokens', auth: { password: 'secret-compat' }, reasoningField: 'reasoning_content' },
    capabilities: { tools: true, input: ['text', 'image'], output: ['text'], reasoning: { supported: true, effort: ['low', 'high'] }, metadata: { secret: 'secret-cap' } },
    variants: [{ id: 'high', settings: { token: 'secret-high' }, headers: { Authorization: 'secret-high-header' }, body: { clientSecret: 'secret-high-body' }, unknown: { keep: true } },
      { id: 'low', settings: { token: 'secret-low' }, unknownOnly: true }],
    metadata: { credential: { nested: ['secret-extra'] }, keep: true }
  }

  it('redacts every JSON channel, preserves ordinary token-field names/env references, and restores only the same model', () => {
    const provider = { ...nativeProvider(model), settings: { apiKey: 'secret-provider-key', nested: { accessToken: 'secret-provider-option', max_tokens: 'literal' } },
      headers: { Authorization: 'secret-provider-header' }, body: { password: 'secret-provider-body', keep: true },
      compatibility: { token: 'secret-provider-compat', custom: true }, metadata: { secret: 'secret-provider-extra', keep: true } }
    const before = JSON.stringify(provider)
    const [draft] = providerConfigToDrafts({ providers: { demo: provider } })
    expect(JSON.stringify(draft)).not.toContain('secret-')
    expect(JSON.parse(draft.models[0].nativeJson!).compatibility.maxTokensField).toBe('max_tokens')
    expect(JSON.parse(draft.optionExtrasJson).nested.max_tokens).toBe('literal')
    expect(JSON.stringify(provider)).toBe(before)
    const written = providerDraftToConfig(draft, provider, 'v2')
    expect(modelWritten(written)).toMatchObject(model)
    expect(written).toMatchObject({ settings: provider.settings, headers: provider.headers, body: provider.body, compatibility: provider.compatibility, metadata: provider.metadata })
  })

  it('preserves variant identity after reordering, does not restore removed JSON fields, and gives scalar capability edits priority', () => {
    const { provider, draft } = draftFor(model)
    const variants = JSON.parse(draft.models[0].variantsJson)
    draft.models[0].variantsJson = JSON.stringify({ low: variants.low, high: variants.high })
    const settings = JSON.parse(draft.models[0].optionsJson)
    delete settings.apiKey
    delete settings.nested.refreshToken
    draft.models[0].optionsJson = JSON.stringify(settings)
    const native = JSON.parse(draft.models[0].nativeJson!)
    delete native.body.accessToken
    draft.models[0].nativeJson = JSON.stringify(native)
    draft.models[0].reasoning = false
    draft.models[0].toolCall = false
    draft.models[0].attachment = false
    draft.models[0].interleaved = { field: 'different_field' }
    const result = modelWritten(providerDraftToConfig(draft, provider, 'v2'))
    expect(result.settings).toEqual({ nested: { keep: true } })
    expect(result.body).toEqual({ service_tier: 'priority' })
    expect(result.capabilities).toMatchObject({ tools: false, input: ['text'], reasoning: { supported: false } })
    expect(result.compatibility).toMatchObject({ reasoningField: 'different_field', maxTokensField: 'max_tokens' })
    expect((result.variants as Array<{ id: string; settings: { token: string } }>).map((variant) => [variant.id, variant.settings.token])).toEqual([['low', 'secret-low'], ['high', 'secret-high']])
  })

  it('copies/imports retain native metadata without inheriting source/destination credentials or failing on empty secret headers', () => {
    const { provider, draft } = draftFor(model)
    const copy = structuredClone(draft.models[0])
    copy.id = 'copy'
    copy.originalId = null
    draft.models = [copy]
    const destination = { ...provider, models: { copy: { settings: { apiKey: 'secret-destination' }, headers: { Authorization: 'secret-destination-header' } } } }
    const result = modelWritten(providerDraftToConfig(draft, destination, 'v2'), 'copy')
    expect(JSON.stringify(result)).not.toContain('secret-')
    expect(result.headers).toEqual({ 'X-Visible': 'keep' })
    expect(result.body).toEqual({ service_tier: 'priority' })
    expect(result.compatibility).toMatchObject({ maxTokensField: 'max_tokens', reasoningField: 'reasoning_content' })
    expect(result.capabilities).toMatchObject({ tools: true, reasoning: { supported: true, effort: ['low', 'high'] } })
    const imported = { ...copy, id: 'imported', originalId: null }
    draft.models = [imported]
    expect(modelWritten(providerDraftToConfig(draft, {}, 'v2'), 'imported').body).toEqual({ service_tier: 'priority' })
  })

  it('restores neither another source nor a different original model ID', () => {
    const { draft } = draftFor(model)
    draft.models[0].originalId = 'unrelated'
    const other = { models: { m: model, unrelated: { body: { visible: true } } } }
    expect(JSON.stringify(modelWritten(providerDraftToConfig(draft, other, 'v2')))).not.toContain('secret-')
    draft.models[0].originalId = 'm'
    expect(JSON.stringify(modelWritten(providerDraftToConfig(draft, { models: {} }, 'v2')))).not.toContain('secret-')
  })

  it('supports recursive V1 settings/options/variants and clears removed provider/model extras', () => {
    const provider = { options: { nested: { api_key: 'secret-option', keep: true } }, metadata: { password: 'secret-provider-extra' },
      models: { m: { options: { token: 'secret-option-model', max_tokens: 'literal' }, variants: { high: { body: { password: 'secret-variant' } } }, metadata: { accessToken: 'secret-extra' } } } }
    const [draft] = providerConfigToDrafts({ provider: { demo: provider } })
    expect(JSON.stringify(draft)).not.toContain('secret-')
    expect(providerDraftToConfig(draft, provider)).toMatchObject(provider)
    draft.providerExtrasJson = '{}'
    draft.models[0].extrasJson = '{}'
    expect(providerDraftToConfig(draft, provider)).not.toHaveProperty('metadata')
    expect(modelWritten(providerDraftToConfig(draft, provider))).not.toHaveProperty('metadata')
  })

  it('restores same-ID legacy credentials while converting flat variant headers/body to native overlays', () => {
    const provider = { options: { apiKey: 'secret-provider', headers: { Authorization: 'secret-header' }, nested: { token: 'secret-option' } },
      models: { m: { options: { token: 'secret-model-option' }, variants: { high: { token: 'secret-variant-option', headers: { Authorization: 'secret-variant-header' }, body: { password: 'secret-variant-body', role: 'body' } } } } } }
    const [draft] = providerConfigToDrafts({ provider: { demo: provider } })
    expect(draft.models[0].nativeJson).toBeUndefined()
    const result = providerDraftToConfig(draft, provider, 'v2')
    expect(result).toMatchObject({ settings: { apiKey: 'secret-provider', nested: { token: 'secret-option' } }, headers: { Authorization: 'secret-header' } })
    expect(modelWritten(result)).toMatchObject({ settings: { token: 'secret-model-option' }, variants: [{ id: 'high', settings: { token: 'secret-variant-option' }, headers: { Authorization: 'secret-variant-header' }, body: { password: 'secret-variant-body', role: 'body' } }] })
    expect(JSON.stringify(draft)).not.toContain('secret-')
  })

  it('retains environment references even in sensitive containers and does not mask max token settings', () => {
    const value = { apiKey: '{env:KEY}', credentials: { nested: ['{env:OTHER}', 'secret'] }, maxTokensField: 'max_completion_tokens', max_tokens: 'literal', maxTokens: 'literal' }
    const redacted = redactProviderConfigSecrets(value)
    expect(redacted).toEqual({ ...value, credentials: { nested: ['{env:OTHER}', ''] } })
    expect(restoreProviderConfigSecrets(redacted, value)).toEqual(value)
    expect(isEnvironmentReference('{env:KEY}')).toBe(true)
    const { provider, draft } = draftFor({ headers: { Authorization: '{env:AUTHORIZATION}' } })
    expect(draft.models[0].headers[0]).toEqual({ name: 'Authorization', value: '{env:AUTHORIZATION}', hasStoredValue: false })
    expect(modelWritten(providerDraftToConfig(draft, provider, 'v2')).headers).toEqual({ Authorization: '{env:AUTHORIZATION}' })
  })

  it.each(['@opencode/ai/providers/openai-compatible', 'custom:provider', 'aisdk:custom-package', 'vendor-package'])('keeps native packages and schemes unchanged: %s', (npm) => {
    const { provider, draft } = draftFor({ package: npm })
    draft.npm = npm
    expect(providerDraftToConfig(draft, provider, 'v2').package).toBe(npm)
    expect(modelWritten(providerDraftToConfig(draft, provider, 'v2')).package).toBe(npm)
  })

  it('adds aisdk only for legacy @ai-sdk packages', () => {
    const { provider, draft } = draftFor({ package: '@ai-sdk/openai' })
    draft.npm = '@ai-sdk/openai-compatible'
    expect(providerDraftToConfig(draft, provider, 'v2').package).toBe('aisdk:@ai-sdk/openai-compatible')
    expect(modelWritten(providerDraftToConfig(draft, provider, 'v2')).package).toBe('aisdk:@ai-sdk/openai')
  })

  it.each([[{ settings: {} }], [{ id: 'same' }, { id: 'same' }], [{ id: '' }], [{ id: '__proto__' }]].map((variants) => ({ variants })))('rejects native missing/duplicate/unsafe variant IDs %#', ({ variants }) => {
    expect(() => modelConfigToDraft('m', { variants })).toThrow('variant')
  })

  it('keeps native unknown-only variants and omits legacy disabled variants/models without emitting disabled settings', () => {
    const { provider, draft } = draftFor({ variants: [{ id: 'unknown', unknown: { keep: true } }] })
    expect(modelWritten(providerDraftToConfig(draft, provider, 'v2')).variants).toEqual([{ id: 'unknown', unknown: { keep: true } }])
    const [legacy] = providerConfigToDrafts({ provider: { demo: { models: {
      disabled: { disabled: true, options: { secret: 'hidden' } },
      live: { variants: { skip: { disabled: true, reasoningEffort: 'high' }, fast: { reasoningEffort: 'low', headers: { 'X-Role': 'header' }, body: { role: 'body' } } } }
    } } } })
    const written = providerDraftToConfig(legacy, {}, 'v2')
    expect(written).not.toHaveProperty('models.disabled')
    expect(modelWritten(written, 'live').variants).toEqual([{ id: 'fast', settings: { reasoningEffort: 'low' }, headers: { 'X-Role': 'header' }, body: { role: 'body' } }])
    expect(JSON.stringify(written)).not.toContain('disabled')
  })
})

describe('provider cost tiers and config-version validation', () => {
  const tiers = [
    { tier: { type: 'context', size: 100_000 }, input: 2, output: 4, cache: { read: 0.2, write: 0.4 }, unknown: { keep: true } },
    { input: 1, output: 2, cache: { read: 0.1, write: 0.2 } },
    { tier: { type: 'context', size: 300_000 }, input: 3, output: 6, cache: { read: 0.3, write: 0.6 } }
  ]
  it('keeps tiered entries authoritative while base scalars stay editable independently', () => {
    const { provider, draft } = draftFor({ cost: tiers })
    const tiered = tiers.filter((tier) => tier.tier !== undefined)
    expect(JSON.parse(draft.models[0].cost.tiersJson!)).toEqual(tiered)
    expect(draft.models[0].cost.input).toBe(1)
    expect(draft.models[0].cost.contextOver200k.input).toBe(null)
    draft.models[0].cost.input = 99
    expect(modelWritten(providerDraftToConfig(draft, provider, 'v2')).cost).toEqual([
      { input: 99, output: 2, cache: { read: 0.1, write: 0.2 } }, ...tiered
    ])
    draft.models[0].cost.tiersJson = '[]'
    expect(modelWritten(providerDraftToConfig(draft, provider, 'v2')).cost).toEqual([{ input: 99, output: 2, cache: { read: 0.1, write: 0.2 } }])
    draft.models[0].cost.input = draft.models[0].cost.output = draft.models[0].cost.cacheRead = draft.models[0].cost.cacheWrite = null
    expect(modelWritten(providerDraftToConfig(draft, provider, 'v2'))).not.toHaveProperty('cost')
  })

  it('preserves unknown standard metadata and restores cost secrets by tier identity rather than array position', () => {
    const cost = [
      { tier: { type: 'context', size: 100000 }, input: 2, output: 4, metadata: { secret: 'secret-tier' } },
      { input: 1, output: 2, cache: { read: 0.1, write: 0.2, unknown: true }, metadata: { secret: 'secret-standard', keep: true } }
    ]
    const { provider, draft } = draftFor({ cost })
    expect(JSON.stringify(draft)).not.toContain('secret-')
    draft.models[0].cost.input = 7
    const written = modelWritten(providerDraftToConfig(draft, provider, 'v2')).cost as Array<Record<string, unknown>>
    expect(written).toEqual([
      { input: 7, output: 2, cache: { read: 0.1, write: 0.2, unknown: true }, metadata: { secret: 'secret-standard', keep: true } }, cost[0]
    ])
    draft.models[0].originalId = null
    expect(JSON.stringify(modelWritten(providerDraftToConfig(draft, provider, 'v2')).cost)).not.toContain('secret-')
  })

  it('never fabricates standard cost from tier-only arrays and preserves V1 contextOver200k fallback', () => {
    const onlyTiers = tiers.filter((tier) => tier.tier !== undefined)
    const model = modelConfigToDraft('m', { cost: onlyTiers })
    expect(model.cost).toMatchObject({ input: null, output: null, cacheRead: null, cacheWrite: null })
    const [legacy] = providerConfigToDrafts({ provider: { demo: { models: { m: { cost: { input: 1, output: 2, context_over_200k: { input: 3, output: 4 } } } } } } })
    expect(modelWritten(providerDraftToConfig(legacy, {}, 'v2')).cost).toEqual([
      { input: 1, output: 2 }, { tier: { type: 'context', size: 200_000 }, input: 3, output: 4 }
    ])
  })

  it.each(['{}', '[null]', '[[]]', '[{"cache":[]}]', '[{"input":-1}]', '[{"output":1e400}]', '[{"cache":{"read":-0.1}}]',
    '[{"tier":{"type":"context","size":0}}]', '[{"tier":{"type":"context","size":-1}}]',
    '[{"tier":{"type":"context","size":1.5}}]', '[{"tier":{"type":"other","size":1}}]',
    '[{"unknown":1e400}]', '[{"constructor":{}}]', 'not JSON'])('matches backend/protocol rejection for invalid tiers: %s', (tiersJson) => {
    const { provider, draft } = draftFor({})
    draft.models[0].cost.tiersJson = tiersJson
    expect(isProviderSettingsCostTiersJson(tiersJson)).toBe(false)
    expect(isWebviewRequestMessage({ type: 'provider.settings.save', requestId: 'r', payload: { scope: 'global', revision: 'rev', draft } })).toBe(false)
    expect(() => providerDraftToConfig(draft, provider, 'v2')).toThrow('tiers')
  })

  it('allows V2 sparse limit/cost overrides while preserving V1 required pairs', () => {
    const { draft } = draftFor({})
    draft.models = [createEmptyProviderModelDraft('m')]
    draft.models[0].limit.context = 1000
    draft.models[0].cost.cacheRead = 0.1
    expect(() => validateProviderDraft(draft, 'v1')).toThrow('context 和 output')
    expect(() => validateProviderDraft(draft, 'v2')).not.toThrow()
    expect(modelWritten(providerDraftToConfig(draft, {}, 'v2'))).toMatchObject({ limit: { context: 1000 }, cost: [{ cache: { read: 0.1 } }] })
    draft.models[0].limit.output = 200
    expect(() => validateProviderDraft(draft, 'v1')).toThrow('input 和 output')
  })
})
