import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = process.cwd();
const source = [
  readFileSync(join(root, 'webview-ui/src/components/Transcript.tsx'), 'utf8'),
  readFileSync(join(root, 'webview-ui/src/components/TranscriptMessageRow.tsx'), 'utf8'),
  readFileSync(join(root, 'webview-ui/src/components/TranscriptRunBlock.tsx'), 'utf8'),
  readFileSync(join(root, 'webview-ui/src/components/transcript/transcriptPresentation.ts'), 'utf8'),
  readFileSync(join(root, 'webview-ui/src/components/transcript/TranscriptContent.tsx'), 'utf8'),
  readFileSync(join(root, 'webview-ui/src/components/transcript/ActivityContent.tsx'), 'utf8')
].join('\n');

describe('transcript activity block', () => {
  it('groups consecutive reasoning, tool calls, and subtasks without moving later thinking above text', () => {
    expect(source).toContain("const renderItems = buildMessageRenderItems(visibleParts, messageIndex, isFinalResponse || contentMode !== 'all')");
    expect(source).toContain('if (visibleItems.length === 0) {');
    expect(source).toContain('function buildMessageRenderItems(parts: TranscriptPart[], messageIndex: number, markFinalAnswer: boolean): MessageRenderItem[]');
    expect(source).toContain('let activityEntries: ActivityEntry[] = []');
    expect(source).toContain('let activityIndex = 0');
    expect(source).toContain('const flushActivity = () => {');
    expect(source).toContain('key: `${String(messageIndex)}-activity-${String(activityIndex)}`,');
    expect(source).toContain("if (part.toolName === 'status') {");
    expect(source).toContain("if (part.toolName === 'todowrite') {");
    expect(source).toContain("if (part.type === 'reasoning' || part.type === 'tool') {");
    expect(source).toContain('activityEntries.push({ key, part })');
    expect(source).toContain('const key = getPartRenderKey(part, messageIndex, partIndex)');
    expect(source).toContain("return `${String(messageIndex)}-${part.type}-${part.streamKey}`");
    expect(source).toContain('flushActivity()');
    expect(source).toContain('return markFinalAnswer ? markFinalAnswerItem(items) : items');
    expect(source).not.toContain('let hasActivity = false');
  });

  it('renders one run-level timer and keeps Queue messages ordered between process and final output', () => {
    expect(source).toContain('function MessageContent({');
    expect(source).toContain('const rendered = useMemo(() => buildTranscriptDisplayBlocks(messages), [messages])');
    expect(source).toContain('<TranscriptRunBlock');
    expect(source).toContain('const [expandedRuns, setExpandedRuns]');
    expect(source).toContain('function buildTranscriptRunTimeline(');
    expect(source).toContain("if (entry.message.role === 'user') {");
    expect(source).toContain("key: `${getMessageKey(entry)}-queued-user`");
    expect(source).toContain("kind: 'visible'");
    expect(source).toContain("contentMode: isFinal ? 'process' : 'all'");
    expect(source).toContain("contentMode: 'final'");
    expect(source).toContain('const timeline = buildTranscriptRunTimeline(run, presentation)');
    expect(source).toContain('<div className="turn-work">');
    expect(source).toContain("className={`assistant-turn__process${expanded ? ' is-expanded' : ''}");
    expect(source).toContain('className={`assistant-turn__visible${hasGapAfter');
    expect(source).toContain("onRevertMessage={item.entry.message.role === 'user' ? onRevertMessage : undefined}");
    expect(source).toContain('const finalAnswerIndex = items.findIndex((item) => item.kind ===');
    expect(source).toContain("return mode === 'process' ? items.slice(0, finalAnswerIndex) : items.slice(finalAnswerIndex)");
    expect(source).toContain("entry.messageIndex > lastUserMessageIndex");
    expect(source).toContain("isActive ? entry.messageIndex === lastAssistantMessageIndex : isFinalAssistantResponse(entry.message)");
    expect(source).toContain('const timer = window.setInterval(tick, 1000)');
    expect(source).toContain('const timing = resolveTranscriptRunTiming(run, {');
    expect(source).toContain("t('Working for {duration}', { duration: durationLabel ?? '<1s' })");
    expect(source).toContain("t('Worked for {duration}', { duration: durationLabel })");
    expect(source).toContain('function ActivityBlock({');
    expect(source).toContain('const [open, setOpen] = useState(false)');
    expect(source).toContain('const summary = getActivitySummary(entries, t)');
    expect(source).toContain('aria-expanded={open}');
    expect(source).toContain('className="activity-block__summary"');
    expect(source).toContain('className="activity-block__current"');
    expect(source).toContain('const MarkdownTextBlock = memo(function MarkdownTextBlock({');
    expect(source).toContain("className={`md-body${isFinalAnswer ? ' md-body--final-answer' : ''}`}");
    expect(source).toContain('function markFinalAnswerItem(items: MessageRenderItem[]): MessageRenderItem[]');
    expect(source).toContain('const latestActivity = [...entries].reverse().find((entry) => {');
    expect(source).toContain('const currentTools = getActivitySummaryToolEntries(latestActivity)');
    expect(source).toContain('const currentTool = currentTools[currentTools.length - 1]');
    expect(source).toContain("${t('Thinking')} ${summarizeActivityText(latestActivity.part.text)}");
    expect(source).not.toContain('PrefinalWorkBlock');
    expect(source).not.toContain('usePrefinalWorkDuration');
    expect(source).not.toContain('activity-block__meta');
    expect(source).not.toContain('function getPrefinalWorkSummary');
    expect(source).not.toContain('function useActivityDuration');
    expect(source).not.toContain('activity-block__title');
  });

  it('renders grouped subtasks and tools inside activity without auto-expanding nested details', () => {
    expect(source).toContain("if (part.toolName === '__tool_group__') {");
    expect(source).toContain('onOpenSubtask={onOpenSubtask}');
    expect(source).toContain('defaultExpanded={false}');
    expect(source).toContain('autoOpenActive={false}');
    expect(source).toContain('autoOpenActive = false');
    expect(source).toContain('const [expanded, setExpanded] = useState(defaultExpanded || (autoOpenActive && hasActiveSubtasks))');
  });

  it('keeps thinking collapsible and gives the active summary a Codex-style cadenced text shimmer', () => {
    const styles = readFileSync(join(root, 'webview-ui/src/styles.css'), 'utf8');

    expect(source).toContain('<details className="activity-thinking" open onToggle={onUserToggle}>');
    expect(source).toContain('<summary className="activity-thinking__summary">{t(\'Thinking\')}</summary>');
    expect(source).toContain('const isLive = isCurrent');
    expect(source).toContain('<ActivityShimmerText text={summary.current} active={isLive} />');
    expect(source).toContain('const ACTIVITY_SHIMMER_INITIAL_DELAY_MS = 600');
    expect(source).toContain('const ACTIVITY_SHIMMER_INTERVAL_MS = 4_000');
    expect(source).toContain('const ACTIVITY_SHIMMER_DURATION_MS = 1_000');
    expect(source).toContain("element.classList.add('is-shimmering')");
    expect(source).toContain('activity-block--active');
    expect(styles).toContain('.activity-block');
    expect(styles).toContain('.assistant-turn');
    expect(styles).toContain('.assistant-turn__process');
    expect(styles).toContain('.assistant-turn__process.is-expanded');
    expect(styles).toContain('grid-template-rows: 0fr;');
    expect(styles).toContain('grid-template-rows: 1fr;');
    expect(styles).toContain('grid-template-rows 220ms ease');
    expect(styles).toContain('.assistant-turn__process-inner');
    expect(styles).toContain('.turn-work');
    expect(styles).toContain('.turn-work__summary');
    expect(styles).toContain('.turn-work__divider');
    expect(styles).toContain('.turn-work__chevron.is-expanded');
    expect(styles).toContain('.activity-block__shimmer-sweep');
    expect(styles).toContain('.activity-block__shimmer-highlight');
    expect(styles).toContain('mask-image: linear-gradient(90deg, transparent 0%, #000 20% 30%, transparent 50% 100%);');
    expect(styles).toContain('.msg--assistant.is-streaming');
    expect(styles).toContain('.activity-block__summary:focus-visible');
    expect(styles).toContain('outline: 0;');
    expect(styles).toContain('box-shadow: none;');
    expect(styles).toContain('animation-timing-function: steps(48, end);');
    expect(styles).toContain('@keyframes activity-shimmer-sweep');
    expect(styles).toContain('@keyframes activity-shimmer-highlight');
    expect(styles).toContain('transform: translateX(-50%);');
    expect(styles).toContain('transform: translateX(125%);');
    expect(styles).toContain('transform: translateX(50%);');
    expect(styles).toContain('transform: translateX(-125%);');
    expect(styles).toContain('.activity-thinking__summary');
    expect(styles).toContain('.activity-thinking__body');
    expect(styles).toContain('.md-body--final-answer');
    expect(styles).toContain('.activity-block__body');
    const nestedWorkStyles = [
      styles.slice(styles.indexOf('.activity-block__body {'), styles.indexOf('.activity-entry {')),
      styles.slice(styles.indexOf('.activity-thinking__body {'), styles.indexOf('.md-body--final-answer {'))
    ]
    for (const block of nestedWorkStyles) {
      expect(block).toContain('max-height: none;')
      expect(block).toContain('overflow: visible;')
      expect(block).not.toContain('overflow: auto;')
    }
    const toolPreviewStyles = styles.slice(
      styles.indexOf('.tool-group__preview {'),
      styles.indexOf('.tool-group__line {')
    )
    expect(toolPreviewStyles).toContain('overflow-y: hidden;')
    expect(toolPreviewStyles).not.toContain('overflow-y: auto;')
    expect(toolPreviewStyles).not.toContain('scrollbar-width:')
    expect(styles).toContain('@media (prefers-reduced-motion: reduce)');
    expect(styles).toContain('@media (max-width: 420px)');
    expect(styles).not.toContain('.activity-block__summary::after');
    expect(styles).not.toContain('@keyframes activity-sheen');
    expect(styles).not.toContain('.log-block');
    expect(styles).not.toContain('.activity-block__meta');
    expect(styles).not.toContain('.prefinal-work');
  });
});
