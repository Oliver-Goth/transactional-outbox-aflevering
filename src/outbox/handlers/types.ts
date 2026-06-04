import type { OutboxEventRow } from "../repository.ts";
import type {
  FreshdeskTicketPayload,
  LeadEmailAttachment,
  OutboxEventType,
} from "../events.ts";

export type HandlerResult = HandlerSuccess | HandlerTransientError | HandlerFatalError;

export interface HandlerSuccess {
  kind: "ok";
  result?: Record<string, unknown>;
}

export interface HandlerTransientError {
  kind: "transient_error";
  message: string;
}

export interface HandlerFatalError {
  kind: "fatal_error";
  message: string;
}

export interface HandlerContext {
  freshdesk: FreshdeskClient;
  email: EmailClient;
  logger: OutboxLogger;
}

export interface FreshdeskClient {
  createTicket(ticket: FreshdeskTicketPayload): Promise<{ id: number | string }>;
}

export interface EmailClient {
  sendLeadEmail(input: SendLeadEmailInput): Promise<void>;
}

export interface SendLeadEmailInput {
  userId: string;
  leadMail: string;
  subject: string;
  message: string;
  replyTo: string;
  attachments?: ReadonlyArray<LeadEmailAttachment>;
}

export interface OutboxLogger {
  info(event: string, data?: Record<string, unknown>): void;
  warn(event: string, data?: Record<string, unknown>): void;
  error(event: string, data?: Record<string, unknown>): void;
}

export interface OutboxHandler {
  readonly eventType: OutboxEventType;
  handle(event: OutboxEventRow, ctx: HandlerContext): Promise<HandlerResult>;
}

export const silentOutboxLogger: OutboxLogger = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};
