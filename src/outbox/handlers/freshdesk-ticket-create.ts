import type { FreshdeskTicketCreatePayload } from "../events.ts";
import type { OutboxEventRow } from "../repository.ts";
import type { HandlerContext, HandlerResult, OutboxHandler } from "./types.ts";

function hasValidGroupId(groupId: number | string | undefined): boolean {
  if (typeof groupId === "number") {
    return Number.isFinite(groupId);
  }

  if (typeof groupId === "string") {
    const trimmed = groupId.trim();
    return trimmed.length > 0 && trimmed !== "null" && trimmed !== "undefined";
  }

  return false;
}

export class FreshdeskTicketCreateHandler implements OutboxHandler {
  readonly eventType = "freshdesk.ticket.create" as const;

  async handle(event: OutboxEventRow, ctx: HandlerContext): Promise<HandlerResult> {
    const payload = event.payload as unknown as FreshdeskTicketCreatePayload;
    const ticket = payload.ticket;

    if (!hasValidGroupId(ticket.group_id)) {
      const message = `Freshdesk ticket missing required group_id (received: ${JSON.stringify(ticket.group_id)})`;
      ctx.logger.error("outbox_freshdesk_ticket_create_fatal", {
        event_id: event.id,
        chatbot_id: payload.chatbotId,
        user_id: payload.userId,
        reason: "missing_group_id",
      });
      return { kind: "fatal_error", message };
    }

    try {
      const result = await ctx.freshdesk.createTicket(ticket);
      ctx.logger.info("outbox_freshdesk_ticket_create_completed", {
        event_id: event.id,
        chatbot_id: payload.chatbotId,
        user_id: payload.userId,
        freshdesk_ticket_id: result.id,
      });
      return { kind: "ok", result: { freshdesk_ticket_id: result.id } };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      ctx.logger.warn("outbox_freshdesk_ticket_create_transient", {
        event_id: event.id,
        chatbot_id: payload.chatbotId,
        user_id: payload.userId,
        attempt: event.attempts,
        error: message,
      });
      return { kind: "transient_error", message };
    }
  }
}
