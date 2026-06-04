import type { OutboxEventType } from "./events.ts";
import type { OutboxEventRow } from "./repository.ts";
import type {
  HandlerContext,
  HandlerResult,
  OutboxHandler,
  OutboxLogger,
} from "./handlers/types.ts";
import { silentOutboxLogger } from "./handlers/types.ts";

export interface OutboxDispatcherOptions {
  context: Omit<HandlerContext, "logger"> & { logger?: OutboxLogger };
}

export class OutboxDispatcher {
  private readonly handlers: Map<OutboxEventType, OutboxHandler>;
  private readonly context: HandlerContext;

  constructor(handlers: ReadonlyArray<OutboxHandler>, options: OutboxDispatcherOptions) {
    this.handlers = new Map();
    for (const handler of handlers) {
      if (this.handlers.has(handler.eventType)) {
        throw new Error(
          `OutboxDispatcher: duplicate handler registered for event_type=${handler.eventType}`,
        );
      }
      this.handlers.set(handler.eventType, handler);
    }

    this.context = {
      freshdesk: options.context.freshdesk,
      email: options.context.email,
      logger: options.context.logger ?? silentOutboxLogger,
    };
  }

  async dispatch(event: OutboxEventRow): Promise<HandlerResult> {
    const handler = this.handlers.get(event.event_type as OutboxEventType);
    if (!handler) {
      const message = `No outbox handler registered for event_type=${event.event_type}`;
      this.context.logger.error("outbox_dispatch_unknown_event_type", {
        event_id: event.id,
        event_type: event.event_type,
      });
      return { kind: "fatal_error", message };
    }

    try {
      return await handler.handle(event, this.context);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.context.logger.error("outbox_dispatch_handler_threw", {
        event_id: event.id,
        event_type: event.event_type,
        error: message,
      });
      return { kind: "transient_error", message };
    }
  }

  registeredEventTypes(): ReadonlyArray<OutboxEventType> {
    return Array.from(this.handlers.keys());
  }
}
