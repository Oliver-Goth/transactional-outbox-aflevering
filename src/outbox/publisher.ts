import type { Queryable } from "../shared/database.ts";
import {
  OutboxRepository,
  type InsertOutboxEventInput,
  type OutboxEventRow,
} from "./repository.ts";
import {
  buildDefaultIdempotencyKey,
  type FreshdeskTicketAttachment,
  type FreshdeskTicketPayload,
  type LeadEmailAttachment,
  type OutboxEvent,
} from "./events.ts";

export interface PublishOptions {
  idempotencyKey?: string | null;
  maxAttempts?: number;
  metadata?: Record<string, unknown>;
}

export class OutboxPublisher {
  private readonly repository: Pick<OutboxRepository, "insert">;

  constructor(repository: Pick<OutboxRepository, "insert">) {
    this.repository = repository;
  }

  async publish(event: OutboxEvent, options: PublishOptions = {}): Promise<OutboxEventRow | null> {
    const idempotencyKey = resolveIdempotencyKey(event, options);
    const metadata = mergeMetadata(event.metadata, options.metadata);

    const input: InsertOutboxEventInput = {
      eventType: event.eventType,
      aggregateType: event.aggregateType,
      aggregateId: event.aggregateId,
      payload: event.payload as unknown as Record<string, unknown>,
      ...(metadata !== undefined ? { metadata } : {}),
      ...(typeof options.maxAttempts === "number" ? { maxAttempts: options.maxAttempts } : {}),
      ...(idempotencyKey !== undefined ? { idempotencyKey } : {}),
    };

    return this.repository.insert(input);
  }

  async publishFreshdeskTicketCreate(
    input: PublishFreshdeskTicketCreateInput,
    options: PublishOptions = {},
  ): Promise<OutboxEventRow | null> {
    return this.publish(
      {
        eventType: "freshdesk.ticket.create",
        aggregateType: "support_ticket",
        aggregateId: input.submissionId,
        payload: {
          chatbotId: input.chatbotId,
          userId: input.userId,
          conversationId: input.conversationId,
          ticket: input.ticket,
        },
      },
      options,
    );
  }

  async publishLeadEmailSend(
    input: PublishLeadEmailSendInput,
    options: PublishOptions = {},
  ): Promise<OutboxEventRow | null> {
    return this.publish(
      {
        eventType: "email.lead.send",
        aggregateType: "support_ticket",
        aggregateId: input.submissionId,
        payload: {
          chatbotId: input.chatbotId,
          userId: input.userId,
          conversationId: input.conversationId,
          leadMail: input.leadMail,
          subject: input.subject,
          message: input.message,
          replyTo: input.replyTo,
          ...(input.attachments && input.attachments.length > 0
            ? { attachments: input.attachments }
            : {}),
        },
      },
      options,
    );
  }
}

export interface PublishFreshdeskTicketCreateInput {
  chatbotId: string;
  userId: string;
  conversationId: number;
  submissionId: string;
  ticket: FreshdeskTicketPayload;
}

export interface PublishLeadEmailSendInput {
  chatbotId: string;
  userId: string;
  conversationId: number;
  submissionId: string;
  leadMail: string;
  subject: string;
  message: string;
  replyTo: string;
  attachments?: ReadonlyArray<LeadEmailAttachment>;
}

export type { FreshdeskTicketAttachment, LeadEmailAttachment };

export function createOutboxPublisher(db: Queryable): OutboxPublisher {
  return new OutboxPublisher(new OutboxRepository(db));
}

function resolveIdempotencyKey(event: OutboxEvent, options: PublishOptions): string | undefined {
  if (options.idempotencyKey === null) {
    return undefined;
  }

  if (typeof options.idempotencyKey === "string" && options.idempotencyKey.length > 0) {
    return options.idempotencyKey;
  }

  return buildDefaultIdempotencyKey(event);
}

function mergeMetadata(
  base: Record<string, unknown> | undefined,
  override: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  if (!base && !override) {
    return undefined;
  }

  return { ...(base ?? {}), ...(override ?? {}) };
}
