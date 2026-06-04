import { OutboxDispatcher } from "../outbox/dispatcher.ts";
import { LeadEmailSendHandler } from "../outbox/handlers/email-lead-send.ts";
import { FreshdeskTicketCreateHandler } from "../outbox/handlers/freshdesk-ticket-create.ts";
import { OutboxPoller } from "../outbox/poller.ts";
import { OutboxPublisher } from "../outbox/publisher.ts";
import { InMemoryOutboxRepository } from "../mocks/in-memory-outbox-repository.ts";
import {
  MockEmailClient,
  MockFreshdeskClient,
  consoleOutboxLogger,
} from "../mocks/mock-clients.ts";
import type { OutboxEventRow } from "../outbox/repository.ts";

function summarize(rows: OutboxEventRow[]) {
  return rows.map((row) => ({
    id: row.id,
    event_type: row.event_type,
    status: row.status,
    attempts: row.attempts,
    next_attempt_at: row.next_attempt_at.toISOString(),
    last_error: row.last_error,
  }));
}

function header(title: string) {
  console.log(`\n=== ${title} ===`);
}

async function main(): Promise<void> {
  const outbox = new InMemoryOutboxRepository();
  const email = new MockEmailClient();
  const freshdesk = new MockFreshdeskClient();
  const publisher = new OutboxPublisher(outbox);

  const dispatcher = new OutboxDispatcher(
    [new FreshdeskTicketCreateHandler(), new LeadEmailSendHandler()],
    { context: { freshdesk, email, logger: consoleOutboxLogger } },
  );
  const poller = new OutboxPoller({
    repository: outbox,
    dispatcher,
    batchSize: 10,
    logger: consoleOutboxLogger,
  });

  // --- Scenario 1: happy path -----------------------------------------------
  header("Scenario 1: happy path (Freshdesk-ticket lykkes på 1. forsøg)");
  await publisher.publishFreshdeskTicketCreate({
    chatbotId: "shop-bot",
    userId: "visitor-1",
    conversationId: 1,
    submissionId: "sub_happy",
    ticket: {
      subject: "Order question",
      description: "Where is my order?",
      email: "alice@example.com",
      name: "Alice",
      priority: 1,
      status: 2,
      type: "Chatbot",
      group_id: 123,
    },
  });

  // --- Scenario 2: transient fejl, derefter succes --------------------------
  header("Scenario 2: transient fejl → backoff → retry → completed");
  await publisher.publishLeadEmailSend({
    chatbotId: "shop-bot",
    userId: "visitor-2",
    conversationId: 2,
    submissionId: "sub_retry",
    leadMail: "support@example.com",
    subject: "Customer inquiry",
    message: "Please reply to me",
    replyTo: "bob@example.com",
  });
  email.failNextCall(); // første handler-kald kaster, polleren markerer failed→pending

  // --- Scenario 3: fatal fejl (manglende group_id) → dead direkte -----------
  header("Scenario 3: fatal fejl (manglende group_id) → dead uden retry");
  await publisher.publishFreshdeskTicketCreate({
    chatbotId: "shop-bot",
    userId: "visitor-3",
    conversationId: 3,
    submissionId: "sub_fatal",
    ticket: {
      subject: "Broken config",
      description: "...",
      email: "carol@example.com",
      name: "Carol",
      priority: 1,
      status: 2,
      type: "Chatbot",
      // group_id udeladt med vilje → handler returnerer fatal_error
    },
  });

  header("Outbox før første tick");
  console.table(summarize(await outbox.listEvents()));

  // ---- Tick 1: alle 3 events claimes -----------------------------------------
  header("Tick 1");
  console.table([await poller.tick()]);
  console.table(summarize(await outbox.listEvents()));

  // Scenario 2 er nu i 'pending' med next_attempt_at i fremtiden (backoff).
  // I produktionen ville polleren bare claime den igen, når tiden er gået;
  // her spoler vi tiden frem så demoen er øjeblikkelig.
  header("Spoler backoff-tiden frem (simulerer at der er gået X minutter)");
  outbox.fastForwardBackoff();

  // ---- Tick 2: scenario 2 retries og lykkes nu -------------------------------
  header("Tick 2 (efter backoff)");
  console.table([await poller.tick()]);

  header("Outbox endelig tilstand");
  console.table(summarize(await outbox.listEvents()));

  header("Mock-klienter, faktisk leverede side-effekter");
  console.log({
    emailsSent: email.calls.length,
    freshdeskTicketsCreated: freshdesk.calls.length,
  });

  header("Stats");
  console.table([await outbox.getStats()]);

  // ---- Demonstration af admin-retry på dead-row ------------------------------
  header("Admin genoptager den dead-row (scenario 3) — men den vil fejle fatalt igen");
  const deadRows = await outbox.listEvents({ status: "dead" });
  for (const row of deadRows) {
    await outbox.retryDeadEvent(row.id);
  }
  console.table([await poller.tick()]);
  console.table(summarize(await outbox.listEvents()));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
