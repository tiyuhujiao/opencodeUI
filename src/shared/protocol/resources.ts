import type { ResourceConfigurationKind, ResourceConfigurationSnapshot, ResourceConfigurationSource, ResourceConfigurationValidation } from '../resourceConfiguration';

export type AgentSummary = {
  name: string;
  isPrimary: boolean;
  /** Human readable label reported by newer servers; falls back to `name`. */
  displayName?: string;
  description?: string;
  /** Servers hide internal agents (title/summary/compaction) from pickers. */
  hidden?: boolean;
};

export type AgentsListResponseMessage = {
  type: 'agents.list.response';
  requestId: string;
  ok: true;
  payload: {
    agents: AgentSummary[];
  };
};

export type ComposerCommandSummary = {
  name: string;
  description?: string;
  source?: 'command' | 'mcp' | 'skill';
  hints: string[];
};

export type ComposerSkillSummary = {
  name: string;
  description?: string;
  location?: string;
};

export type ComposerMcpServerSummary = {
  name: string;
  status: string;
  enabled: boolean;
  error?: string;
};

export type WorkspaceResourceSummary = {
  kind: 'file' | 'folder';
  path: string;
  absolutePath: string;
};

export type ComposerResourcesListResponseMessage = {
  type: 'composer.resources.list.response';
  requestId: string;
  ok: true;
  payload: {
    commands: ComposerCommandSummary[];
    skills: ComposerSkillSummary[];
    mcpServers: ComposerMcpServerSummary[];
    mcpError?: string;
  };
};

export type ResourceConfigurationListResponseMessage = {
  type: 'resources.config.list.response';
  requestId: string;
  ok: true;
  payload: {
    kind: ResourceConfigurationKind;
    snapshot: ResourceConfigurationSnapshot;
  };
};

export type ResourceConfigurationOpenResponseMessage = {
  type: 'resources.config.open.response';
  requestId: string;
  ok: true;
  payload: { sourceId: string; path: string };
};

export type ResourceConfigurationCreateResponseMessage = {
  type: 'resources.config.create.response';
  requestId: string;
  ok: true;
  payload: { source: ResourceConfigurationSource };
};

export type ResourceConfigurationValidateResponseMessage = {
  type: 'resources.config.validate.response';
  requestId: string;
  ok: true;
  payload: ResourceConfigurationValidation;
};

export type McpSetEnabledResponseMessage = {
  type: 'mcp.setEnabled.response';
  requestId: string;
  ok: true;
  payload: {
    server: ComposerMcpServerSummary;
  };
};

export type WorkspaceResourcesSearchResponseMessage = {
  type: 'workspace.resources.search.response';
  requestId: string;
  ok: true;
  payload: {
    query: string;
    resources: WorkspaceResourceSummary[];
  };
};

export type WorkspaceResourcesResolveResponseMessage = {
  type: 'workspace.resources.resolve.response';
  requestId: string;
  ok: true;
  payload: {
    resources: WorkspaceResourceSummary[];
  };
};
