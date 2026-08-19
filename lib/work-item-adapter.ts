import type {
    WorkItemSummary,
    WorkItemDetail,
    WorkItemStatus,
    WorkItemType,
    SlaInstance,
    EscalationChainData,
    ConversationActivityEntry,
    EmailMessageEntry,
    EmailAttachmentEntry,
} from '@/types/work-item';
import { formatTicketCode, isTicketCategory } from '@/lib/tickets/ticket-code';
import { isWithin24hWindow } from '@/lib/whatsapp-window';
import { isAtRisk, computeNextAction, deriveAiSignal } from './inbox-signals';

/**
 * Maps a real EmailEvent row into the WorkItem UI shape.
 *
 * The current schema doesn't track everything the UI can display — no
 * granular opened/acknowledged/responded timestamps, no `type` field, no
 * structured multi-level escalation ladder. Where real data exists it's
 * used as-is; where it doesn't, this is explicit about approximating
 * rather than fabricating detail that isn't actually tracked.
 */

export interface RawEmailEventForAdapter {
    id: string;
    current_state: string;
    priority: string | null;
    intent: string | null;
    subject: string | null;
    content: string | null;
    content_html: string | null;
    source: string | null;
    created_at: Date | string;
    updated_at: Date | string;
    sla_deadline: Date | string | null;
    escalation_reason: string | null;
    metadata: unknown;
    external_message_id: string;
    from_address?: string | null;
    from_name?: string | null;
    ticket_number?: number | null;
    category?: string | null;
    sla_override_status?: string | null;
    sla_override_reason?: string | null;
    sla_override_by?: string | null;
    sla_override_at?: Date | string | null;
    department?: { name: string } | null;
    assigned_user?: { full_name: string } | null;
    messages?: { direction: string; sent_at?: Date | string | null; created_at?: Date | string }[];
    // Attachments on the original inbound email itself — see schema
    // comment on EmailAttachment for why these live on the event, not a
    // message row.
    attachments?: RawEmailAttachmentForAdapter[];
    channel?: string; // EMAIL | WHATSAPP
}

function mapPriority(priority: string | null): WorkItemSummary['priority'] {
    const p = (priority ?? 'medium').toUpperCase();
    if (p === 'CRITICAL' || p === 'HIGH' || p === 'LOW') return p;
    return 'MEDIUM';
}

// current_state is EmailEvent's single lifecycle field. It conflates status
// and escalation, so we split it: `escalated` is tracked separately, and
// status is the closest honest mapping onto the accountability model.
function mapStatus(currentState: string): WorkItemStatus {
    switch (currentState) {
        case 'queued': return 'UNOPENED';
        case 'needs_attention': return 'OPENED';
        case 'processing': return 'ACKNOWLEDGED';
        case 'escalated': return 'ACKNOWLEDGED';
        case 'responded': return 'RESPONDED';
        case 'handled': return 'RESOLVED';
        case 'error': return 'UNOPENED';
        default: return 'UNOPENED';
    }
}

// The earliest real OUTBOUND send — the moment the customer actually
// received a response. Once this exists, the SLA outcome is frozen at
// that instant instead of being recomputed against the wall clock forever.
function firstResponseTimestamp(event: RawEmailEventForAdapter): number | null {
    const times = (event.messages ?? [])
        .filter((m): m is { direction: string; sent_at: Date | string } => m.direction === 'OUTBOUND' && Boolean(m.sent_at))
        .map((m) => new Date(m.sent_at).getTime());
    return times.length ? Math.min(...times) : null;
}

// There's no `type` field on EmailEvent yet — this is a heuristic derived
// from department/intent, not a stored value.
function inferType(departmentName: string | undefined, intent: string | null): WorkItemType {
    if (departmentName === 'Sales') return 'LEAD';
    const i = (intent ?? '').toLowerCase();
    if (i.includes('complaint') || i.includes('refund') || i.includes('dispute')) return 'COMPLAINT';
    return 'SUPPORT';
}

function buildSlaInstance(event: RawEmailEventForAdapter): SlaInstance {
    const now = Date.now();
    const createdAt = new Date(event.created_at).getTime();
    const dueAt = event.sla_deadline ? new Date(event.sla_deadline).getTime() : null;

    // A manual override always wins — it's the source of truth once an
    // agent has qualified the ticket by hand, and the clock freezes at
    // the moment they set it rather than continuing to run automatically.
    if (event.sla_override_status) {
        const overriddenAt = event.sla_override_at ? new Date(event.sla_override_at).getTime() : now;
        const totalMs = dueAt ? dueAt - createdAt : 0;
        const elapsedMs = overriddenAt - createdAt;
        const percentElapsed = totalMs > 0 ? Math.min(Math.max(Math.round((elapsedMs / totalMs) * 100), 0), 100) : 100;
        const status = event.sla_override_status as SlaInstance['status'];
        const isTerminal = status === 'MET' || status === 'BREACHED';

        return {
            metric: 'RESOLUTION',
            label: 'Resolution',
            startedAt: new Date(event.created_at).toISOString(),
            dueAt: dueAt ? new Date(dueAt).toISOString() : new Date(overriddenAt).toISOString(),
            completedAt: isTerminal ? new Date(overriddenAt).toISOString() : null,
            status,
            remainingMinutes: status === 'PAUSED' && dueAt ? Math.max(Math.round((dueAt - overriddenAt) / 60_000), 0) : null,
            overdueMinutes: status === 'BREACHED' && dueAt && overriddenAt > dueAt
                ? Math.round((overriddenAt - dueAt) / 60_000)
                : null,
            percentElapsed,
            isOverridden: true,
            overriddenBy: event.sla_override_by ?? null,
            overrideReason: event.sla_override_reason ?? null,
        };
    }

    if (event.current_state === 'handled') {
        return {
            metric: 'RESOLUTION',
            label: 'Resolution',
            startedAt: new Date(event.created_at).toISOString(),
            dueAt: dueAt ? new Date(dueAt).toISOString() : new Date(event.updated_at).toISOString(),
            completedAt: new Date(event.updated_at).toISOString(),
            status: 'MET',
            remainingMinutes: null,
            overdueMinutes: null,
            percentElapsed: 100,
        };
    }

    // A real response already went out — freeze the outcome at that
    // instant rather than continuing to compare against the current time.
    // A late-but-sent reply stays honestly BREACHED, not silently MET;
    // an on-time reply stays MET even hours after the fact.
    const respondedAt = firstResponseTimestamp(event);
    if (respondedAt !== null) {
        const onTime = !dueAt || respondedAt <= dueAt;
        return {
            metric: 'RESOLUTION',
            label: 'Resolution',
            startedAt: new Date(event.created_at).toISOString(),
            dueAt: dueAt ? new Date(dueAt).toISOString() : new Date(respondedAt).toISOString(),
            completedAt: new Date(respondedAt).toISOString(),
            status: onTime ? 'MET' : 'BREACHED',
            remainingMinutes: null,
            overdueMinutes: onTime || !dueAt ? null : Math.round((respondedAt - dueAt) / 60_000),
            percentElapsed: 100,
        };
    }

    if (!dueAt) {
        return {
            metric: 'RESOLUTION',
            label: 'Resolution',
            startedAt: new Date(event.created_at).toISOString(),
            dueAt: new Date(event.created_at).toISOString(),
            completedAt: null,
            status: 'RUNNING',
            remainingMinutes: null,
            overdueMinutes: null,
            percentElapsed: 0,
        };
    }

    const totalMs = dueAt - createdAt;
    const elapsedMs = now - createdAt;
    const percentElapsed = totalMs > 0 ? Math.min(Math.round((elapsedMs / totalMs) * 100), 100) : 100;

    if (now > dueAt) {
        return {
            metric: 'RESOLUTION',
            label: 'Resolution',
            startedAt: new Date(event.created_at).toISOString(),
            dueAt: new Date(dueAt).toISOString(),
            completedAt: null,
            status: 'BREACHED',
            remainingMinutes: null,
            overdueMinutes: Math.round((now - dueAt) / 60_000),
            percentElapsed: 100,
        };
    }

    return {
        metric: 'RESOLUTION',
        label: 'Resolution',
        startedAt: new Date(event.created_at).toISOString(),
        dueAt: new Date(dueAt).toISOString(),
        completedAt: null,
        status: 'RUNNING',
        remainingMinutes: Math.round((dueAt - now) / 60_000),
        overdueMinutes: null,
        percentElapsed,
    };
}

function buildEscalation(event: RawEmailEventForAdapter): EscalationChainData {
    const agentLabel = event.assigned_user ? `Assigned Agent (${event.assigned_user.full_name})` : 'Unassigned';
    const state =
        event.current_state === 'escalated' ? 'BREACHED' :
            event.current_state === 'handled' ? 'DONE' : 'ACTIVE';

    // Only one real level exists in the current data model — no fake
    // Team Lead / Manager / Admin steps, since that ladder isn't tracked.
    return {
        currentLevel: 1,
        totalLevels: 1,
        steps: [
            {
                order: 1,
                role: agentLabel,
                state,
                note: event.escalation_reason ?? undefined,
            },
        ],
    };
}

// Real IMAP sync populates from_name/from_address. Events from before that
// existed, or from paths that never had a sender (agent-composed threads),
// have neither — fall back honestly instead of fabricating a name.
const UNTRACKED_CUSTOMER_NAME = 'Unknown sender';

export function toWorkItemSummary(event: RawEmailEventForAdapter): WorkItemSummary {
    const category = isTicketCategory(event.category) ? event.category : null;
    const isWhatsApp = event.channel === 'WHATSAPP';

    // Only computed for WhatsApp — email has no reply window, and the list
    // endpoint doesn't fetch message bodies, just enough (direction,
    // created_at) for this date math.
    const window = isWhatsApp
        ? isWithin24hWindow({
              created_at: event.created_at,
              messages: (event.messages ?? [])
                  .filter((m): m is { direction: string; created_at: Date | string } => m.created_at != null)
                  .map((m) => ({ direction: m.direction, created_at: m.created_at })),
          })
        : null;

    const status = mapStatus(event.current_state);
    const sla = buildSlaInstance(event);
    const escalated = event.current_state === 'escalated';
    const assigneeName = event.assigned_user?.full_name ?? null;
    const atRisk = isAtRisk(status, sla);
    const nextAction = computeNextAction({ status, assigneeName, atRisk, escalated, remainingMinutes: sla.remainingMinutes });
    const escalationState: WorkItemSummary['escalationState'] = escalated ? 'ESCALATED' : assigneeName ? 'ACTIVE' : 'UNASSIGNED';
    const aiSignal = deriveAiSignal(event.metadata, status);
    const priority = mapPriority(event.priority);
    const needsAttention = escalated || priority === 'CRITICAL' || priority === 'HIGH' || assigneeName === null || atRisk || aiSignal !== null;

    return {
        id: event.id,
        ticketNumber: event.ticket_number ?? null,
        category,
        ticketCode: formatTicketCode(category, event.ticket_number ?? null),
        priority,
        customerName: event.from_name || event.from_address || UNTRACKED_CUSTOMER_NAME,
        customerEmail: event.from_address ?? '',
        subject: event.subject ?? '(no subject)',
        type: inferType(event.department?.name, event.intent),
        department: event.department?.name ?? 'Unassigned',
        assigneeName,
        status,
        sla,
        escalated,
        lastActivityAt: new Date(event.updated_at).toISOString(),
        connection: event.source ?? 'email',
        hasDraft: event.messages?.some((m) => m.direction === 'DRAFT') ?? false,
        isCompose: event.source === 'compose',
        channel: isWhatsApp ? 'WHATSAPP' : 'EMAIL',
        preview: isWhatsApp ? (event.content ?? '') : null,
        withinWindow: window?.withinWindow ?? null,
        windowExpiresAt: window?.expiresAt ?? null,
        windowRemainingMinutes: window
            ? Math.max(Math.round((new Date(window.expiresAt).getTime() - Date.now()) / 60_000), 0)
            : null,
        atRisk,
        nextAction,
        escalationState,
        aiSignal,
        needsAttention,
    };
}

export interface RawEmailAttachmentForAdapter {
    id: string;
    filename: string;
    content_type: string;
    size: number;
}

export interface RawEmailMessageForAdapter {
    id: string;
    direction: string;
    to_addresses: string | null;
    cc_addresses: string | null;
    bcc_addresses: string | null;
    subject: string | null;
    body_text: string | null;
    body_html: string | null;
    sent_at: Date | string | null;
    created_at: Date | string;
    attachments?: RawEmailAttachmentForAdapter[];
    delivery_status?: string | null;
}

function mapDirection(direction: string): 'INBOUND' | 'OUTBOUND' | 'INTERNAL_NOTE' | 'DRAFT' {
    if (direction === 'OUTBOUND' || direction === 'INTERNAL_NOTE' || direction === 'DRAFT') return direction;
    return 'INBOUND';
}

export interface RawWorkItemActivityForAdapter {
    id: string;
    actor_name: string;
    action: string;
    from_value: string | null;
    to_value: string | null;
    reason: string | null;
    created_at: Date | string;
}

// Human-readable label per recorded action — the raw action/from/to/reason
// fields are the source of truth (see lib/work-item-activity.ts); this is
// just how they read in the conversation timeline.
function labelForActivity(activity: RawWorkItemActivityForAdapter): string {
    switch (activity.action) {
        case 'created':
            return activity.reason ? `Ticket created — ${activity.reason}` : 'Ticket created';
        case 'assigned':
            return `Assigned to ${activity.to_value ?? 'someone'}`;
        case 'department_changed':
            return `Routed to ${activity.to_value ?? 'a department'}`;
        case 'status_changed':
            return activity.reason ?? `Status changed to ${activity.to_value ?? 'updated'}`;
        case 'escalated':
            return activity.reason ? `Escalated — ${activity.reason}` : 'Escalated';
        case 'sla_overridden':
            return activity.reason ? `SLA marked ${activity.to_value} — ${activity.reason}` : `SLA marked ${activity.to_value}`;
        case 'sla_override_cleared':
            return 'SLA override cleared';
        case 'recategorized':
            return `Ticket ID changed: ${activity.from_value ?? 'Uncategorized'} → ${activity.to_value}`;
        default:
            return activity.action;
    }
}

export function toWorkItemDetail(
    event: RawEmailEventForAdapter,
    realMessages: RawEmailMessageForAdapter[] = [],
    realActivities: RawWorkItemActivityForAdapter[] = []
): WorkItemDetail {
    const summary = toWorkItemSummary(event);
    // A compose-initiated thread (no inbound content) started with the agent,
    // not a received email — the activity label and thread should say so
    // rather than claiming an email arrived that never did.
    const startedFromCompose = event.content === null && event.source === 'compose';

    // Real activity records (see WorkItemActivity) exist for every ticket
    // created after audit logging was wired in. Older tickets have none —
    // fall back to the two events we can still honestly derive from the
    // EmailEvent row itself rather than showing an empty timeline.
    const conversation: ConversationActivityEntry[] = realActivities.length
        ? realActivities.map((activity) => ({
              id: activity.id,
              label: labelForActivity(activity),
              timestamp: new Date(activity.created_at).toISOString(),
              actor: activity.actor_name,
          }))
        : [
              {
                  id: `${event.id}-received`,
                  label: startedFromCompose ? 'Started in Stemlyn' : 'Email received',
                  timestamp: new Date(event.created_at).toISOString(),
              },
              ...(['handled', 'escalated', 'processing', 'responded'].includes(event.current_state)
                  ? [
                        {
                            id: `${event.id}-updated`,
                            label:
                                event.current_state === 'handled'
                                    ? 'Marked resolved'
                                    : event.current_state === 'responded'
                                        ? 'Response sent'
                                        : 'Status updated',
                            timestamp: new Date(event.updated_at).toISOString(),
                        },
                    ]
                  : []),
          ];

    // The original inbound email lives on EmailEvent itself (content/subject),
    // not in EmailMessage — only replies sent through the composer are
    // persisted there. Synthesize the original as the first thread entry.
    const originalMessage: EmailMessageEntry = {
        id: `${event.id}-original`,
        direction: 'INBOUND',
        toAddresses: event.source ?? '',
        ccAddresses: '',
        bccAddresses: '',
        subject: event.subject,
        bodyText: event.content ?? '(no content)',
        bodyHtml: event.content_html ?? null,
        sentAt: new Date(event.created_at).toISOString(),
        createdAt: new Date(event.created_at).toISOString(),
        attachments: (event.attachments ?? []).map((a): EmailAttachmentEntry => ({
            id: a.id,
            filename: a.filename,
            contentType: a.content_type,
            size: a.size,
        })),
    };

    const threadMessages: EmailMessageEntry[] = [
        ...(startedFromCompose ? [] : [originalMessage]),
        ...realMessages.map((m): EmailMessageEntry => ({
            id: m.id,
            direction: mapDirection(m.direction),
            toAddresses: m.to_addresses ?? '',
            ccAddresses: m.cc_addresses ?? '',
            bccAddresses: m.bcc_addresses ?? '',
            subject: m.subject,
            bodyText: m.body_text ?? '',
            bodyHtml: m.body_html,
            sentAt: m.sent_at ? new Date(m.sent_at).toISOString() : null,
            createdAt: new Date(m.created_at).toISOString(),
            attachments: (m.attachments ?? []).map((a): EmailAttachmentEntry => ({
                id: a.id,
                filename: a.filename,
                contentType: a.content_type,
                size: a.size,
            })),
            deliveryStatus: (m.delivery_status as EmailMessageEntry['deliveryStatus']) ?? null,
        })),
    ].sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());

    const firstOutbound = realMessages.find((m) => m.direction === 'OUTBOUND' && m.sent_at);
    const responseSentAt = firstOutbound?.sent_at ? new Date(firstOutbound.sent_at).toISOString() : null;
    const firstResponseMinutes = responseSentAt
        ? Math.round((new Date(responseSentAt).getTime() - new Date(event.created_at).getTime()) / 60_000)
        : null;

    // Only meaningful for WhatsApp — email has no such window, so it's
    // reported as always-open rather than requiring a channel guard at
    // every call site that reads it.
    const window = summary.channel === 'WHATSAPP'
        ? isWithin24hWindow({ created_at: event.created_at, messages: realMessages })
        : { withinWindow: true, expiresAt: null as string | null };

    return {
        ...summary,
        fromAddress: event.external_message_id,
        toAddress: event.source ?? 'email',
        bodyText: event.content ?? event.subject ?? '(no content)',
        conversation,
        slaInstances: [summary.sla],
        escalation: buildEscalation(event),
        messages: threadMessages,
        responseSentAt,
        firstResponseMinutes,
        withinWindow: window.withinWindow,
        windowExpiresAt: window.expiresAt,
    };
}
