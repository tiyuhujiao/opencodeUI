export type ResourceConfigurationKind = 'agents' | 'skills' | 'mcp';

export type ResourceConfigurationScope = 'workspace' | 'global' | 'other';

export type ResourceDefinitionKind = 'agent' | 'skill' | 'config';

export type ResourceAgentMode = 'primary' | 'subagent' | 'all';

export type ResourceConfigurationSource = {
  id: string;
  kind: ResourceDefinitionKind;
  scope: ResourceConfigurationScope;
  name: string;
  path?: string;
  exists: boolean;
};

export type ResourceConfigurationSnapshot = {
  sources: ResourceConfigurationSource[];
  workspaceAvailable: boolean;
  canCreate: boolean;
  truncated: boolean;
  errors: string[];
};

export type ResourceConfigurationDiagnostic = {
  line: number;
  column: number;
  message: string;
};

export type ResourceConfigurationValidation = {
  sourceId: string;
  path: string;
  dirty: boolean;
  diagnostics: ResourceConfigurationDiagnostic[];
};
