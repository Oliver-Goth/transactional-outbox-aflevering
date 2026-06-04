import { OutboxDispatcher } from "../outbox/dispatcher.ts";
import { LeadEmailSendHandler } from "../outbox/handlers/email-lead-send.ts";
import { FreshdeskTicketCreateHandler } from "../outbox/handlers/freshdesk-ticket-create.ts";
import { OutboxPoller } from "../outbox/poller.ts";
import { InMemoryOutboxRepository } from "../mocks/in-memory-outbox-repository.ts";
import {
  MockEmailClient,
  MockFreshdeskClient,
  consoleOutboxLogger,
} from "../mocks/mock-clients.ts";
import {
  MockBusinessDatabase,
  submitSupportTicket,
  type SupportTicketSettings,
} from "./support-ticket-flow.ts";

async function main(): Promise<void> {
  const businessDb = new MockBusinessDatabase();
  const outboxRepository = new InMemoryOutboxRepository();
  const email = new MockEmailClient();
  const freshdesk = new MockFreshdeskClient();

  const dispatcher = new OutboxDispatcher(
    [new FreshdeskTicketCreateHandler(), new LeadEmailSendHandler()],
    {
      context: {
        freshdesk,
        email,
        logger: consoleOutboxLogger,
      },
    },
  );

  const poller = new OutboxPoller({
    repository: outboxRepository,
    dispatcher,
    batchSize: 10,
    logger: consoleOutboxLogger,
  });

  const emailSettings: SupportTicketSettings = {
    chatbotId: "shop-bot",
    leadEmail: "support@example.com",
    freshdeskGroupId: null,
    toHumanMail: true,
  };

  const freshdeskSettings: SupportTicketSettings = {
    chatbotId: "shop-bot",
    leadEmail: "support@example.com",
    freshdeskGroupId: 123,
    freshdeskSubjectText: "Support request",
    toHumanMail: false,
  };

  await submitSupportTicket(
    {
      chatbotId: "shop-bot",
      userId: "visitor-1",
      conversationId: 1,
      customerName: "Jane Doe",
      customerEmail: "jane@example.com",
      message: "Please contact me about my order.",
    },
    emailSettings,
    businessDb,
    outboxRepository,
  );

  await submitSupportTicket(
    {
      chatbotId: "shop-bot",
      userId: "visitor-2",
      conversationId: 2,
      customerName: "John Doe",
      customerEmail: "john@example.com",
      message: "My package arrived damaged.",
    },
    freshdeskSettings,
    businessDb,
    outboxRepository,
  );

  console.log("\nBusiness submissions:");
  console.table(businessDb.listSubmissions());

  console.log("\nOutbox before poller tick:");
  console.table(await outboxRepository.listEvents());

  const tick = await poller.tick();
  console.log("\nPoller result:");
  console.table([tick]);

  console.log("\nOutbox after poller tick:");
  console.table(await outboxRepository.listEvents());

  console.log("\nMock external calls:");
  console.log({
    emailsSent: email.calls.length,
    freshdeskTicketsCreated: freshdesk.calls.length,
  });
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
