# Filoversigt

Denne fil beskriver hvilke filer i afleveringsudtrækket der er en del af selve transactional outbox-implementeringen, og hvilke filer der kun findes som mock/support for at kunne demonstrere løsningen uden resten af Dialog Intelligens-kodebasen.

## Transactional Outbox

Følgende filer udgør den centrale implementation af transactional outbox-mønsteret.

### `src/outbox/events.ts`

Definerer de hændelsestyper, som outboxen kan håndtere:

- `freshdesk.ticket.create`
- `email.lead.send`

Indeholder også payload-typer og idempotency key-funktionen `buildDefaultIdempotencyKey()`.

### `src/outbox/repository.ts`

PostgreSQL-baseret repository for `outbox_events`.

Indeholder blandt andet:

- `insert`
- `claimBatch`
- `markCompleted`
- `markFailed`
- `markDead`
- `retryDeadEvent`
- `findById`
- `listEvents`
- `getStats`

Dette er den del, der implementerer database-semantikken omkring pending/processing/completed/dead og retry/backoff.

### `src/outbox/publisher.ts`

Typed publish-lag, som bruges af forretningslogik til at skrive events til outboxen.

Vigtige metoder:

- `publishFreshdeskTicketCreate`
- `publishLeadEmailSend`
- `publish`

Publisheren genererer idempotency keys og kalder repositoryets `insert`.

### `src/outbox/dispatcher.ts`

Router en claimed outbox-række til den handler, der matcher `event_type`.

Hvis der ikke findes en handler for event-typen, returneres en fatal fejl, så rækken ender som `dead`.

### `src/outbox/poller.ts`

Baggrundsworker, som dræner outboxen.

Flowet er:

```text
claimBatch -> dispatch -> markCompleted / markFailed / markDead
```

Polleren håndterer retries via repositoryets state transitions.

### `src/outbox/handlers/types.ts`

Definerer fælles interfaces for handlers:

- `HandlerResult`
- `HandlerContext`
- `FreshdeskClient`
- `EmailClient`
- `OutboxLogger`
- `OutboxHandler`

### `src/outbox/handlers/freshdesk-ticket-create.ts`

Handler for `freshdesk.ticket.create`.

Kalder en injiceret `FreshdeskClient`, validerer `group_id`, og returnerer enten:

- `ok`
- `transient_error`
- `fatal_error`

### `src/outbox/handlers/email-lead-send.ts`

Handler for `email.lead.send`.

Kalder en injiceret `EmailClient` og returnerer `ok` eller `transient_error`.

### `src/outbox/index.ts`

Samlet export-fil for outbox-modulet.

### `sql/outbox_events.sql`

SQL-skema for den persistente outbox-tabel:

- `outbox_events`
- indeks for pending due events
- indeks for status/admin views
- indeks for aggregate lookup

Dette er den database-del, der gør outboxen persistent.

## Supportfiler

Følgende filer er ikke selve outbox-mønsteret, men nødvendige for at gøre udtrækket selvstændigt og kørbart.

### `src/shared/database.ts`

Minimal database-interface:

- `Queryable`
- `QueryResult`
- `QueryResultRow`

I det oprindelige projekt bruges dette som abstraktion over PostgreSQL `Pool` / `PoolClient`.

## Mock / Demo

Disse filer simulerer resten af Dialog Intelligens-platformen.

De er ikke produktionskode, men gør det muligt at demonstrere outbox-flowet uden hele monorepoet.

### `src/mocks/in-memory-outbox-repository.ts`

In-memory implementation af de samme centrale repository-metoder.

Bruges kun i demoen, så outbox-flowet kan køres uden PostgreSQL.

Den simulerer:

- insert
- claimBatch
- markCompleted
- markFailed
- markDead
- retryDeadEvent
- listEvents
- getStats

### `src/mocks/mock-clients.ts`

Mock-implementeringer af eksterne integrationer:

- `MockFreshdeskClient`
- `MockEmailClient`
- `consoleOutboxLogger`

Disse erstatter rigtige kald til Freshdesk og SMTP.

### `src/demo/support-ticket-flow.ts`

Simulerer den del af applikationen, der normalt ville ligge i chatbot/API-laget.

Den gør tre ting:

1. Gemmer en support submission i en mock business database.
2. Vælger om hændelsen skal sendes som e-mail eller Freshdesk ticket.
3. Publicerer den relevante outbox-event.

Denne fil viser, hvordan outboxen bruges fra almindelig forretningslogik.

### `src/demo/run-demo.ts`

Kørbar demo.

Den viser hele flowet:

```text
support submission -> outbox publish -> poller tick -> mock external call -> completed row
```

Køres med:

```bash
pnpm demo
```

## Projektfiler

### `package.json`

Definerer scripts og dev dependencies for standalone-projektet.

Vigtige scripts:

- `pnpm demo`
- `pnpm check-types`

### `tsconfig.json`

TypeScript-konfiguration for afleveringsudtrækket.

### `.gitignore`

Ignorerer blandt andet:

- `node_modules/`
- `.env`
- logfiler

### `README.md`

Overordnet forklaring af projektet, arkitekturen og hvordan demoen køres.

## Kort opsummering

Hvis man kun vil pege på selve transactional outbox-implementationen, er det disse filer:

```text
src/outbox/
sql/outbox_events.sql
src/shared/database.ts
```

Hvis man vil demonstrere løsningen uden resten af Dialog Intelligens, bruges også:

```text
src/mocks/
src/demo/
```
