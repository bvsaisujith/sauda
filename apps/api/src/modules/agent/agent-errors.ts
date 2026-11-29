export type AgentErrorCode =
  | 'proposal-not-found'
  | 'proposal-unavailable'
  | 'proposal-expired'
  | 'proposal-cancelled'
  | 'proposal-failed'
  | 'proposal-committed'
  | 'preview-stale'
  | 'item-not-found'
  | 'item-ambiguous'
  | 'unit-mismatch'
  | 'invalid-price'
  | 'unknown-tool'
  | 'one-at-a-time'
  | 'not-understood'
  | 'rate-limited'
  | 'agent-unavailable';

const STATUS: Record<AgentErrorCode, number> = {
  'proposal-not-found': 404,
  'proposal-unavailable': 409,
  'proposal-expired': 410,
  'proposal-cancelled': 409,
  'proposal-failed': 409,
  'proposal-committed': 409,
  'preview-stale': 409,
  'item-not-found': 404,
  'item-ambiguous': 409,
  'unit-mismatch': 409,
  'invalid-price': 400,
  'unknown-tool': 422,
  'one-at-a-time': 422,
  'not-understood': 422,
  'rate-limited': 429,
  'agent-unavailable': 503,
};

export class AgentError extends Error {
  readonly code: AgentErrorCode;
  readonly status: number;
  readonly retryAfterSeconds: number | undefined;

  constructor(code: AgentErrorCode, message: string, retryAfterSeconds?: number) {
    super(message);
    this.name = 'AgentError';
    this.code = code;
    this.status = STATUS[code];
    this.retryAfterSeconds = retryAfterSeconds;
  }
}