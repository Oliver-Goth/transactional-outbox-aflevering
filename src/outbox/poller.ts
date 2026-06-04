import type { Queryable } from "../shared/database.ts";
import type { OutboxDispatcher } from "./dispatcher.ts";
import { OutboxRepository, type OutboxEventRow } from "./repository.ts";
import { silentOutboxLogger, type OutboxLogger } from "./handlers/types.ts";

export interface OutboxPollerRepository {
  claimBatch(limit: number): Promise<OutboxEventRow[]>;
  markCompleted(id: number, result?: Record<string, unknown>): Promise<OutboxEventRow | null>;
  markFailed(id: number, errorMessage: string): Promise<OutboxEventRow | null>;
  markDead(id: number, errorMessage: string): Promise<OutboxEventRow | null>;
}

export type OutboxPollerOptions = (
  | {
      database: Queryable;
      repository?: never;
    }
  | {
      repository: OutboxPollerRepository;
      database?: never;
    }
) & {
  dispatcher: OutboxDispatcher;
  batchSize?: number;
  intervalMs?: number;
  logger?: OutboxLogger;
};

export interface TickResult {
  claimed: number;
  completed: number;
  failed: number;
  dead: number;
}

const EMPTY_TICK_RESULT: TickResult = {
  claimed: 0,
  completed: 0,
  failed: 0,
  dead: 0,
};

export class OutboxPoller {
  private readonly repository: OutboxPollerRepository;
  private readonly dispatcher: OutboxDispatcher;
  private readonly batchSize: number;
  private readonly intervalMs: number;
  private readonly logger: OutboxLogger;

  private timer: ReturnType<typeof setInterval> | null = null;
  private currentTick: Promise<TickResult> | null = null;
  private stopRequested = false;

  constructor(options: OutboxPollerOptions) {
    this.repository =
      options.repository ?? new OutboxRepository(options.database as Queryable);
    this.dispatcher = options.dispatcher;
    this.batchSize = options.batchSize ?? 10;
    this.intervalMs = options.intervalMs ?? 1000;
    this.logger = options.logger ?? silentOutboxLogger;
  }

  async tick(): Promise<TickResult> {
    if (this.currentTick) {
      return this.currentTick;
    }

    this.currentTick = this.runTickInternal().finally(() => {
      this.currentTick = null;
    });

    return this.currentTick;
  }

  start(): void {
    if (this.timer || this.stopRequested) {
      return;
    }

    this.logger.info("outbox_poller_started", {
      batch_size: this.batchSize,
      interval_ms: this.intervalMs,
    });

    setTimeout(() => {
      void this.tick().catch((error) => {
        this.logger.error("outbox_poller_tick_unexpected_error", {
          error: error instanceof Error ? error.message : String(error),
        });
      });
    }, 0);

    this.timer = setInterval(() => {
      void this.tick().catch((error) => {
        this.logger.error("outbox_poller_tick_unexpected_error", {
          error: error instanceof Error ? error.message : String(error),
        });
      });
    }, this.intervalMs);

    if (typeof this.timer.unref === "function") {
      this.timer.unref();
    }
  }

  async stop(): Promise<void> {
    this.stopRequested = true;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }

    if (this.currentTick) {
      try {
        await this.currentTick;
      } catch {
      }
    }

    this.logger.info("outbox_poller_stopped");
  }

  private async runTickInternal(): Promise<TickResult> {
    let claimed: OutboxEventRow[];
    try {
      claimed = await this.repository.claimBatch(this.batchSize);
    } catch (error) {
      this.logger.error("outbox_poller_claim_failed", {
        error: error instanceof Error ? error.message : String(error),
      });
      return EMPTY_TICK_RESULT;
    }

    if (claimed.length === 0) {
      return EMPTY_TICK_RESULT;
    }

    const result: TickResult = {
      claimed: claimed.length,
      completed: 0,
      failed: 0,
      dead: 0,
    };

    for (const event of claimed) {
      const handlerResult = await this.dispatcher.dispatch(event);

      try {
        if (handlerResult.kind === "ok") {
          await this.repository.markCompleted(event.id, handlerResult.result);
          result.completed += 1;
        } else if (handlerResult.kind === "transient_error") {
          const updated = await this.repository.markFailed(event.id, handlerResult.message);
          if (updated?.status === "dead") {
            result.dead += 1;
          } else {
            result.failed += 1;
          }
        } else {
          await this.repository.markDead(event.id, handlerResult.message);
          result.dead += 1;
        }
      } catch (error) {
        // The repository call itself failed (DB went away mid-tick).
        // The row is stuck in `processing` and won't be retried by
        // a future `claimBatch` since that filter only sees
        // `pending`. A future "stuck-processing recovery" cron is
        // the canonical fix; for now we surface the error so it's
        // visible in logs.
        this.logger.error("outbox_poller_state_update_failed", {
          event_id: event.id,
          event_type: event.event_type,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    this.logger.info("outbox_poller_tick_completed", {
      claimed: result.claimed,
      completed: result.completed,
      failed: result.failed,
      dead: result.dead,
    });

    return result;
  }
}
