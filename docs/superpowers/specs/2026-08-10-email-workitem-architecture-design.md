# Stemlyn Email → Work Item Architecture — Design Specification

Status: **DRAFT — awaiting review.** No code, schema, or migrations have been applied. This document is the deliverable.

Factual note before anything else: this design assumes the target datastore is PostgreSQL, per the task brief. As of writing, **this repository is still on SQLite** (`prisma/schema.prisma` has `provider = "sqlite"`, `.env` points at `file:./prisma/dev.db`). If the Postgres migration landed in a separate session/branch, it has not reached this working directory. This document's Prisma proposal (Section 4) is written *as if* Postgres is the target, since that's the stated direction — but the actual cutover is a separate, already-scoped piece of work, not part of this design.

---

## 1. Architecture Overview

```
CHANNELS
  Gmail / Microsoft 365 / IMAP-SMTP / (future: WhatsApp, Website, Phone)
        │
        ▼
EMAIL CONNECTION LAYER          ← per-tenant, per-mailbox credentials + sync state
        │
        ▼
PROVIDER ADAPTERS                ← GoogleAdapter / MicrosoftAdapter / ImapSmtpAdapter
        │  (each adapter emits the same NormalizedEmail shape)
        ▼
INGESTION                        ← one entry point regardless of adapter
        │
        ▼
DEDUPLICATION                    ← scoped by (tenant, connection, external_message_id)
        │
        ▼
NORMALIZATION                    ← NormalizedEmail → generic Message + EmailMessageMeta
        │
        ▼
CUSTOMER MATCHING                ← resolve/create Customer via CustomerContact
        │
        ▼
THREAD MATCHING                  ← resolve/create Conversation
        │
        ▼
CLASSIFICATION / ROUTING         ← tenant-configured RoutingRule evaluation
        │
        ▼
WORK ITEM                        ← create or attach to existing WorkItem
        │
        ▼
PRIORITY → ASSIGNMENT → SLA START
        │
        ▼
AGENT ACTION ──────────────► RESOLUTION
        │
        │ (no action within threshold)
        ▼
SLA WARNING → ESCALATION (per tenant's EscalationPolicy) → ... → ADMIN
        │
        ▼
ACTIVITY LOG (every transition above is recorded)
```

**Core principle carried through every section below**: the domain layer (WorkItem, Conversation, Message, SLA, Escalation) never contains channel-specific logic. Everything channel-specific is isolated inside a provider adapter or an `*Meta` extension table. A WhatsApp integration added later should require zero changes to WorkItem, SLA, or Escalation code — only a new adapter + a new `WhatsAppMessageMeta` table.

---

## 2. Domain Model

Core entities, grouped by responsibility:

| Group | Entities | Responsibility |
|---|---|---|
| Identity | `Tenant`, `User`, `Department` | who exists in the system (mostly unchanged from today) |
| Customer identity | `Customer`, `CustomerContact` | who the *other party* is, independent of channel |
| Ingress | `EmailConnection`, `Mailbox` | where email comes from and how it's authenticated |
| Conversation | `Conversation`, `Message`, `EmailMessageMeta`, `Attachment` | the actual communication, channel-agnostic at the core |
| Work | `WorkItem` | the unit of accountability — this replaces `EmailEvent` as the business object |
| Control | `SlaPolicy`, `SlaPolicyThreshold`, `SlaInstance` | time-bound obligations |
| Control | `EscalationPolicy`, `EscalationStep`, `EscalationInstance` | what happens when obligations are missed |
| Control | `RoutingRule` | how new work gets classified and assigned |
| Accountability | `Activity` | structured, typed audit trail of everything above |

---

## 3. Entity Relationship Diagram (text)

```
Tenant
 ├── User (existing)
 ├── Department (existing)
 ├── Customer
 │     └── CustomerContact (many per Customer: email, future phone, etc.)
 ├── EmailConnection
 │     └── Mailbox (many per Connection: folders/labels)
 ├── WorkItem
 │     ├── belongs to: Customer, Department, assigned User
 │     ├── Conversation (ONE-TO-MANY — a WorkItem can span channels,
 │     │     e.g. an email thread AND a later WhatsApp thread on the
 │     │     same issue; see Section 2's core principle)
 │     │     └── Message (many)
 │     │           ├── EmailMessageMeta (1:1, present only when channel = EMAIL)
 │     │           └── Attachment (many, channel-agnostic)
 │     ├── SlaInstance (up to 3: ACKNOWLEDGEMENT, FIRST_RESPONSE, RESOLUTION)
 │     ├── EscalationInstance (0 or 1 active)
 │     └── Activity (many — full history)
 ├── SlaPolicy
 │     └── SlaPolicyThreshold (one per metric type)
 ├── EscalationPolicy
 │     └── EscalationStep (ordered, many per policy)
 └── RoutingRule (many, ordered by priority)
```

---

## 4. Prisma Schema Proposal

This is a **structural proposal**, not a literal file to apply. Types are written for PostgreSQL + Prisma 7 (native enums, `Json`/`jsonb`, `@db.Timestamptz` where precision matters).

```prisma
// ── Customer identity ──────────────────────────────────────────────

model Customer {
  id         String   @id @default(uuid())
  tenant_id  String
  name       String?
  created_at DateTime @default(now())
  updated_at DateTime @updatedAt

  tenant      Tenant            @relation(fields: [tenant_id], references: [id], onDelete: Cascade)
  contacts    CustomerContact[]
  work_items  WorkItem[]

  @@index([tenant_id])
  @@map("customers")
}

// Why a separate identifier entity instead of an email field on Customer:
// (1) a person may be reachable via multiple emails (work + personal),
// (2) future channels (phone/WhatsApp) need identifiers too, without
//     schema churn on Customer itself,
// (3) the *matching* step queries identifiers, not customers — keeping
//     that lookup on its own indexed table keeps Customer Matching a
//     single indexed query regardless of how many channels exist.
model CustomerContact {
  id         String   @id @default(uuid())
  tenant_id  String
  customer_id String
  type       ContactType   // EMAIL | PHONE (extend as channels are added)
  value      String        // normalized: lowercased email, E.164 phone, etc.
  verified   Boolean       @default(false)
  created_at DateTime      @default(now())

  tenant   Tenant   @relation(fields: [tenant_id], references: [id], onDelete: Cascade)
  customer Customer @relation(fields: [customer_id], references: [id], onDelete: Cascade)

  @@unique([tenant_id, type, value])   // one identifier maps to exactly one customer per tenant
  @@index([customer_id])
  @@map("customer_contacts")
}

enum ContactType {
  EMAIL
  PHONE
}

// ── Email ingress ──────────────────────────────────────────────────

model EmailConnection {
  id                String   @id @default(uuid())
  tenant_id         String
  email_address     String
  display_name      String?
  provider          EmailProvider   // GOOGLE | MICROSOFT | IMAP_SMTP
  auth_method       AuthMethod      // OAUTH2 | APP_PASSWORD | BASIC
  status            ConnectionStatus @default(PENDING)
  last_synced_at    DateTime?
  last_error        String?
  // Never a raw secret column. See Section 17 (Security) for the
  // credential-storage recommendation.
  credential_ref    String
  sync_config       Json?           // polling interval, label/folder filters, etc.
  created_at        DateTime @default(now())
  updated_at        DateTime @updatedAt

  tenant   Tenant    @relation(fields: [tenant_id], references: [id], onDelete: Cascade)
  mailboxes Mailbox[]

  @@unique([tenant_id, email_address])
  @@index([tenant_id])
  @@map("email_connections")
}

enum EmailProvider { GOOGLE MICROSOFT IMAP_SMTP }
enum AuthMethod    { OAUTH2 APP_PASSWORD BASIC }
enum ConnectionStatus { PENDING CONNECTED ERROR DISCONNECTED }

model Mailbox {
  id             String   @id @default(uuid())
  connection_id  String
  remote_id      String   // folder path or provider label ID
  display_name   String
  sync_enabled   Boolean  @default(true)
  last_synced_at DateTime?

  connection EmailConnection @relation(fields: [connection_id], references: [id], onDelete: Cascade)

  @@unique([connection_id, remote_id])
  @@map("mailboxes")
}

// ── Conversation / Message ─────────────────────────────────────────

model Conversation {
  id                    String   @id @default(uuid())
  tenant_id             String
  work_item_id          String
  channel               Channel        // EMAIL | WHATSAPP | WEBSITE | PHONE | OTHER
  subject               String?        // channel-agnostic slot; populated by email/website forms
  external_thread_key   String?        // e.g. Gmail threadId — see Section 7 (Threading)
  created_at            DateTime @default(now())
  last_message_at       DateTime?

  tenant    Tenant    @relation(fields: [tenant_id], references: [id], onDelete: Cascade)
  work_item WorkItem  @relation(fields: [work_item_id], references: [id], onDelete: Cascade)
  messages  Message[]

  @@index([tenant_id])
  @@index([work_item_id])
  @@map("conversations")
}

enum Channel { EMAIL WHATSAPP WEBSITE PHONE OTHER }

// Generic — holds only what EVERY channel has in common.
model Message {
  id              String   @id @default(uuid())
  tenant_id       String
  conversation_id String
  direction       MessageDirection   // INBOUND | OUTBOUND | INTERNAL_NOTE
  sender_user_id  String?            // set when direction = OUTBOUND/INTERNAL_NOTE (an agent)
  sender_contact_id String?          // set when direction = INBOUND (a CustomerContact)
  body_text       String?
  body_html       String?
  sent_at         DateTime?
  received_at     DateTime?
  read_at         DateTime?
  created_at      DateTime @default(now())

  tenant       Tenant           @relation(fields: [tenant_id], references: [id], onDelete: Cascade)
  conversation Conversation     @relation(fields: [conversation_id], references: [id], onDelete: Cascade)
  email_meta   EmailMessageMeta?
  attachments  Attachment[]

  @@index([conversation_id])
  @@index([tenant_id])
  @@map("messages")
}

enum MessageDirection { INBOUND OUTBOUND INTERNAL_NOTE }

// Email-specific — everything that doesn't generalize to WhatsApp/phone.
// See Section 6 for the field-placement reasoning.
model EmailMessageMeta {
  message_id          String   @id
  connection_id       String
  external_message_id String          // provider's message ID
  provider            EmailProvider
  provider_thread_id  String?         // Gmail threadId / MS conversationId
  message_id_header   String?         // RFC 5322 Message-ID
  in_reply_to         String?
  references          String[]        // Postgres native array
  from_address        String
  to_addresses         String[]
  cc_addresses         String[]
  bcc_addresses         String[]

  message    Message         @relation(fields: [message_id], references: [id], onDelete: Cascade)
  connection EmailConnection @relation(fields: [connection_id], references: [id])

  // Dedup constraint — NOT globally unique. Scoped per connection, because
  // an external_message_id is only guaranteed unique within the mailbox
  // that issued it. See Section 8.
  @@unique([connection_id, external_message_id])
  @@index([provider_thread_id])
  @@index([message_id_header])
  @@map("email_message_meta")
}

model Attachment {
  id           String  @id @default(uuid())
  message_id   String
  filename     String
  content_type String
  size_bytes   Int
  storage_url  String

  message Message @relation(fields: [message_id], references: [id], onDelete: Cascade)

  @@index([message_id])
  @@map("attachments")
}

// ── Work Item ───────────────────────────────────────────────────────

model WorkItem {
  id                 String   @id @default(uuid())
  tenant_id          String
  type               WorkItemType     // LEAD | SUPPORT | COMPLAINT
  status             WorkItemStatus   @default(NEW)
  priority           Priority         @default(MEDIUM)
  customer_id        String?
  department_id      String?
  assigned_user_id   String?
  sla_policy_id      String?
  escalation_policy_id String?
  reopened_count     Int      @default(0)
  created_at         DateTime @default(now())
  updated_at         DateTime @updatedAt
  resolved_at        DateTime?
  closed_at          DateTime?

  tenant       Tenant         @relation(fields: [tenant_id], references: [id], onDelete: Cascade)
  customer     Customer?      @relation(fields: [customer_id], references: [id], onDelete: SetNull)
  department   Department?    @relation(fields: [department_id], references: [id], onDelete: SetNull)
  assignee     User?          @relation("AssignedWorkItems", fields: [assigned_user_id], references: [id], onDelete: SetNull)
  sla_policy   SlaPolicy?     @relation(fields: [sla_policy_id], references: [id])
  escalation_policy EscalationPolicy? @relation(fields: [escalation_policy_id], references: [id])

  conversations       Conversation[]
  sla_instances       SlaInstance[]
  escalation_instance EscalationInstance?
  activities          Activity[]

  @@index([tenant_id])
  @@index([status])
  @@index([assigned_user_id])
  @@index([department_id])
  @@index([priority])
  @@map("work_items")
}

enum WorkItemType   { LEAD SUPPORT COMPLAINT }
enum WorkItemStatus { NEW ACKNOWLEDGED IN_PROGRESS WAITING_ON_CUSTOMER RESOLVED CLOSED }
enum Priority       { LOW MEDIUM HIGH CRITICAL }

// ── SLA ─────────────────────────────────────────────────────────────

model SlaPolicy {
  id          String   @id @default(uuid())
  tenant_id   String
  name        String
  is_default  Boolean  @default(false)
  business_hours Json?   // {days:[...], start:"09:00", end:"18:00", tz:"..."} — see Section 11
  created_at  DateTime @default(now())

  tenant     Tenant               @relation(fields: [tenant_id], references: [id], onDelete: Cascade)
  thresholds SlaPolicyThreshold[]
  work_items WorkItem[]

  @@index([tenant_id])
  @@map("sla_policies")
}

model SlaPolicyThreshold {
  id                 String   @id @default(uuid())
  sla_policy_id      String
  metric             SlaMetric        // ACKNOWLEDGEMENT | FIRST_RESPONSE | RESOLUTION
  duration_minutes   Int
  warning_threshold_pct Int   @default(80)

  policy SlaPolicy @relation(fields: [sla_policy_id], references: [id], onDelete: Cascade)

  @@unique([sla_policy_id, metric])
  @@map("sla_policy_thresholds")
}

enum SlaMetric { ACKNOWLEDGEMENT FIRST_RESPONSE RESOLUTION }

// Live per-work-item clock — one row per metric, not one field on WorkItem.
model SlaInstance {
  id           String   @id @default(uuid())
  tenant_id    String
  work_item_id String
  metric       SlaMetric
  started_at   DateTime @default(now())
  due_at       DateTime
  completed_at DateTime?
  paused_at    DateTime?
  breached_at  DateTime?
  status       SlaInstanceStatus @default(RUNNING)

  work_item WorkItem @relation(fields: [work_item_id], references: [id], onDelete: Cascade)

  @@unique([work_item_id, metric])
  @@index([due_at])
  @@index([status])
  @@map("sla_instances")
}

enum SlaInstanceStatus { RUNNING PAUSED MET BREACHED }

// ── Escalation ──────────────────────────────────────────────────────

model EscalationPolicy {
  id         String   @id @default(uuid())
  tenant_id  String
  name       String
  is_default Boolean  @default(false)
  created_at DateTime @default(now())

  tenant     Tenant             @relation(fields: [tenant_id], references: [id], onDelete: Cascade)
  steps      EscalationStep[]
  work_items WorkItem[]

  @@index([tenant_id])
  @@map("escalation_policies")
}

model EscalationStep {
  id                       String   @id @default(uuid())
  escalation_policy_id     String
  order                    Int
  responsible_role         String?     // e.g. "TEAM_LEAD" — resolved dynamically within the item's department
  responsible_user_id      String?     // OR a specific person, if the tenant prefers fixed assignment
  trigger_condition        EscalationTrigger  // NOT_OPENED | NOT_ACKNOWLEDGED | NOT_RESPONDED | NOT_RESOLVED
  time_threshold_minutes   Int
  notify                   Boolean  @default(true)
  transfer_ownership       Boolean  @default(false)
  requires_acknowledgement Boolean  @default(false)

  policy EscalationPolicy @relation(fields: [escalation_policy_id], references: [id], onDelete: Cascade)

  @@unique([escalation_policy_id, order])
  @@map("escalation_steps")
}

enum EscalationTrigger { NOT_OPENED NOT_ACKNOWLEDGED NOT_RESPONDED NOT_RESOLVED }

// Live tracking — deliberately separate from WorkItem.status so that a
// notification-only escalation never silently changes the primary
// business status. See Section 12 for the ownership-vs-notification split.
model EscalationInstance {
  id                  String   @id @default(uuid())
  tenant_id           String
  work_item_id        String   @unique
  escalation_policy_id String
  current_step_order  Int      @default(0)
  status              EscalationInstanceStatus @default(NONE)
  last_escalated_at   DateTime?
  created_at          DateTime @default(now())
  updated_at          DateTime @updatedAt

  work_item WorkItem @relation(fields: [work_item_id], references: [id], onDelete: Cascade)

  @@map("escalation_instances")
}

enum EscalationInstanceStatus { NONE WARNED ESCALATED ACKNOWLEDGED }

// ── Routing ─────────────────────────────────────────────────────────

model RoutingRule {
  id             String   @id @default(uuid())
  tenant_id      String
  name           String
  priority_order Int
  enabled        Boolean  @default(true)
  conditions     Json     // structured condition set — see Section 9
  actions        Json     // {department_id?, priority?, work_item_type?, assignment_strategy?, ...}
  created_at     DateTime @default(now())

  tenant Tenant @relation(fields: [tenant_id], references: [id], onDelete: Cascade)

  @@index([tenant_id, priority_order])
  @@map("routing_rules")
}

// ── Activity / Audit ───────────────────────────────────────────────

model Activity {
  id            String   @id @default(uuid())
  tenant_id     String
  work_item_id  String?
  actor_user_id String?         // null = system-generated
  event_type    ActivityEventType
  previous_value Json?
  new_value     Json?
  metadata      Json?
  created_at    DateTime @default(now())

  tenant    Tenant    @relation(fields: [tenant_id], references: [id], onDelete: Cascade)
  work_item WorkItem? @relation(fields: [work_item_id], references: [id], onDelete: Cascade)

  @@index([tenant_id])
  @@index([work_item_id])
  @@index([created_at])
  @@map("activities")
}

enum ActivityEventType {
  WORK_ITEM_CREATED
  EMAIL_RECEIVED
  ASSIGNED
  REASSIGNED
  OPENED
  ACKNOWLEDGED
  PRIORITY_CHANGED
  STATUS_CHANGED
  SLA_STARTED
  SLA_WARNING
  SLA_BREACHED
  ESCALATION_TRIGGERED
  ESCALATION_ACKNOWLEDGED
  RESPONSE_SENT
  RESOLVED
  REOPENED
  CLOSED
}
```

**Why a native Postgres enum for `ActivityEventType`** (and the other enums above): the task explicitly requires no arbitrary/inconsistent event strings. SQLite can't enforce this at the database level (Prisma emulates enums as unconstrained strings there); Postgres can. This is one concrete case where the Postgres migration isn't just "the same schema on a different engine" — it unlocks real constraints we couldn't have before.

---

## 5. Provider Adapter Architecture

```
interface EmailProviderAdapter {
  fetchNewMessages(connection: EmailConnection, since?: Cursor): Promise<NormalizedEmail[]>
  sendReply(connection: EmailConnection, reply: OutgoingEmail): Promise<ProviderMessageRef>
  testConnection(connection: EmailConnection): Promise<ConnectionHealth>
}

GoogleAdapter    implements EmailProviderAdapter   // Gmail API, OAuth2
MicrosoftAdapter implements EmailProviderAdapter   // Graph API, OAuth2
ImapSmtpAdapter  implements EmailProviderAdapter   // IMAP fetch, SMTP send, app password/basic auth
```

Hard boundary: **nothing outside `lib/providers/*` may import a provider SDK (`googleapis`, Microsoft Graph client, `imapflow`, etc.) or reference provider-specific fields** (Gmail `threadId`, Graph `conversationId`, IMAP UIDs) directly. Everything downstream of the adapter consumes only `NormalizedEmail` (Section 6). This is what makes adding WhatsApp later a matter of writing one new adapter, not touching the domain layer.

---

## 6. Normalization Pipeline

`NormalizedEmail` shape (adapter output, ingestion input):

| Field | Required | Notes |
|---|---|---|
| `externalMessageId` | ✅ | provider's message ID |
| `provider` | ✅ | GOOGLE / MICROSOFT / IMAP_SMTP |
| `connectionId` | ✅ | which `EmailConnection` this came through |
| `from` | ✅ | single address |
| `to` | ✅ | array, at least one |
| `cc` / `bcc` | optional | arrays |
| `subject` | optional | absent for some automated senders |
| `textBody` | optional* | *at least one of text/html required |
| `htmlBody` | optional* | |
| `receivedAt` | ✅ | |
| `providerThreadId` | optional | present for Gmail/Graph, absent for raw IMAP |
| `messageIdHeader` | optional | RFC 5322 `Message-ID`; absent is rare but possible (malformed mail) |
| `inReplyTo` | optional | |
| `references` | optional | array |
| `attachments` | optional | metadata only (filename/type/size) + a fetch reference; content is not inlined into the normalized record |

**Field placement reasoning** (Message vs. EmailMessageMeta, tying back to Section 4): `textBody`/`htmlBody`/`receivedAt` land on the generic `Message` because a WhatsApp message or a website-form submission also has "a body and a time it arrived." Everything else in the table above — thread/threading headers, structured multi-recipient addressing, provider identity — is meaningless for a WhatsApp message (which has one sender, one recipient, no CC/BCC, no subject) and stays on `EmailMessageMeta`.

---

## 7. Threading Strategy

Precedence order (first match wins):

1. **Provider thread ID** (`providerThreadId`) — if the incoming message's provider thread ID matches an existing `Conversation.external_thread_key` for the same connection, attach to it. Most reliable: the provider itself grouped these messages.
2. **Header-based matching** — walk `inReplyTo` / `references` against `EmailMessageMeta.message_id_header` of existing messages. If a match is found, use that message's `Conversation`. Reliable for providers/clients that don't expose a native thread ID (plain SMTP, some IMAP setups) but do send RFC-compliant headers.
3. **Subject + customer fallback** — normalize the subject (strip `Re:`/`Fwd:`/`Fw:` prefixes, case-fold, trim), and look for an existing open `Conversation` with the same normalized subject, same `Customer`, within a bounded recency window (recommend 30 days — configurable later, not in v1). Explicitly the least reliable rung — subject collisions happen — used only when 1 and 2 both fail.
4. **No match** — create a new `Conversation` (and, per Section 9's classification step, potentially a new `WorkItem`).

This is why subject-only matching must never be the primary strategy, as the task warned: two unrelated customers with the same generic subject ("Question about billing") would otherwise get merged into one thread.

---

## 8. Deduplication Strategy

The current `EmailEvent` unique constraint is `(tenant_id, external_message_id)`. This is not safe for a multi-provider, multi-connection future: nothing guarantees a Gmail message ID and a Microsoft Graph message ID (or two different mailboxes' IDs) never collide in string space, and a tenant may have several `EmailConnection`s.

**Recommended constraint**: `@@unique([connection_id, external_message_id])` on `EmailMessageMeta` (shown in Section 4). This scopes uniqueness to exactly what actually guarantees it — a single mailbox's own ID space — rather than assuming uniqueness at the tenant level.

Ingestion behavior on a dedup hit: identical to today's `/api/emails/ingest` behavior — return the existing record, no error, no duplicate `WorkItem`/`Conversation`/`Message` created.

---

## 9. Routing Strategy

`RoutingRule.conditions` (JSON) — structured condition list, evaluated as AND (v1; OR/grouping is a future extension, not required now):

```json
[
  { "field": "recipient_mailbox", "operator": "equals", "value": "support@client.com" },
  { "field": "body", "operator": "contains", "value": "refund" }
]
```

Supported `field` values for v1: `recipient_mailbox`, `subject`, `body`, `sender_domain`, `customer_tier`, `work_item_type`, `priority`, `department`.

`RoutingRule.actions` (JSON) — any subset of: `work_item_type`, `department_id`, `priority`, `assignment_strategy`, `escalation_policy_id`, `sla_policy_id`. Unset fields fall through to tenant defaults.

Rules evaluate in `priority_order`; first fully-matching enabled rule wins. No match → tenant default department/policy (today's load-balancing fallback in `lib/automation.ts` is the right default behavior to preserve here).

**Deliberate v1 simplification**: conditions/actions as JSON rather than a fully normalized condition-tree table. A relational rule engine is real complexity we don't have evidence we need yet — flagged explicitly in Section 20 (Risks) as a tradeoff to revisit once real routing rules exist and their shape is known.

AI is explicitly not part of this design, per the task brief — `RoutingRule` conditions are deterministic string/field matches only.

---

## 10. Assignment Strategy

```
interface AssignmentStrategy {
  selectAssignee(candidates: User[], workItem: WorkItem): User | null
}

RoundRobinStrategy    // today's behavior — least-open-items-in-department (lib/automation.ts resolveAssignee)
LeastLoadedStrategy   // (future) same idea, generalized beyond "open items" to a configurable load metric
SkillBasedStrategy    // (future) requires a Skill/User relation that doesn't exist yet
ManualStrategy        // no auto-assignment; WorkItem stays unassigned until a human picks it
PriorityBasedStrategy // (future) senior/available agents preferentially get HIGH/CRITICAL items
```

Only `RoundRobinStrategy` is implemented in the eventual build — it's a direct generalization of the existing `resolveAssignee()` logic, now operating over `WorkItem` instead of `EmailEvent`. The others are named and interfaced now so `RoutingRule.actions.assignment_strategy` has a stable enum to reference later without a breaking change, but their logic is not built in this phase.

---

## 11. SLA Architecture

Three independent `SlaInstance` rows per `WorkItem` (one per `SlaMetric`), each with its own `started_at`/`due_at`/`completed_at`/`breached_at`/`status` — directly satisfying the requirement to distinguish Acknowledgement, First Response, and Resolution as separate clocks rather than one `slaDueAt`.

State transitions per instance:

```
RUNNING → MET          (the relevant action happened before due_at)
RUNNING → BREACHED     (due_at passed with no action — triggers ESCALATION, see Section 12)
RUNNING → PAUSED       (e.g. WAITING_ON_CUSTOMER status — see below)
PAUSED  → RUNNING       (resumed)
```

**Pause/resume**: when `WorkItem.status` moves to `WAITING_ON_CUSTOMER`, the active `SlaInstance` (Resolution, typically) pauses — an agent shouldn't be penalized for an SLA clock ticking while waiting on the customer, not the agent. Resuming happens when the customer replies (a new inbound `Message` on the `Conversation`) and status moves back to `IN_PROGRESS`.

**Business hours**: `SlaPolicy.business_hours` (JSON: working days, start/end time, timezone) is modeled now as a schema field, but the actual hours-aware due-date math (skipping nights/weekends/holidays when computing `due_at`) is explicitly **not built** in this phase — flagged in Section 20. v1 computes `due_at` as wall-clock `started_at + duration_minutes`, same as today's `computeSlaDeadline`. The schema is shaped so business-hours-aware calculation can be added later without a migration.

---

## 12. Escalation Architecture

`EscalationPolicy` → ordered `EscalationStep`s, each tenant-defined — directly replacing any hardcoded ladder. A step specifies *what failure it responds to* (`trigger_condition`), *who's responsible* (`responsible_role` or `responsible_user_id`), *how long before it fires* (`time_threshold_minutes`), and *what happens* (`notify`, `transfer_ownership`, `requires_acknowledgement`).

**The four distinguished failure states** map directly to `trigger_condition`:

| Trigger | Meaning |
|---|---|
| `NOT_OPENED` | assigned but no `OPENED` activity recorded |
| `NOT_ACKNOWLEDGED` | opened, but no `ACKNOWLEDGED` activity |
| `NOT_RESPONDED` | acknowledged, but Response SLA instance breached |
| `NOT_RESOLVED` | responded, but Resolution SLA instance breached |

**Notification escalation vs. ownership escalation** — the critical distinction from the task brief: `EscalationInstance.status` moving to `WARNED`/`ESCALATED` **never** touches `WorkItem.assigned_user_id` by itself. Ownership only transfers when the specific `EscalationStep` that fired has `transfer_ownership: true`. This means a tenant can configure "alert the team lead at 15 minutes, but don't reassign until 30 minutes of continued silence" — exactly the "Alert → Escalate → Intervene → Reassign-if-necessary" behavior specified, not "missed timer → auto-dump upward."

`EscalationInstance` is a separate table from `WorkItem` (not fields bolted onto it) specifically so this state — which step we're on, whether it's been acknowledged — doesn't conflate with the `WorkItem`'s own primary status.

---

## 13. Dashboard Structure ("Email Control Center")

Attention-based counters (each a distinct filtered count, not raw volume):

`Open Work Items` · `Unopened` · `SLA at Risk` (any RUNNING instance past its `warning_threshold_pct`) · `SLA Breached` · `Escalated` · `Unassigned` · `Critical` · `High Priority` · `My Work` (assigned to current user)

Main list columns: Customer · Subject · Type · Priority · Assignee · Status · SLA state (worst of the 3 instances) · Escalation state · Last activity.

**Work Item detail — three-panel layout**:
1. **Customer/conversation panel** — `Customer` identity + history of their other `WorkItem`s.
2. **Message/content panel** — the `Conversation`'s `Message` list (threaded), including internal notes.
3. **Control panel** — Priority, Department, Assignee, Status, all 3 SLA instances with countdown, Escalation state + next step preview, Activity feed.

---

## 14. Settings Structure

- **Email Connections**: list/add/remove `EmailConnection`, per-provider OAuth or IMAP credential entry, "Test connection" (calls the adapter's `testConnection`), connection health display (`status`, `last_synced_at`, `last_error`), `Mailbox` folder/label mapping, sync interval config.
- **Routing**: CRUD on `RoutingRule` — condition builder, action builder, drag-to-reorder `priority_order`, enable/disable toggle.
- **SLA**: CRUD on `SlaPolicy` + its `SlaPolicyThreshold`s (per-metric minutes), business hours/holiday config (schema present, enforcement logic deferred per Section 11).
- **Escalation**: CRUD on `EscalationPolicy` + ordered `EscalationStep`s (role/user, trigger, threshold, notify/transfer/ack-required toggles).
- **Notifications**: per-event-type channel preference. Events: new assignment, SLA warning, SLA breach, escalation, customer reply, reopened item, critical item, connection failure. **v1 channel: in-app only** — email/SMS/WhatsApp/push are named in the schema's future surface but not built now, per the task brief.

---

## 15. API Contract

Grouped by read vs. mutation vs. background — none of this is implemented in this phase, this is the proposed surface.

| Resource | Read (query) | Mutation | Background/job-triggered |
|---|---|---|---|
| Email Connections | `GET /api/email-connections` | `POST` (create), `PATCH /:id`, `DELETE /:id`, `POST /:id/test` | sync job (not directly callable) |
| Work Items | `GET /api/work-items`, `GET /api/work-items/:id` | `PATCH /:id` (status/priority/department/assignee), `POST /:id/reopen` | — |
| Conversations/Messages | `GET /api/work-items/:id/conversations` | `POST /api/conversations/:id/messages` (agent reply / internal note) | inbound message creation happens via ingestion, not this route |
| Assignments | — | `POST /api/work-items/:id/assign` | round-robin auto-assign happens inside ingestion, not a separate endpoint |
| SLA | `GET /api/work-items/:id/sla` | — (state changes only via the sweep job) | `POST /api/sla/sweep` (internal, job-triggered — evolution of today's `check-sla`) |
| Escalations | `GET /api/work-items/:id/escalation` | `POST /api/work-items/:id/escalation/acknowledge` | escalation processing job |
| Routing settings | `GET /api/settings/routing-rules` | full CRUD | — |
| SLA settings | `GET /api/settings/sla-policies` | full CRUD | — |
| Escalation settings | `GET /api/settings/escalation-policies` | full CRUD | — |
| Ingestion (generalized) | — | `POST /api/ingest/email` (evolution of today's `/api/emails/ingest`) | provider adapters call this after normalization |

---

## 16. Background Processing Architecture

Today's mechanism — an in-process `setInterval` in `instrumentation.ts` calling `runSlaSweep()` every 60s — does not survive a server restart cleanly, has no retry/backoff, and cannot run more than once if the app is ever scaled to multiple instances (every instance would run its own redundant sweep).

**Recommendation: `pg-boss`** (a Postgres-backed job queue) for all of the below — no new infrastructure (no Redis, no separate queue service) since we're already committing to Postgres, and it gives real retry/backoff and exactly-once-ish scheduling semantics `setInterval` can't:

- **Email synchronization**: a recurring job per active `EmailConnection` (or one fan-out job that enumerates connections and enqueues per-connection sync jobs), calling the relevant adapter's `fetchNewMessages`.
- **SLA monitoring**: recurring job, generalizing `runSlaSweep()` to operate over `SlaInstance` rows instead of `EmailEvent.sla_deadline`.
- **Escalation processing**: recurring job (or triggered by the SLA job on breach) that evaluates `EscalationInstance`s against their policy's next `EscalationStep`.
- **Retry handling**: `pg-boss`'s built-in retry/backoff, applied to sync and outbound-send jobs.
- **Connection health checks**: recurring job per `EmailConnection`, updating `status`/`last_synced_at`/`last_error`.

This is a recommendation to evaluate, not implemented in this phase, per the task brief.

---

## 17. Security Considerations

- **Credentials**: `EmailConnection.credential_ref` is a *reference*, never a raw secret column. Two viable approaches: (a) store OAuth refresh tokens encrypted at the application layer (AES-GCM, key from a KMS or env-managed secret, never committed) directly in a separate restricted column/table, or (b) store only a reference/path into an external secrets manager (e.g., a vault), with zero credential material in Postgres at all. **Recommend (b) for anything beyond local dev** — it means a database backup or leak never exposes live mailbox access. This needs an explicit decision before `EmailConnection` is implemented; flagged in Section 20.
- **Tenant isolation**: see Section 18.
- **Attachments**: `storage_url` should point to tenant-scoped, access-controlled object storage — never a publicly-readable bucket path, since attachments may contain sensitive customer data.

---

## 18. Multi-Tenant Isolation

**Database level**: every tenant-scoped table carries `tenant_id NOT NULL` with an FK to `Tenant`, and every uniqueness constraint that matters leads with `tenant_id` (e.g. `CustomerContact @@unique([tenant_id, type, value])`) so uniqueness is never accidentally enforced *across* tenants.

**Service/API level** (the layer that actually matters, since nothing queries Postgres directly except this app): every route must filter by the `tenant_id` derived from the authenticated session — **never** from a client-supplied request field. This is where today's known identity gap (flagged earlier in this project: all users currently share one hardcoded session) becomes a real blocker for this architecture, not just an audit-trail problem — real per-user, per-tenant sessions are a prerequisite for this design to be safe, not an optional nice-to-have.

**Recommended enforcement pattern**: a Prisma Client Extension or a thin `withTenantScope(tenantId)` query wrapper used by every route, so tenant filtering is structural (hard to forget) rather than a convention every route author has to remember. Flagged as a risk in Section 20 if this isn't centrally enforced.

**Future hardening (not v1)**: Postgres Row-Level Security policies keyed on a session variable set to the current tenant — an additional defense layer in case an application-level filter is ever missed, relevant once/if anything other than this app layer ever queries the database directly.

---

## 19. Existing `EmailEvent` Migration Strategy

1. **How `EmailEvent` maps to the new architecture**: one `EmailEvent` row becomes, roughly: one `Customer`+`CustomerContact` (if a matching sender can be inferred — today's `EmailEvent` has no sender address field at all, only `subject`/`content`, so this will be incomplete for existing rows — see below), one `WorkItem` (`type = SUPPORT` for all existing rows, since today's system has no lead/complaint distinction), one `Conversation` (`channel = EMAIL`), one `Message` + `EmailMessageMeta` (using `external_message_id`/`external_thread_id` as the email identifiers), and `sla_deadline`/`current_state`/`escalation_reason` map into one `SlaInstance` (`metric = RESOLUTION`, since today's single deadline most closely matches "resolve this") plus `Activity` rows synthesized for the state transitions we can infer.

2. **Behavior that must be preserved**: keyword-based department routing, round-robin assignment, priority-based SLA duration, idempotent ingestion, SLA-breach → escalated-state sweep. All of this logic already exists in `lib/automation.ts` and generalizes directly — `resolveDepartment`/`resolveAssignee`/`computeSlaDeadline`/`runSlaSweep` become the seed of `RoutingRule` default-fallback logic, `RoundRobinStrategy`, `SlaPolicyThreshold` lookup, and the SLA sweep job, respectively.

3. **Fields needing migration**: `subject`, `content`, `priority`, `intent`, `department_id`, `assigned_user_id`, `current_state`, `sla_deadline`, `escalation_reason`, `created_at` all have a direct or near-direct new home (`Message.body_text`/`WorkItem.priority`/`WorkItem.department_id`/etc.). `sentiment_score` has no obvious home in this design (it was never wired to anything — dead field) and is a candidate to simply not carry forward. `pending_resolution`/`resolution_expected`/`pending_by`/`pending_since`/`evidence_message_id` map conceptually to `WorkItem.status = WAITING_ON_CUSTOMER` + the paused `SlaInstance`, but the mapping isn't 1:1 and needs a real decision during implementation, not this design doc.

4. **Data that can be retired**: `handled_by` (`'ai'` default, never actually set by any AI process today — dead field), `failure_reason` (never written by any route today — dead field), `sentiment_score` (per above).

5. **Should `EmailEvent` remain as a compatibility layer?** **Yes, temporarily.** Per the project's own established principle (don't migrate and build five things simultaneously), ripping out `EmailEvent` in the same slice that introduces `WorkItem` would violate that. Recommended sequencing: `WorkItem`/`Conversation`/`Message`/etc. get built and new ingestion writes to them; a one-time backfill script migrates existing `EmailEvent` rows into the new model; existing read routes (`/api/emails`, `/api/escalations`, `/api/departments` etc.) get ported to read from `WorkItem` in a **later, separate slice** — not bundled into this one. `EmailEvent` is deleted only after that porting is verified, not before.

6. **Sample data migration**: the 5 seeded sample events (`prisma/seed.js`) get re-expressed as seed data for the new model directly (new `Customer`/`WorkItem`/`Conversation`/`Message` rows) rather than migrated programmatically — there are only 5 rows and they're synthetic demo data, so hand-authoring the equivalent new-model seed is simpler and less risky than writing a migration script for throwaway data.

---

## 20. Risks and Tradeoffs

| Decision | Tradeoff | Why it's the right call for now |
|---|---|---|
| `RoutingRule.conditions`/`actions` as JSON, not a normalized rule table | Less queryable, no DB-level validation of condition shape | We don't yet know real routing rule complexity/patterns from actual usage — building a full rule engine now is speculative. Revisit once real rules exist. |
| Business-hours-aware SLA math deferred | `due_at` is naive wall-clock for now, same limitation as today | Schema is shaped to add it later without migration; building the calendar logic now is scope this task explicitly excludes. |
| `EscalationStep.responsible_role` as a free string, not a formal Role/RBAC entity | No referential integrity on role names; typos possible | A real RBAC system is out of scope here and tied to the still-open per-user-identity work; over-building this now risks designing the wrong RBAC shape blind. |
| Credential storage approach (encrypted column vs. external secrets manager) | Left as an explicit open decision, not resolved in this doc | This is a security-load-bearing decision that deserves its own focused discussion, not a default buried in a 21-section doc. |
| Multi-tenant enforcement relies on every route remembering to filter by session-derived `tenant_id` | A single missed filter is a real cross-tenant data leak | Recommended a structural pattern (Client Extension/query wrapper) to reduce this risk mechanically rather than relying on code review alone — but this is a process recommendation, not a guarantee, until built. |
| `WorkItem` → many `Conversation`s (not 1:1) | More complex queries ("what's the current conversation") than a 1:1 model | Matches the explicit product requirement that a customer may switch channels mid-issue; a 1:1 model would silently break that the first time it happens. |

---

## 21. Recommended Implementation Sequence

This is sequencing advice, not a commitment to build all of it — later phases depend on decisions (credential storage, business-hours SLA, RBAC) that aren't fully resolved yet.

1. Resolve the per-user identity gap (prerequisite for Section 18's tenant isolation to mean anything).
2. `Customer` + `CustomerContact` (smallest new surface, nothing else depends on anything it doesn't already have).
3. `WorkItem` + `Conversation` + `Message` + `EmailMessageMeta` + `Attachment`, with ingestion rewritten to populate them — running **alongside** `EmailEvent` (not replacing it yet).
4. `SlaPolicy`/`SlaPolicyThreshold`/`SlaInstance`, replacing the single `sla_deadline` field's role for new `WorkItem`s.
5. `EscalationPolicy`/`EscalationStep`/`EscalationInstance`, replacing the binary escalated-state sweep.
6. `Activity`, wired into every transition above (this should land incrementally alongside 3–5, not as a separate pass — retrofitting audit logging after the fact is how it stays permanently dormant, as it did with the existing `AuditLog`).
7. `RoutingRule`, replacing the hardcoded keyword table in `lib/automation.ts`.
8. Port existing read routes from `EmailEvent` to `WorkItem`; backfill existing data; retire `EmailEvent`.
9. `EmailConnection`/`Mailbox` + the provider adapter interface (adapters themselves — Google/Microsoft/IMAP — are separate, later work per the project's own phase ordering, not part of "foundation").
10. Background job infrastructure (`pg-boss`), replacing the in-process `setInterval` sweep.

Steps 2–8 are the actual "Email → Work Item" domain this design document is about. Steps 9–10 are named here for completeness since the task asked for a full architecture, but belong to later phases per the project's already-agreed sequencing (Gmail/Outlook/IMAP come after the domain model, not with it).
