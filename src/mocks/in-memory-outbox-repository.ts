import type {
  InsertOutboxEventInput,
  ListOutboxEventsInput,
  OutboxEventRow,
  OutboxStats,
  OutboxStatus,
} from "../outbox/repository.ts";
import type { OutboxPollerRepository } from "../outbox/poller.ts";

const VALID_STATUSES: readonly OutboxStatus[] = [
  "pending",
  "processing",
  "completed",
  "failed",
  "dead",
];

function cloneRow(row: OutboxEventRow): OutboxEventRow {
  return {
    ...row,
    payload: { ...row.payload },
    metadata: { ...row.metadata },
    result: row.result ? { ...row.result } : null,
    next_attempt_at: new Date(row.next_attempt_at),
    created_at: new Date(row.created_at),
    processed_at: row.processed_at ? new Date(row.processed_at) : null,
  };
}

function normalizeStatusFilter(
  status: ListOutboxEventsInput["status"],
): OutboxStatus[] | null {
  if (status === undefined) return null;
  const values = Array.isArray(status) ? status : [status];
  for (const value of values) {
    if (!VALID_STATUSES.includes(value)) {
      throw new Error(`Invalid outbox status: ${String(value)}`);
    }
  }
  return Array.from(new Set(values));
}

export class InMemoryOutboxRepository implements OutboxPollerRepository {
  private nextId = 1;
  private rows: OutboxEventRow[] = [];

  async insert(input: InsertOutboxEventInput): Promise<OutboxEventRow | null> {
    if (
      input.idempotencyKey &&
      this.rows.some((row) => row.idempotency_key === input.idempotencyKey)
    ) {
      return null;
    }

    const now = new Date();
    const row: OutboxEventRow = {
      id: this.nextId++,
      event_type: input.eventType,
      aggregate_type: input.aggregateType,
      aggregate_id: input.aggregateId,
      payload: input.payload,
      metadata: input.metadata ?? {},
      status: "pending",
      attempts: 0,
      max_attempts: input.maxAttempts ?? 5,
      next_attempt_at: now,
      last_error: null,
      result: null,
      created_at: now,
      processed_at: null,
      idempotency_key: input.idempotencyKey ?? null,
    };

    this.rows.push(row);
    return cloneRow(row);
  }

  async claimBatch(limit: number): Promise<OutboxEventRow[]> {
    if (!Number.isInteger(limit) || limit <= 0) {
      throw new Error(`claimBatch limit must be a positive integer, got ${limit}`);
    }

    const now = Date.now();
    const due = this.rows
      .filter((row) => row.status === "pending" && row.next_attempt_at.getTime() <= now)
      .sort((left, right) => {
        const timeDiff = left.next_attempt_at.getTime() - right.next_attempt_at.getTime();
        return timeDiff !== 0 ? timeDiff : left.id - right.id;
      })
      .slice(0, limit);

    for (const row of due) {
      row.status = "processing";
      row.attempts += 1;
    }

    return due.map(cloneRow);
  }

  async markCompleted(
    id: number,
    result?: Record<string, unknown>,
  ): Promise<OutboxEventRow | null> {
    const row = this.rows.find((candidate) => candidate.id === id);
    if (!row) return null;

    row.status = "completed";
    row.processed_at = new Date();
    row.last_error = null;
    row.result = result ?? null;
    return cloneRow(row);
  }

  async markFailed(id: number, errorMessage: string): Promise<OutboxEventRow | null> {
    const row = this.rows.find((candidate) => candidate.id === id);
    if (!row) return null;

    row.last_error = errorMessage;
    if (row.attempts >= row.max_attempts) {
      row.status = "dead";
      row.processed_at = new Date();
    } else {
      row.status = "pending";
      const backoffMinutes = Math.min(2 ** row.attempts, 60);
      row.next_attempt_at = new Date(Date.now() + backoffMinutes * 60_000);
    }
    return cloneRow(row);
  }

  async markDead(id: number, errorMessage: string): Promise<OutboxEventRow | null> {
    const row = this.rows.find((candidate) => candidate.id === id);
    if (!row) return null;

    row.status = "dead";
    row.last_error = errorMessage;
    row.processed_at = new Date();
    return cloneRow(row);
  }

  async retryDeadEvent(id: number): Promise<OutboxEventRow | null> {
    const row = this.rows.find((candidate) => candidate.id === id && candidate.status === "dead");
    if (!row) return null;

    row.status = "pending";
    row.attempts = 0;
    row.next_attempt_at = new Date();
    row.last_error = null;
    row.processed_at = null;
    return cloneRow(row);
  }

  async findById(id: number): Promise<OutboxEventRow | null> {
    const row = this.rows.find((candidate) => candidate.id === id);
    return row ? cloneRow(row) : null;
  }

  async listEvents(input: ListOutboxEventsInput = {}): Promise<OutboxEventRow[]> {
    const statuses = normalizeStatusFilter(input.status);
    const limit = input.limit ?? 50;
    const offset = Math.max(input.offset ?? 0, 0);

    return this.rows
      .filter((row) => !statuses || statuses.includes(row.status))
      .sort((left, right) => {
        const timeDiff = right.created_at.getTime() - left.created_at.getTime();
        return timeDiff !== 0 ? timeDiff : right.id - left.id;
      })
      .slice(offset, offset + limit)
      .map(cloneRow);
  }

  /**
   * Test-only helper: skip-ahead for any pending rows whose next_attempt_at
   * is in the future, so retry/backoff scenarios can be observed without
   * waiting in real time. Has no equivalent in the production repository.
   */
  fastForwardBackoff(): void {
    const now = new Date();
    for (const row of this.rows) {
      if (row.status === "pending" && row.next_attempt_at.getTime() > now.getTime()) {
        row.next_attempt_at = now;
      }
    }
  }

  async getStats(): Promise<OutboxStats> {
    const stats: OutboxStats = {
      pending: 0,
      processing: 0,
      completed: 0,
      failed: 0,
      dead: 0,
      total: 0,
    };

    for (const row of this.rows) {
      stats[row.status] += 1;
      stats.total += 1;
    }

    return stats;
  }
}
