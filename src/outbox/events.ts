export interface FreshdeskTicketCreateEvent {
  eventType: "freshdesk.ticket.create";
  aggregateType: "support_ticket";
  aggregateId: string;
  payload: FreshdeskTicketCreatePayload;
  metadata?: Record<string, unknown>;
}

export interface FreshdeskTicketCreatePayload {
  chatbotId: string;
  userId: string;
  conversationId: number;
  ticket: FreshdeskTicketPayload;
}

export interface FreshdeskTicketPayload {
  subject: string;
  description: string;
  email: string;
  name: string;
  priority: number;
  status: number;
  type: string;
  group_id?: number | string;
  product_id?: number | string;
  custom_fields?: Record<string, unknown>;
  attachments?: ReadonlyArray<FreshdeskTicketAttachment>;
}

export interface FreshdeskTicketAttachment {
  name: string;
  mime: string;
  content: string;
}

export interface LeadEmailSendEvent {
  eventType: "email.lead.send";
  aggregateType: "support_ticket";
  aggregateId: string;
  payload: LeadEmailSendPayload;
  metadata?: Record<string, unknown>;
}

export interface LeadEmailSendPayload {
  chatbotId: string;
  userId: string;
  conversationId: number;
  leadMail: string;
  subject: string;
  message: string;
  replyTo: string;
  attachments?: ReadonlyArray<LeadEmailAttachment>;
}

export interface LeadEmailAttachment {
  filename: string;
  mime_type: string;
  data_base64: string;
}

export type OutboxEvent = FreshdeskTicketCreateEvent | LeadEmailSendEvent;

export type OutboxEventType = OutboxEvent["eventType"];

export function buildDefaultIdempotencyKey(event: OutboxEvent): string {
  const conversationId = event.payload.conversationId;
  return `${event.eventType}:${conversationId}:${event.aggregateId}`;
}
