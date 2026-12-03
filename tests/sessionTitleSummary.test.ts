import { describe, expect, it, vi } from 'vitest';

vi.mock('vscode', () => ({}), { virtual: true });

import { resolveNewSessionTitle, summarizeSessionTitle } from '../src/webview/sessionTitle';
import { summarizeSessionTitle as summarizeSessionTitleFromSidebar } from '../src/webview/SidebarProvider';

describe('summarizeSessionTitle', () => {
  it('保留 SidebarProvider 的原有导出入口', () => {
    expect(summarizeSessionTitleFromSidebar('请帮我修复标题导出兼容')).toBe(summarizeSessionTitle('请帮我修复标题导出兼容'));
  });

  it('为中文请求生成简短标题', () => {
    expect(summarizeSessionTitle('请帮我修复新建对话后标题一直显示 New Session 的问题')).toBe('修复新建对话后标题一直显示');
  });

  it('去掉英文礼貌前缀并截断过长请求', () => {
    expect(
      summarizeSessionTitle('Please help me investigate why the sidebar session title never updates after the first prompt completes')
    ).toBe('investigate why the sidebar session');
  });

  it('优先取首句作为标题', () => {
    expect(summarizeSessionTitle('实现自动会话标题。然后补一条测试验证行为。')).toBe('实现自动会话标题');
  });

  it('空白输入时回退到默认标题', () => {
    expect(summarizeSessionTitle('   ')).toBe('New Session');
  });
});

describe('resolveNewSessionTitle', () => {
  it('显式标题去除两端空白并优先于消息摘要', () => {
    expect(resolveNewSessionTitle({ message: '生成一个默认摘要', title: '  手工标题  ' })).toBe('手工标题');
  });

  it('缺省、空白或默认显式标题时从消息生成标题', () => {
    expect(resolveNewSessionTitle({ message: '请修复标题逻辑' })).toBe('修复标题逻辑');
    expect(resolveNewSessionTitle({ message: '请修复标题逻辑', title: '   ' })).toBe('修复标题逻辑');
    expect(resolveNewSessionTitle({ message: '请修复标题逻辑', title: 'New Session' })).toBe('修复标题逻辑');
  });
});
