// lib/ai/run-triage-for-event.ts
import { prisma } from '@/lib/db';
import { KeywordKnowledgeRetriever } from './knowledge-retriever';
import { runAiTriage } from './triage';
import { sendViaConnectedMailbox } from '@/lib/smtp-send';
import { sendViaWhatsApp } from '@/lib/whatsapp-send';
import { recordActivity } from '@/lib/work-item-activity';
import type { Classification } from './capabilities/risk-assessment';

const POLICY_VERSION = 'tier1-v1';

const INTENT_TO_DEPARTMENT_NAME: Partial<Record<Classification['intent'], string>> = {
    LEAD: 'Sales',
    BILLING: 'Customer Support',
    SUPPORT: 'Customer Support',
    COMPLAINT: 'Customer Support',
};
const DEPARTMENT_REASSIGN_MIN_CONFIDENCE = 0.8;

async function applyClassificationToRouting(eventId: string, tenantId: string, classification: Classification): Promise<{ department_id?: string; priority: string }> {
    const data: { department_id?: string; priority: string } = {
        priority: classification.priority.toLowerCase(),
    };

    const departmentName = INTENT_TO_DEPARTMENT_NAME[classification.intent];
    if (departmentName && classification.confidence >= DEPARTMENT_REASSIGN_MIN_CONFIDENCE) {
        const department = await prisma.department.findFirst({ where: { tenant_id: tenantId, name: departmentName } });
        if (department) data.department_id = department.id;
    }

    return data;
}

/**
 * Called from the ingest path (lib/ingest-email.ts / lib/ingest-whatsapp.ts,
 * see Task 16) after a new EmailEvent is created. Unlike an earlier version
 * of this file, this never constructs its own provider — runAiTriage
 * resolves the tenant's active provider internally via AIManager, same
 * DB-backed config every other AI capability in this app uses. Whichever
 * provider is configured in Settings → AI Provider is what triage uses too.
 */
export async function runTriageForEvent(eventId: string, tenantId: string): Promise<void> {
    const event = await prisma.emailEvent.findUnique({ where: { id: eventId } });
    if (!event || !event.content) return;

    // Guard against double-invocation (retry, admin reprocess, race): once an
    // AI-authored EmailMessage exists for this event, triage has already run
    // to completion — never re-classify or re-send for the same ticket.
    const alreadyHandled = await prisma.emailMessage.findFirst({
        where: { email_event_id: eventId, author_type: 'AI' },
    });
    if (alreadyHandled) return;

    const retriever = new KeywordKnowledgeRetriever();

    const result = await runAiTriage({
        retriever, tenantId,
        channel: event.channel === 'WHATSAPP' ? 'WHATSAPP' : 'EMAIL',
        subject: event.subject, content: event.content,
    }).catch((error) => {
        console.error('AI triage failed unexpectedly:', error);
        return null;
    });

    if (result?.classification) {
        const routing = await applyClassificationToRouting(eventId, tenantId, result.classification);
        // WhatsApp events stash the raw Meta fragment (sticker/location/etc.)
        // in this same Json column — merge in the classification rather than
        // clobbering whatever's already there.
        const existingMetadata =
            event.metadata && typeof event.metadata === 'object' && !Array.isArray(event.metadata)
                ? (event.metadata as Record<string, unknown>)
                : {};
        await prisma.emailEvent.update({
            where: { id: eventId },
            data: {
                metadata: { ...existingMetadata, ai_classification: result.classification } as object,
                handled_by: result.finalDecision === 'AUTONOMOUS' ? 'ai' : 'human',
                ...routing,
            },
        });
    }

    if (!result || result.finalDecision !== 'AUTONOMOUS' || !result.generation) {
        if (result) {
            // 'escalated' is the closest existing WorkItemActivityAction —
            // lib/work-item-activity.ts's union has no ai-specific values,
            // and it's a pre-existing production file this task doesn't
            // own (see app/api/escalations/actions/route.ts for the same
            // action used on human-triggered escalations). The AI-specific
            // detail lives in `reason`.
            await recordActivity({
                tenantId, emailEventId: eventId, action: 'escalated',
                reason: `AI triage did not send autonomously: ${result.reason}`,
            });
        }
        return;
    }

    // `from_address` is nullable in the schema (a malformed inbound `From:`
    // header, for email) — an `!` assertion wouldn't change that at runtime,
    // it would just hide a silently-failed send behind a ticket misleadingly
    // marked `handled_by: 'ai'`. Escalate explicitly instead.
    if (!event.from_address) {
        await recordActivity({
            tenantId, emailEventId: eventId, action: 'escalated',
            reason: 'AI triage classification was AUTONOMOUS-eligible but ticket has no from_address to reply to',
        });
        return;
    }
    const fromAddress = event.from_address;

    const isWhatsApp = event.channel === 'WHATSAPP';
    let whatsAppExternalId: string | undefined;
    const sendResult = isWhatsApp
        ? await sendViaWhatsApp(tenantId, { to: fromAddress, text: result.generation.replyText }, undefined).then((r) => {
              whatsAppExternalId = r.externalMessageId;
              return r;
          })
        : await sendViaConnectedMailbox(tenantId, {
              to: fromAddress,
              subject: event.subject ? `Re: ${event.subject}` : '(no subject)',
              text: result.generation.replyText,
          }, undefined);

    // A real send can succeed and then have its own persistence fail (the
    // message row, the state update, the activity log). That must not leave
    // a customer-facing reply with zero audit trail — so the create through
    // the final recordActivity call is one unit: on any failure inside it,
    // still write an (honest, failure-noting) activity record.
    try {
        const message = await prisma.emailMessage.create({
            data: {
                email_event_id: eventId,
                direction: 'OUTBOUND',
                to_addresses: fromAddress,
                subject: isWhatsApp ? null : (event.subject ? `Re: ${event.subject}` : '(no subject)'),
                body_text: result.generation.replyText,
                sent_at: sendResult.sent ? new Date() : null,
                author_type: 'AI',
                ai_model: result.classification?.provider_meta.provider_name ?? 'unknown',
                ai_confidence: result.classification?.confidence ?? null,
                ai_knowledge_ids: result.generation.sourceKnowledgeIds,
                ai_policy_version: POLICY_VERSION,
                external_message_id: isWhatsApp ? whatsAppExternalId : null,
                delivery_status: isWhatsApp && sendResult.sent ? 'SENT' : null,
            },
        });

        if (sendResult.sent) {
            await prisma.emailEvent.update({ where: { id: eventId }, data: { current_state: 'responded' } });
        }

        // 'status_changed' is the closest existing WorkItemActivityAction —
        // see the comment above on the escalation path for why this call
        // site adapts to lib/work-item-activity.ts's existing union rather
        // than the other way around.
        await recordActivity({
            tenantId, emailEventId: eventId, action: 'status_changed',
            toValue: sendResult.sent ? 'Responded (AI)' : 'AI reply saved (not sent)',
            reason: `Autonomous Tier-1 reply ${sendResult.sent ? 'sent' : 'saved but not sent'} (message ${message.id}, confidence ${result.classification?.confidence})`,
        });
    } catch (error) {
        console.error('Failed to persist AI-sent message/activity for event', eventId, error);
        await recordActivity({
            tenantId, emailEventId: eventId, action: 'status_changed',
            toValue: 'AI reply persistence failed',
            reason: `Autonomous Tier-1 reply ${sendResult.sent ? 'was sent' : 'was attempted'} but failed to fully persist: ${error instanceof Error ? error.message : 'unknown error'}`,
        }).catch(() => {});
    }
}
