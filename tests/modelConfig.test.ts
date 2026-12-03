import { describe, expect, it } from 'vitest';
import { extractConfiguredModelMetadata, extractModelDefinitionMetadata } from '../src/bridge/parsers';

describe('model config metadata', () => {
  it('保留 opencode.json 中 variants 的键顺序并读取 context limit', () => {
    expect(extractModelDefinitionMetadata({
      variants: {
        high: { reasoningEffort: 'high' },
        low: { reasoningEffort: 'low' },
        max: { reasoningEffort: 'max' }
      },
      limit: { context: 200000 }
    })).toEqual({
      variants: ['high', 'low', 'max'],
      contextWindow: 200000
    });
  });

  it('不暴露 V1 disabled:true 变体，且保留其余变体顺序', () => {
    expect(extractModelDefinitionMetadata({
      variants: {
        high: { reasoningEffort: 'high', disabled: true },
        low: { reasoningEffort: 'low', disabled: false },
        medium: { disabled: 'true' },
        max: {}
      }
    })).toEqual({ variants: ['low', 'medium', 'max'] });
    expect(extractModelDefinitionMetadata({
      variants: [
        { id: 'hidden', disabled: true },
        { id: 'visible', disabled: false },
        'legacy'
      ]
    })).toEqual({ variants: ['visible', 'legacy'] });
  });

  it('按 provider/model 全名提取配置并过滤空白或重复 variant', () => {
    const models = extractConfiguredModelMetadata({
      provider: {
        cpa: {
          models: {
            'gpt-5': {
              variants: [' medium ', 'LOW', 'low', ''],
              limits: { context: 128000 }
            }
          }
        }
      }
    });

    expect(models.get('cpa/gpt-5')).toEqual({
      variants: ['medium', 'LOW'],
      contextWindow: 128000
    });
  });

  it('读取 V2 providers 数组中的变体与上下文窗口', () => {
    const models = extractConfiguredModelMetadata({
      providers: {
        openai: {
          models: {
            'gpt-5.2': {
              variants: [
                { id: 'high', settings: { reasoningEffort: 'high' } },
                { id: 'fast', body: { service_tier: 'priority' } }
              ],
              limit: { context: 400000 }
            }
          }
        }
      }
    });

    expect(models.get('openai/gpt-5.2')).toEqual({
      variants: ['high', 'fast'],
      contextWindow: 400000
    });
  });
});
