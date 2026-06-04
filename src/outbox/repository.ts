import type { Queryable, QueryResultRow } from "../shared/database.ts";

export type OutboxStatus = "pending" | "processing" | "completed" | "failed" | "dead";

export interface OutboxEventRow extends QueryResultRow {
  id: number;
  event_type: string;
  aggregate_type: string;
  aggregate_id: string;
  payload: Record<string, unknown>;
  metadata: Record<string, unknown>;
  status: OutboxStatus;
  attempts: number;
  max_attempts: number;
  next_attempt_at: Date;
  last_error: string | null;
  result: Record<string, unknown> | null;
  created_at: Date;
  processed_at: Date | null;
  idempotency_key: string | null;
}

export interface InsertOutboxEventInput {
  eventType: string;
  aggregateType: string;
  aggregateId: string;
  payload: Record<string, unknown>;
  metadata?: Record<string, unknown>;
  maxAttempts?: number;
  idempotencyKey?: string;
}

export interface OutboxStats {
  pending: number;
  processing: number;
  completed: number;
  failed: number;
  dead: number;
  total: number;
}

export interface ListOutboxEventsInput {
  status?: OutboxStatus | readonly OutboxStatus[];
  limit?: number;
  offset?: number;
}

const DEFAULT_LIST_LIMIT = 50;
const MAX_LIST_LIMIT = 500;

const ALL_COLUMNS = `
  id,
  event_type,
  aggregate_type,
  aggregate_id,
  payload,
  metadata,
  status,
  attempts,
  max_attempts,
  next_attempt_at,
  last_error,
  result,
  created_at,
  processed_at,
  idempotency_key
`;

function normalizeNumericId(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }

  if (typeof value === "string" && /^\d+$/.test(value)) {
    return Number(value);
  }

  throw new Error(`outbox_events row id is invalid: ${String(value)}`);
}

function normalizeRow(row: OutboxEventRow): OutboxEventRow {
  return {
    ...row,
    id: normalizeNumericId(row.id),
    attempts: Number(row.attempts),
    max_attempts: Number(row.max_attempts),
  };
}

const VALID_STATUS_VALUES: readonly OutboxStatus[] = [
  "pending",
  "processing",
  "completed",
  "failed",
  "dead",
];

function isOutboxStatus(value: unknown): value is OutboxStatus {
  return typeof value === "string" && (VALID_STATUS_VALUES as readonly string[]).includes(value);
}

function normalizeStatusFilter(
  value: OutboxStatus | readonly OutboxStatus[] | undefined,
): OutboxStatus[] | null {
  if (value === undefined) {
    return null;
  }

  const candidates = Array.isArray(value) ? value : [value as OutboxStatus];
  const deduped = Array.from(new Set(candidates));

  for (const candidate of deduped) {
    if (!isOutboxStatus(candidate)) {
      throw new Error(`listEvents received invalid status: ${String(candidate)}`);
    }
  }

  return deduped;
}

export class OutboxRepository {
  private readonly db: Queryable;

  constructor(db: Queryable) {
    this.db = db;
  }

  async insert(input: InsertOutboxEventInput): Promise<OutboxEventRow | null> {
    const result = await this.db.query<OutboxEventRow>(
      `INSERT INTO outbox_events (
         event_type,
         aggregate_type,
         aggregate_id,
         payload,
         metadata,
         max_attempts,
         idempotency_key
       ) VALUES (
         $1, $2, $3, $4::jsonb, $5::jsonb, COALESCE($6, 5), $7
       )
       ON CONFLICT (idempotency_key) DO NOTHING
       RETURNING ${ALL_COLUMNS}`,
      [
        input.eventType,
        input.aggregateType,
        input.aggregateId,
        JSON.stringify(input.payload),
        JSON.stringify(input.metadata ?? {}),
        input.maxAttempts ?? null,
        input.idempotencyKey ?? null,
      ],
    );

    const row = result.rows[0];
    return row ? normalizeRow(row) : null;
  }

  async claimBatch(limit: number): Promise<OutboxEventRow[]> {
    if (!Number.isInteger(limit) || limit <= 0) {
      throw new Error(`claimBatch limit must be a positive integer, got ${limit}`);
    }

    const result = await this.db.query<OutboxEventRow>(
      `WITH claimed AS (
         SELECT id
         FROM outbox_events
         WHERE status = 'pending'
           AND next_attempt_at <= NOW()
         ORDER BY next_attempt_at ASC, id ASC
         LIMIT $1
         FOR UPDATE SKIP LOCKED
       )
       UPDATE outbox_events e
       SET status = 'processing',
           attempts = e.attempts + 1
       FROM claimed
       WHERE e.id = claimed.id
       RETURNING e.*`,
      [limit],
    );

    return result.rows.map(normalizeRow);
  }

  async markCompleted(
    id: number,
    result?: Record<string, unknown>,
  ): Promise<OutboxEventRow | null> {
    const queryResult = await this.db.query<OutboxEventRow>(
      `UPDATE outbox_events
       SET status = 'completed',
           processed_at = NOW(),
           last_error = NULL,
           result = $2::jsonb
       WHERE id = $1
       RETURNING ${ALL_COLUMNS}`,
      [id, result ? JSON.stringify(result) : null],
    );

    const row = queryResult.rows[0];
    return row ? normalizeRow(row) : null;
  }

  async markFailed(id: number, errorMessage: string): Promise<OutboxEventRow | null> {
    const result = await this.db.query<OutboxEventRow>(
      `UPDATE outbox_events
       SET status = CASE
                      WHEN attempts >= max_attempts THEN 'dead'
                      ELSE 'pending'
                    END,
           next_attempt_at = NOW() + LEAST(
             POWER(2, attempts) * INTERVAL '1 minute',
             INTERVAL '1 hour'
           ),
           last_error = $2,
           processed_at = CASE
                            WHEN attempts >= max_attempts THEN NOW()
                            ELSE processed_at
                          END
       WHERE id = $1
       RETURNING ${ALL_COLUMNS}`,
      [id, errorMessage],
    );

    const row = result.rows[0];
    return row ? normalizeRow(row) : null;
  }

  async markDead(id: number, errorMessage: string): Promise<OutboxEventRow | null> {
    const result = await this.db.query<OutboxEventRow>(
      `UPDATE outbox_events
       SET status = 'dead',
           last_error = $2,
           processed_at = NOW()
       WHERE id = $1
       RETURNING ${ALL_COLUMNS}`,
      [id, errorMessage],
    );

    const row = result.rows[0];
    return row ? normalizeRow(row) : null;
  }

  async retryDeadEvent(id: number): Promise<OutboxEventRow | null> {
    const result = await this.db.query<OutboxEventRow>(
      `UPDATE outbox_events
       SET status = 'pending',
           attempts = 0,
           next_attempt_at = NOW(),
           last_error = NULL,
           processed_at = NULL
       WHERE id = $1 AND status = 'dead'
       RETURNING ${ALL_COLUMNS}`,
      [id],
    );

    const row = result.rows[0];
    return row ? normalizeRow(row) : null;
  }

  async findById(id: number): Promise<OutboxEventRow | null> {
    const result = await this.db.query<OutboxEventRow>(
      `SELECT ${ALL_COLUMNS}
       FROM outbox_events
       WHERE id = $1`,
      [id],
    );

    const row = result.rows[0];
    return row ? normalizeRow(row) : null;
  }

  async listEvents(input: ListOutboxEventsInput = {}): Promise<OutboxEventRow[]> {
    const requestedLimit = input.limit ?? DEFAULT_LIST_LIMIT;
    if (!Number.isInteger(requestedLimit) || requestedLimit < 1) {
      throw new Error(`listEvents limit must be a positive integer, got ${requestedLimit}`);
    }
    const limit = Math.min(requestedLimit, MAX_LIST_LIMIT);

    const requestedOffset = input.offset ?? 0;
    if (!Number.isInteger(requestedOffset)) {
      throw new Error(`listEvents offset must be an integer, got ${requestedOffset}`);
    }
    const offset = Math.max(requestedOffset, 0);

    const statuses = normalizeStatusFilter(input.status);

    const params: unknown[] = [];
    let whereClause = "";
    if (statuses && statuses.length > 0) {
      params.push(statuses);
      whereClause = `WHERE status = ANY($${params.length}::text[])`;
    }

    params.push(limit);
    const limitPlaceholder = `$${params.length}`;
    params.push(offset);
    const offsetPlaceholder = `$${params.length}`;

    const result = await this.db.query<OutboxEventRow>(
      `SELECT ${ALL_COLUMNS}
       FROM outbox_events
       ${whereClause}
       ORDER BY created_at DESC, id DESC
       LIMIT ${limitPlaceholder} OFFSET ${offsetPlaceholder}`,
      params,
    );

    return result.rows.map(normalizeRow);
  }

  async getStats(): Promise<OutboxStats> {
    interface StatsRow extends QueryResultRow {
      status: OutboxStatus;
      count: string | number;
    }

    const result = await this.db.query<StatsRow>(
      `SELECT status, COUNT(*) AS count
       FROM outbox_events
       GROUP BY status`,
    );

    const stats: OutboxStats = {
      pending: 0,
      processing: 0,
      completed: 0,
      failed: 0,
      dead: 0,
      total: 0,
    };

    for (const row of result.rows) {
      const count = typeof row.count === "string" ? Number(row.count) : row.count;
      stats[row.status] = count;
      stats.total += count;
    }

    return stats;
  }
}
