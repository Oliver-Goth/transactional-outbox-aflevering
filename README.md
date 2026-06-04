Jeg brugte AI, til at flytte Transactional Outbox projektet fra det originale repo, til det her, samt at skape mock filer for at det stadig virker. Jeg gjorder dette da jeg ikke vil expose virksomhedens(Dialoge) egentlige prod repo.

# Transactional Outbox - afleveringsudtræk

Dette er et selvstændigt udtræk af transactional outbox-delen fra Dialog Intelligens-projektet.

Formålet er at kunne aflevere og demonstrere løsningen uden at aflevere hele monorepoet. Projektet indeholder derfor:

- den centrale outbox-kode (`repository`, `publisher`, `dispatcher`, `poller`, handlers og event-typer)
- SQL-skemaet for `outbox_events`
- små mock-filer, der simulerer resten af platformen
- en demo, der viser hele flowet uden PostgreSQL eller eksterne API-kald

## Mappestruktur

```text
src/
  outbox/
    events.ts
    repository.ts
    publisher.ts
    dispatcher.ts
    poller.ts
    handlers/
      email-lead-send.ts
      freshdesk-ticket-create.ts
      types.ts
  mocks/
    in-memory-outbox-repository.ts
    mock-clients.ts
  demo/
    support-ticket-flow.ts
    run-demo.ts
  shared/
    database.ts
sql/
  outbox_events.sql
```

## Hvad er ægte outbox-kode?

Disse filer svarer til den produktionsnære løsning:

- `src/outbox/events.ts`
- `src/outbox/repository.ts`
- `src/outbox/publisher.ts`
- `src/outbox/dispatcher.ts`
- `src/outbox/poller.ts`
- `src/outbox/handlers/*`
- `sql/outbox_events.sql`

`repository.ts` er stadig skrevet mod et generisk `Queryable` interface, så den kan bruges med en rigtig PostgreSQL `pg.Pool` eller `PoolClient`.

## Hvad er mock?

Følgende filer erstatter resten af Dialog Intelligens-platformen:

- `MockBusinessDatabase` simulerer den almindelige forretningsdatabase, hvor support-formularen gemmes.
- `InMemoryOutboxRepository` simulerer `outbox_events` uden PostgreSQL, så demoen kan køres lokalt.
- `MockEmailClient` simulerer SMTP/e-mail.
- `MockFreshdeskClient` simulerer Freshdesk API.
- `support-ticket-flow.ts` simulerer den del af chatbotten, der gemmer en support submission og publicerer en outbox-hændelse.

Mock-filerne er kun til demonstration. Det centrale mønster er det samme: business write og outbox publish sker som én logisk operation, og side-effekten leveres bagefter af polleren.

## Kør demoen

Installer dependencies:

```bash
pnpm install
```

Kør demo:

```bash
pnpm demo
```

Demoen gør følgende:

1. Gemmer to mock support submissions.
2. Publicerer én `email.lead.send` event og én `freshdesk.ticket.create` event.
3. Viser outbox-rækker før polleren kører.
4. Kører `OutboxPoller.tick()`.
5. Viser at rækkerne er markeret `completed`.
6. Viser hvor mange mock e-mails og Freshdesk tickets der blev oprettet.

## Kør typecheck

```bash
pnpm check-types
```

## Hvordan dette svarer til problemformuleringen

Løsningen introducerer ikke en ekstern message broker eller ny driftsinfrastruktur. Den bruger PostgreSQL som persistent queue via `outbox_events` og en poller i Node.js-processen.

Den centrale garanti er:

```text
business write + outbox event commit'es sammen
```

Det betyder, at en support submission ikke længere kan gemmes uden at der også findes en persistent outbox-række, som kan leveres eller retries bagefter.

## Kendt begrænsning

Hvis et eksternt kald lykkes, men databaseforbindelsen fejler lige før `markCompleted()` / `markFailed()` / `markDead()`, kan rækken blive stående i `processing`. Det er et kendt edge-case, der kan håndteres med en recovery-rutine, som genopliver forældede `processing`-rækker efter en timeout.

## Kør retry-demoen

For at se hele livscyklussen — inklusive transient fejl, eksponentiel backoff, dead-letter og admin-retry — er der et udvidet demo-script:

```bash
pnpm demo:retry
```

Det kører tre scenarier i samme process:

1. **Happy path:** en `freshdesk.ticket.create` lykkes på første forsøg og ender `completed`.
2. **Transient fejl → retry:** en `email.lead.send` får mock-SMTP til at kaste på første forsøg, så polleren markerer den `failed`. Backoff-tiden spoles frem (via `InMemoryOutboxRepository.fastForwardBackoff()`, som kun findes i mocken), og næste tick claimer den igen og markerer den `completed`.
3. **Fatal fejl → dead:** en `freshdesk.ticket.create` uden `group_id` returnerer `fatal_error` fra handleren og går direkte til `dead` uden at brænde forsøg af. Bagefter demonstreres `retryDeadEvent()`, som admin-API'et bruger til manuel genafspilning.

Outputtet viser tabeller med outbox-tilstanden før og efter hvert tick, så man kan følge `pending → processing → completed | dead`-overgangene direkte i terminalen.
