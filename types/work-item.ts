/**
 * Types for the Email Control Center / Work Item UI.
 */

export type WorkItemType = 'LEAD' | 'SUPPORT' | 'COMPLAINT';

export type WorkItemStatus =
    | 'UNOPENED'
    | 'OPENED'
    | 'ACKNOWLEDGED'
    | 'RESPONDED'
    | 'RESOLVED'
    | 'CLOSED';

export type Priority = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export type SlaMetric = 'ACKNOWLEDGEMENT' | 'FIRST_RESPONSE' | 'RESOLUTION';

export type SlaInstanceStatus = 'RUNNING' | 'PAUSED' | 'MET' | 'BREACHED';

export interface SlaInstance {
    metric: SlaMetric;
    label: string;
    startedAt: string;
    dueAt: string;
    completedAt: string | null;
    status: SlaInstanceStatus;
    remainingMinutes: number | null; // null when MET/BREACHED (no remaining time)
    overdueMinutes: number | null;   // set when status === 'BREACHED'
    percentElapsed: number;          // 0-100, for progress bar rendering
    isOverridden?: boolean;          // true when an agent manually set the SLA outcome
    overriddenBy?: string | null;    // display name of the agent who overrode it
    overrideReason?: string | null;
}

export type EscalationStepState = 'DONE' | 'ACTIVE' | 'PENDING' | 'BREACHED';

export interface EscalationStep {
    order: number;
    role: string; // e.g. "Assigned Agent", "Team Lead", "Manager", "Admin"
    state: EscalationStepState;
    note?: string; // e.g. "SLA breached", "Waiting", "Escalated"
}

export interface EscalationChainData {
    currentLevel: number; // 1-indexed
    totalLevels: number;
    steps: EscalationStep[];
    nextEscalation?: {
        role: string;
        inMinutes: number;
    };
}

export interface ConversationActivityEntry {
    id: string;
    label: string; // "Email received", "Agent opened", "Agent acknowledged", ...
    timestamp: string;
    actor?: string;
}

export type MessageDirection = 'INBOUND' | 'OUTBOUND' | 'INTERNAL_NOTE' | 'DRAFT';

export interface EmailAttachmentEntry {
    id: string;
    filename: string;
    contentType: string;
    size: number;
}

export type DeliveryStatus = 'SENT' | 'DELIVERED' | 'READ' | 'FAILED';

export interface EmailMessageEntry {
    id: string;
    direction: MessageDirection;
    toAddresses: string;
    ccAddresses: string;
    bccAddresses: string;
    subject: string | null;
    bodyText: string;
    bodyHtml: string | null;
    sentAt: string | null;
    createdAt: string;
    attachments: EmailAttachmentEntry[];
    // WhatsApp only: read-receipt state from the statuses[] webhook. Null
    // for email (no read-receipt concept there) and for inbound messages.
    deliveryStatus?: DeliveryStatus | null;
}

export interface WorkItemSummary {
    id: string;
    ticketNumber: number | null;
    category: 'SALES' | 'LEAD' | 'SUPPORT' | 'COMPLAINT' | 'INFO' | null;
    ticketCode: string | null; // TKT-#### until categorized, then STM-{CATEGORY}-{code}
    priority: Priority;
    customerName: string;
    customerEmail: string;
    subject: string;
    type: WorkItemType;
    department: string;
    assigneeName: string | null;
    status: WorkItemStatus;
    sla: SlaInstance; // the single most urgent/relevant SLA instance, for list rows
    escalated: boolean;
    lastActivityAt: string;
    connection?: string; // which mailbox/number this came through
    hasDraft: boolean;
    isCompose: boolean; // started by an agent composing, not by a customer
    channel: 'EMAIL' | 'WHATSAPP';
    // WhatsApp only: a short last-message text for chat-list rows (email
    // rows use `subject` instead). Null for EMAIL.
    preview: string | null;
    // WhatsApp only: the 24h free-form-reply window, same semantics as
    // WorkItemDetail's fields of the same name. Null for EMAIL.
    withinWindow: boolean | null;
    windowExpiresAt: string | null;
    // Same "static snapshot, not a live countdown" convention as
    // SlaInstance.remainingMinutes below — computed server-side so the
    // client never needs an impure Date.now() read during render.
    windowRemainingMinutes: number | null;
    // --- Operational intelligence layer (added 2026-08-19) ---
    // Rule-based proxy, not predictive — see lib/inbox-signals.ts.
    atRisk: boolean;
    nextAction: { label: string; dueInMinutes: number | null } | null;
    // Derived from `escalated` + `assigneeName` — mirrors buildEscalation's
    // single-level-only model (no manager/team-lead chain exists yet).
    escalationState: 'ESCALATED' | 'ACTIVE' | 'UNASSIGNED';
    // Only non-null once an AI classification exists for this ticket (see
    // lib/inbox-signals.ts's deriveAiSignal) — most tickets will have this
    // as null until the AI-triage branch merges, and that's correct, not
    // a bug: never show a signal implying classification that didn't happen.
    aiSignal: { label: string; detail: string } | null;
    // OR of: escalated, priority CRITICAL/HIGH, unassigned, atRisk, or a
    // non-null aiSignal — computed in the adapter (Task 3), not here.
    needsAttention: boolean;
}

export interface WorkItemDetail extends WorkItemSummary {
    fromAddress: string;
    toAddress: string;
    bodyText: string;
    conversation: ConversationActivityEntry[];
    slaInstances: SlaInstance[];
    escalation: EscalationChainData;
    messages: EmailMessageEntry[];
    responseSentAt: string | null;
    firstResponseMinutes: number | null; // set once the first OUTBOUND reply is sent
    // WhatsApp only: the 24h free-form-reply window. Always true/null for
    // EMAIL so the composer can check `!withinWindow` without a channel
    // guard everywhere it's read.
    withinWindow: boolean;
    windowExpiresAt: string | null;
}

export interface EmailConnectionSummary {
    id: string;
    provider: 'GOOGLE' | 'MICROSOFT' | 'IMAP_SMTP';
    providerLabel: string;
    emailAddress: string;
    status: 'CONNECTED' | 'ERROR' | 'DISCONNECTED' | 'PENDING';
    lastSyncedAt: string | null;
    lastError: string | null;
}
