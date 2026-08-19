// lib/inbox-signals.ts
//
// Pure, no I/O — every signal here is a deterministic function of data the
// caller already has. Nothing in this file talks to Prisma or fetch.
import type { SlaInstance, WorkItemStatus } from '../types/work-item.ts';

const AT_RISK_THRESHOLD_PERCENT = 75;
const PRE_RESPONSE_STATUSES: WorkItemStatus[] = ['UNOPENED', 'OPENED', 'ACKNOWLEDGED'];

/**
 * "At risk" is a fixed-threshold proxy, not a prediction — Stemlyn has no
 * historical response-time data to predict from (see
 * docs/superpowers/specs/2026-08-18-inbox-operational-intelligence-design.md).
 * A ticket the agent hasn't acted on yet, with most of its SLA window gone,
 * is worth surfacing before the deadline actually breaches.
 */
export function isAtRisk(status: WorkItemStatus, sla: SlaInstance): boolean {
    if (sla.status !== 'RUNNING') return false;
    if (status !== 'UNOPENED' && status !== 'OPENED') return false;
    return sla.percentElapsed >= AT_RISK_THRESHOLD_PERCENT;
}

export interface NextAction {
    label: string;
    dueInMinutes: number | null;
}

export interface NextActionInput {
    status: WorkItemStatus;
    assigneeName: string | null;
    atRisk: boolean;
    escalated: boolean;
    remainingMinutes: number | null;
}

/**
 * Deterministic rules, not AI-generated per-ticket — first match wins.
 * Order matters: at-risk (time-critical) is checked before the generic
 * unopened+assigned case, so a ticket that's both unopened AND at-risk
 * gets the more urgent framing.
 */
export function computeNextAction(input: NextActionInput): NextAction | null {
    if (input.status === 'UNOPENED' && input.assigneeName === null) {
        return { label: 'Assign', dueInMinutes: null };
    }
    if (input.atRisk) {
        return { label: 'Respond — at risk', dueInMinutes: input.remainingMinutes };
    }
    if (input.escalated) {
        return { label: 'Reassign or resolve escalation', dueInMinutes: null };
    }
    if (input.status === 'UNOPENED') {
        return { label: 'Open and respond', dueInMinutes: input.remainingMinutes };
    }
    return null;
}

export interface AiSignal {
    label: string;
    detail: string;
}

interface RiskFlagsLike {
    complaint: boolean;
    securityAction: boolean;
    legalCommitment: boolean;
    financialCommitment: boolean;
}

interface ClassificationLike {
    intent: string;
    confidence: number;
    risk: RiskFlagsLike;
}

function isRiskFlagsLike(value: unknown): value is RiskFlagsLike {
    if (!value || typeof value !== 'object') return false;
    const r = value as Record<string, unknown>;
    return (
        typeof r.complaint === 'boolean' &&
        typeof r.securityAction === 'boolean' &&
        typeof r.legalCommitment === 'boolean' &&
        typeof r.financialCommitment === 'boolean'
    );
}

/**
 * Loose, display-only validation — unlike the AI triage policy engine's
 * runtime validators (lib/ai/types.ts on the AI-triage branch), a malformed
 * or missing classification here just means "show no badge," never a wrong
 * autonomous action. Undefined/absent metadata is the expected case for
 * every ticket until the AI-triage branch merges, and for any ticket that
 * branch's triage pipeline never classified (e.g. a WhatsApp threaded
 * reply) — never fabricate a badge for those, just return null.
 */
function parseClassification(metadata: unknown): ClassificationLike | null {
    if (!metadata || typeof metadata !== 'object') return null;
    const m = metadata as Record<string, unknown>;
    const raw = m.ai_classification;
    if (!raw || typeof raw !== 'object') return null;
    const c = raw as Record<string, unknown>;
    if (typeof c.intent !== 'string') return null;
    if (typeof c.confidence !== 'number' || !Number.isFinite(c.confidence)) return null;
    if (!isRiskFlagsLike(c.risk)) return null;
    return { intent: c.intent, confidence: c.confidence, risk: c.risk as RiskFlagsLike };
}

const HIGH_CONFIDENCE_THRESHOLD = 0.8;

/**
 * `metadata` is EmailEvent.metadata (a Json? column) exactly as it comes
 * back from Prisma — untyped at this boundary by design, since this
 * sub-project doesn't own that column's shape (see design doc's
 * "AI Signal" section on why that's the correct integration point).
 */
export function deriveAiSignal(metadata: unknown, status: WorkItemStatus): AiSignal | null {
    const classification = parseClassification(metadata);
    if (!classification) return null;

    if (classification.risk.complaint) {
        return { label: 'ESCALATION RISK', detail: 'Complaint detected' };
    }
    if (classification.risk.securityAction || classification.risk.legalCommitment || classification.risk.financialCommitment) {
        return { label: 'REQUIRES REVIEW', detail: 'Restricted-action flag set' };
    }
    if (classification.intent === 'LEAD' && classification.confidence >= HIGH_CONFIDENCE_THRESHOLD && PRE_RESPONSE_STATUSES.includes(status)) {
        return { label: 'HIGH INTENT', detail: 'Lead — no response yet' };
    }
    if (classification.confidence >= HIGH_CONFIDENCE_THRESHOLD) {
        return { label: 'SAFE FOR TIER-1', detail: 'Matches approved knowledge pattern' };
    }
    return null;
}
