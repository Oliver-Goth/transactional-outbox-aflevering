import { randomUUID } from "node:crypto";
import type { FreshdeskTicketPayload } from "../outbox/events.ts";
import { OutboxPublisher } from "../outbox/publisher.ts";
import type { InMemoryOutboxRepository } from "../mocks/in-memory-outbox-repository.ts";

export interface SupportTicketSettings {
  chatbotId: string;
  leadEmail: string | null;
  freshdeskGroupId: number | string | null;
  freshdeskSubjectText?: string;
  toHumanMail: boolean;
}

export interface SupportTicketInput {
  chatbotId: string;
  userId: string;
  conversationId: number;
  customerName: string;
  customerEmail: string;
  message: string;
}

export interface StoredSupportTicketSubmission {
  id: string;
  chatbotId: string;
  userId: string;
  conversationId: number;
  customerName: string;
  customerEmail: string;
  message: string;
  createdAt: Date;
}

export class MockBusinessDatabase {
  private submissions: StoredSupportTicketSubmission[] = [];

  async saveSupportTicketSubmission(
    input: SupportTicketInput,
    submissionId: string,
  ): Promise<StoredSupportTicketSubmission> {
    const row: StoredSupportTicketSubmission = {
      id: submissionId,
      chatbotId: input.chatbotId,
      userId: input.userId,
      conversationId: input.conversationId,
      customerName: input.customerName,
      customerEmail: input.customerEmail,
      message: input.message,
      createdAt: new Date(),
    };

    this.submissions.push(row);
    return row;
  }

  listSubmissions(): StoredSupportTicketSubmission[] {
    return this.submissions.map((submission) => ({ ...submission }));
  }
}

export async function submitSupportTicket(
  input: SupportTicketInput,
  settings: SupportTicketSettings,
  businessDb: MockBusinessDatabase,
  outboxRepository: InMemoryOutboxRepository,
): Promise<{ submissionId: string }> {
  const submissionId = `sub_${randomUUID()}`;
  await businessDb.saveSupportTicketSubmission(input, submissionId);

  const publisher = new OutboxPublisher(outboxRepository);

  if (shouldSendSupportTicketAsEmail(settings)) {
    if (!settings.leadEmail) {
      throw new Error("Email fallback requires leadEmail in chatbot settings");
    }

    await publisher.publishLeadEmailSend({
      chatbotId: input.chatbotId,
      userId: input.userId,
      conversationId: input.conversationId,
      submissionId,
      leadMail: settings.leadEmail,
      subject: settings.freshdeskSubjectText ?? "Support request from chatbot",
      message: buildSupportTicketEmailMessage(input),
      replyTo: input.customerEmail,
    });
  } else {
    await publisher.publishFreshdeskTicketCreate({
      chatbotId: input.chatbotId,
      userId: input.userId,
      conversationId: input.conversationId,
      submissionId,
      ticket: buildFreshdeskTicket(input, settings),
    });
  }

  return { submissionId };
}

function shouldSendSupportTicketAsEmail(settings: SupportTicketSettings): boolean {
  return settings.toHumanMail || !hasValidFreshdeskGroupId(settings.freshdeskGroupId);
}

function hasValidFreshdeskGroupId(groupId: number | string | null | undefined): boolean {
  if (typeof groupId === "number") return Number.isFinite(groupId);
  if (typeof groupId === "string") {
    const trimmed = groupId.trim();
    return trimmed.length > 0 && trimmed !== "null" && trimmed !== "undefined";
  }
  return false;
}

function buildSupportTicketEmailMessage(input: SupportTicketInput): string {
  return [
    "<strong>CUSTOMER INQUIRY VIA CHATBOT</strong>",
    "<br><br>",
    `<strong>Name:</strong> ${escapeHtml(input.customerName)}<br>`,
    `<strong>Email:</strong> ${escapeHtml(input.customerEmail)}<br>`,
    `<strong>Message:</strong> ${escapeHtml(input.message)}`,
  ].join("");
}

function buildFreshdeskTicket(
  input: SupportTicketInput,
  settings: SupportTicketSettings,
): FreshdeskTicketPayload {
  return {
    subject: settings.freshdeskSubjectText ?? "Support request from chatbot",
    description: input.message,
    email: input.customerEmail,
    name: input.customerName,
    priority: 1,
    status: 2,
    type: "Chatbot",
    ...(settings.freshdeskGroupId !== null ? { group_id: settings.freshdeskGroupId } : {}),
  };
}

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
