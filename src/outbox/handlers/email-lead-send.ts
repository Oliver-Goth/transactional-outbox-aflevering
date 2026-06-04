import type { LeadEmailSendPayload } from "../events.ts";
import type { OutboxEventRow } from "../repository.ts";
import type { HandlerContext, HandlerResult, OutboxHandler } from "./types.ts";

export class LeadEmailSendHandler implements OutboxHandler {
  readonly eventType = "email.lead.send" as const;

  async handle(event: OutboxEventRow, ctx: HandlerContext): Promise<HandlerResult> {
    const payload = event.payload as unknown as LeadEmailSendPayload;

    try {
      await ctx.email.sendLeadEmail({
        userId: payload.userId,
        leadMail: payload.leadMail,
        subject: payload.subject,
        message: payload.message,
        replyTo: payload.replyTo,
        ...(payload.attachments && payload.attachments.length > 0
          ? { attachments: payload.attachments }
          : {}),
      });

      ctx.logger.info("outbox_email_lead_send_completed", {
        event_id: event.id,
        chatbot_id: payload.chatbotId,
        user_id: payload.userId,
        lead_mail: payload.leadMail,
      });
      return { kind: "ok" };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      ctx.logger.warn("outbox_email_lead_send_transient", {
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
