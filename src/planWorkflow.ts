import { createHash, randomUUID } from 'node:crypto';
import * as path from 'node:path';
import { PlanFileStore, type PlanFileSnapshot } from './planFiles';
import {
  PLAN_REVIEW_TTL_MS,
  PLAN_TEXT_MAX_CHARS,
  PLAN_TITLE_MAX_CHARS,
  isPlanExecutionOptions,
  type PlanExecutionOptions,
  type PlanListSnapshot,
  type PlanPreparation,
  type PlanSourcePreview,
  type PlanSummary
} from './shared/plans';

export type VerifiedPlanSource = {
  sessionId: string;
  messageId: string;
  title: string;
  text: string;
};

export type PlanEditorBuffer = {
  text: string;
  dirty: boolean;
  isCurrent: () => boolean;
};

export type PlanWorkflowAdapter = {
  workspaceFolder: () => string | undefined;
  canCreate: () => boolean;
  readSource: (sessionId: string, messageId: string) => Promise<VerifiedPlanSource>;
  readBuffer: (filePath: string) => PlanEditorBuffer | undefined;
  validateOptions: (options: PlanExecutionOptions, plan: PlanSummary) => Promise<void>;
};

type SourceReview = {
  preview: PlanSourcePreview;
  workspace: string;
};

type PreparationReview = {
  value: PlanPreparation;
  workspace: string;
  store: PlanFileStore;
  file: PlanFileSnapshot;
  buffer?: PlanEditorBuffer;
};

export type ReviewedPlanExecution = {
  preparation: PlanPreparation;
  verify: () => Promise<void>;
};

const MAX_REVIEWS = 20;

export class PlanWorkflow {
  private store?: { workspace: string; value: PlanFileStore };
  private readonly sources = new Map<string, SourceReview>();
  private readonly preparations = new Map<string, PreparationReview>();
  private disposed = false;

  constructor(private readonly adapter: PlanWorkflowAdapter) {}

  dispose(): void {
    this.disposed = true;
    this.sources.clear();
    this.preparations.clear();
    this.store = undefined;
  }

  async list(canCreate: boolean): Promise<PlanListSnapshot> {
    if (!this.adapter.workspaceFolder()) {
      return { workspaceAvailable: false, canCreate: false, plans: [], errors: [], truncated: false };
    }
    const { value, workspace } = this.getStore();
    const snapshot = await value.list();
    this.assertWorkspace(workspace);
    return { ...snapshot, canCreate: canCreate && snapshot.canCreate };
  }

  async source(sessionId: string, messageId: string): Promise<PlanSourcePreview> {
    const workspace = this.getStore().workspace;
    const source = await this.adapter.readSource(sessionId, messageId);
    this.assertWorkspace(workspace);
    this.assertSource(source, sessionId, messageId);
    const preview: PlanSourcePreview = {
      ...source,
      title: source.title.trim().slice(0, PLAN_TITLE_MAX_CHARS) || 'Plan',
      sourceId: randomUUID(),
      expiresAt: Date.now() + PLAN_REVIEW_TTL_MS
    };
    this.prune(this.sources);
    this.sources.set(preview.sourceId, { preview, workspace });
    return { ...preview };
  }

  async create(sourceId: string, title: string): Promise<PlanSummary> {
    const review = this.sources.get(sourceId);
    this.sources.delete(sourceId);
    if (!review || review.preview.expiresAt <= Date.now()) {
      throw new Error('The response review expired. Refresh the response before saving.');
    }
    this.assertWorkspace(review.workspace);
    this.assertCanCreate();
    const source = await this.adapter.readSource(review.preview.sessionId, review.preview.messageId);
    this.assertWorkspace(review.workspace);
    this.assertSource(source, review.preview.sessionId, review.preview.messageId);
    if (digest(source.text) !== digest(review.preview.text)) {
      throw new Error('The response changed after review. Refresh it before saving.');
    }
    this.assertCanCreate();
    const plan = await this.getStore().value.create({
      title,
      text: review.preview.text,
      sourceSessionId: review.preview.sessionId,
      sourceMessageId: review.preview.messageId
    });
    this.assertWorkspace(review.workspace);
    this.assertCanCreate();
    return plan;
  }

  async resolve(id: string): Promise<PlanSummary> {
    const { workspace, value } = this.getStore();
    const plan = await value.resolve(id);
    this.assertWorkspace(workspace);
    return plan;
  }

  async prepare(id: string, options: PlanExecutionOptions): Promise<PlanPreparation> {
    if (!isPlanExecutionOptions(options)) {
      throw new Error('Choose a valid model and execution agent.');
    }
    const selectedOptions = { ...options };
    const { workspace, value: store } = this.getStore();
    const file = await store.read(id);
    this.assertWorkspace(workspace);
    const buffer = this.adapter.readBuffer(file.plan.path);
    const text = buffer?.text ?? file.text;
    this.assertText(text);
    await this.adapter.validateOptions({ ...selectedOptions }, { ...file.plan });
    await store.assertUnchanged(file);
    this.assertWorkspace(workspace);
    const currentBuffer = this.adapter.readBuffer(file.plan.path);
    if (Boolean(buffer) !== Boolean(currentBuffer) || (buffer && !buffer.isCurrent())
      || (currentBuffer?.text ?? file.text) !== text) {
      throw new Error('The plan changed during review. Refresh it before running.');
    }
    const value: PlanPreparation = {
      id: randomUUID(),
      plan: { ...file.plan },
      text,
      revision: digest(JSON.stringify({ file: file.revision, text, options: selectedOptions })),
      dirty: buffer?.dirty ?? false,
      options: selectedOptions,
      expiresAt: Date.now() + PLAN_REVIEW_TTL_MS
    };
    this.prune(this.preparations);
    this.preparations.set(value.id, { value, workspace, store, file, buffer });
    return { ...value, plan: { ...value.plan }, options: { ...value.options } };
  }

  takePreparation(id: string): ReviewedPlanExecution {
    const review = this.preparations.get(id);
    this.preparations.delete(id);
    if (!review || review.value.expiresAt <= Date.now()) {
      throw new Error('The plan review expired. Refresh and approve it again.');
    }
    this.assertWorkspace(review.workspace);
    return {
      preparation: {
        ...review.value,
        plan: { ...review.value.plan },
        options: { ...review.value.options }
      },
      verify: async () => {
        this.assertWorkspace(review.workspace);
        if (review.value.expiresAt <= Date.now()) {
          throw new Error('The plan review expired. Refresh and approve it again.');
        }
        await this.adapter.validateOptions({ ...review.value.options }, { ...review.value.plan });
        await review.store.assertUnchanged(review.file);
        this.assertWorkspace(review.workspace);
        if (review.buffer && !review.buffer.isCurrent()) {
          throw new Error('The plan changed after approval. Refresh and approve it again.');
        }
        const buffer = this.adapter.readBuffer(review.value.plan.path);
        if (Boolean(review.buffer) !== Boolean(buffer)
          || (buffer?.text ?? review.file.text) !== review.value.text) {
          throw new Error('The plan changed after approval. Refresh and approve it again.');
        }
        if (review.value.expiresAt <= Date.now()) {
          throw new Error('The plan review expired. Refresh and approve it again.');
        }
      }
    };
  }

  private getStore(): { workspace: string; value: PlanFileStore } {
    if (this.disposed) throw new Error('Plan management is no longer available.');
    const folder = this.adapter.workspaceFolder();
    if (!folder) throw new Error('Open a workspace before saving plans.');
    const workspace = workspaceKey(folder);
    if (this.store?.workspace !== workspace) {
      this.sources.clear();
      this.preparations.clear();
      this.store = { workspace, value: new PlanFileStore(folder) };
    }
    return this.store;
  }

  private assertWorkspace(workspace: string): void {
    if (this.getStore().workspace !== workspace) {
      throw new Error('The workspace changed. Refresh the plan list.');
    }
  }

  private assertSource(source: VerifiedPlanSource, sessionId: string, messageId: string): void {
    if (source.sessionId !== sessionId || source.messageId !== messageId) {
      throw new Error('The response is no longer available in this conversation.');
    }
    this.assertText(source.text);
  }

  private assertCanCreate(): void {
    if (!this.adapter.canCreate()) {
      throw new Error('Workspace trust is required to save plans.');
    }
  }

  private assertText(text: string): void {
    if (!text.trim() || text.length > PLAN_TEXT_MAX_CHARS || text.includes('\0')) {
      throw new Error('The plan must contain text and be no longer than 60000 characters.');
    }
  }

  private prune<T>(values: Map<string, T>): void {
    while (values.size >= MAX_REVIEWS) values.delete(values.keys().next().value!);
  }
}

function workspaceKey(folder: string): string {
  const key = path.resolve(folder);
  return process.platform === 'win32' ? key.toLowerCase() : key;
}

function digest(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}
