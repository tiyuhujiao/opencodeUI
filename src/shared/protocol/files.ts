

export type TempfileWriteResponseMessage = {
  type: 'tempfile.write.response';
  requestId: string;
  ok: true;
  payload: {
    filePath: string;
  };
};

export type FileOpenResponseMessage = {
  type: 'file.open.response';
  requestId: string;
  ok: true;
  payload: {
    path: string;
    line?: number;
    column?: number;
  };
};

export type InlineDiffFileStatus = 'pending' | 'stale' | 'unavailable';

export type InlineDiffFileSummary = {
  fileId: string;
  revision: number;
  path: string;
  displayPath: string;
  additions: number;
  deletions: number;
  hunks: number;
  status: InlineDiffFileStatus;
  reason?: string;
};

export type InlineDiffOpenResponseMessage = {
  type: 'inlineDiff.open.response';
  requestId: string;
  ok: true;
  payload: {
    fileId: string;
  };
};

export type InlineDiffResolveResponseMessage = {
  type: 'inlineDiff.resolve.response';
  requestId: string;
  ok: true;
  payload: {
    fileId: string;
    decision: 'accept' | 'reject';
  };
};

export type InlineDiffDismissResponseMessage = {
  type: 'inlineDiff.dismiss.response';
  requestId: string;
  ok: true;
  payload: {
    fileId: string;
  };
};

export type InlineDiffStateMessage = {
  type: 'inlineDiff.state';
  requestId: string;
  ok: true;
  payload: {
    revision: number;
    activeRun: boolean;
    files: InlineDiffFileSummary[];
  };
};
