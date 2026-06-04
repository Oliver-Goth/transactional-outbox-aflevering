import type { FreshdeskTicketPayload } from "../outbox/events.ts";
import type {
  EmailClient,
  FreshdeskClient,
  OutboxLogger,
  SendLeadEmailInput,
} from "../outbox/handlers/types.ts";

export class MockFreshdeskClient implements FreshdeskClient {
  readonly calls: FreshdeskTicketPayload[] = [];
  private nextId = 10_000;
  private failNext = false;

  failNextCall(): void {
    this.failNext = true;
  }

  async createTicket(ticket: FreshdeskTicketPayload): Promise<{ id: number }> {
    this.calls.push(ticket);

    if (this.failNext) {
      this.failNext = false;
      throw new Error("Mock Freshdesk timeout");
    }

    return { id: this.nextId++ };
  }
}

export class MockEmailClient implements EmailClient {
  readonly calls: SendLeadEmailInput[] = [];
  private failNext = false;

  failNextCall(): void {
    this.failNext = true;
  }

  async sendLeadEmail(input: SendLeadEmailInput): Promise<void> {
    this.calls.push(input);

    if (this.failNext) {
      this.failNext = false;
      throw new Error("Mock SMTP timeout");
    }
  }
}

export const consoleOutboxLogger: OutboxLogger = {
  info(event, data) {
    console.log(`[info] ${event}`, data ?? {});
  },
  warn(event, data) {
    console.warn(`[warn] ${event}`, data ?? {});
  },
  error(event, data) {
    console.error(`[error] ${event}`, data ?? {});
  },
};
