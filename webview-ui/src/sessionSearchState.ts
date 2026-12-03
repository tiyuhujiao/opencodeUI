import type {
  ExtensionResponseMessage,
  SessionSearchHit,
  WebviewErrorMessage
} from '../../src/shared/protocol'

export type SessionSearchState = {
  hits: SessionSearchHit[]
  loading: boolean
}

export const initialSessionSearchState: SessionSearchState = {
  hits: [],
  loading: false
}

export class SessionSearchController {
  private readonly requestIds = new Set<string>()
  private latestRequestId: string | null = null
  private state = initialSessionSearchState

  public constructor(
    private readonly updateState: (state: SessionSearchState) => void
  ) {}

  public start(requestId: string, query: string): void {
    this.requestIds.clear()
    this.latestRequestId = requestId
    this.requestIds.add(requestId)
    this.update({ ...this.state, loading: Boolean(query.trim()) })
  }

  public unavailable(): void {
    this.update({ hits: [], loading: false })
  }

  public receiveResponse(message: ExtensionResponseMessage): boolean {
    if (
      message.type !== 'sessions.search.response'
      || !this.isLatestPendingRequest(message.requestId)
    ) {
      return false
    }

    this.requestIds.delete(message.requestId)
    this.update({ hits: message.payload.hits, loading: false })
    return true
  }

  public receiveError(message: WebviewErrorMessage): boolean {
    if (!this.isLatestPendingRequest(message.requestId)) {
      return false
    }

    this.requestIds.delete(message.requestId)
    this.update({ hits: [], loading: false })
    return true
  }

  public dispose(): void {
    this.requestIds.clear()
    this.latestRequestId = null
  }

  private isLatestPendingRequest(requestId: string): boolean {
    return this.requestIds.has(requestId)
      && this.latestRequestId === requestId
  }

  private update(next: SessionSearchState): void {
    this.state = next
    this.updateState(next)
  }
}
