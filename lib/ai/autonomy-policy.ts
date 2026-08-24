// lib/ai/autonomy-policy.ts
import type { Classification } from './capabilities/risk-assessment.ts';
import type { GenerationResult } from './capabilities/reply-generation.ts';

export type AutonomyDecision = 'AUTONOMOUS' | 'HUMAN_REQUIRED';

export interface PolicyResult {
    decision: AutonomyDecision;
    reason: string;
}

const MIN_CONFIDENCE = 0.8;

/**
 * Pure, no I/O, fully deterministic. This is the ONLY thing that grants
 * permission to proceed — the model's own confidence is never sufficient
 * on its own. Runs twice per ticket: once here (before spending a second
 * model call generating text for something that might not even be
 * eligible), once via decideFromGeneration (before actually sending).
 *
 * Every guard below denies on anything that isn't provably safe (`!== false`
 * / whitelist / finite-number checks), not just on the literal unsafe value —
 * types are erased at runtime, so a bad cast or a caller bug must still fail
 * closed to HUMAN_REQUIRED rather than silently reading as falsy/safe.
 *
 * Also hard-denies when the classification came from the Mock (development)
 * provider — Mock's output is deterministic but fabricated (not real
 * inference), so it must never be treated as customer-safe just because it
 * reports high confidence and clean risk flags.
 *
 * `reason` reflects only the first-detected trigger (short-circuit on first
 * match); when multiple conditions are true simultaneously, the others are
 * not listed. This is a deliberate simplification, not a gap — the decision
 * itself is still correctly HUMAN_REQUIRED whenever any condition matches.
 */
export function decideFromClassification(classification: Classification): PolicyResult {
    const { risk, priority, confidence } = classification;

    if (risk.complaint !== false) return { decision: 'HUMAN_REQUIRED', reason: 'complaint flag set' };
    if (risk.financialCommitment !== false) return { decision: 'HUMAN_REQUIRED', reason: 'financial commitment risk flag set' };
    if (risk.legalCommitment !== false) return { decision: 'HUMAN_REQUIRED', reason: 'legal commitment risk flag set' };
    if (risk.securityAction !== false) return { decision: 'HUMAN_REQUIRED', reason: 'security action risk flag set' };
    if (risk.contractChange !== false) return { decision: 'HUMAN_REQUIRED', reason: 'contract change risk flag set' };
    if (classification.provider_meta.provider_name === 'mock') {
        return { decision: 'HUMAN_REQUIRED', reason: 'active provider is Mock (development) — autonomous sending is disabled for non-production providers' };
    }
    if (priority !== 'HIGH' && priority !== 'MEDIUM' && priority !== 'LOW') {
        return { decision: 'HUMAN_REQUIRED', reason: `priority is ${priority}` };
    }
    if (!Number.isFinite(confidence) || confidence < MIN_CONFIDENCE) {
        return { decision: 'HUMAN_REQUIRED', reason: `confidence ${confidence} below ${MIN_CONFIDENCE} threshold` };
    }

    return { decision: 'AUTONOMOUS', reason: 'no policy rule denied autonomy' };
}

/**
 * Second gate, run on the model's self-reported claims about the reply it
 * just wrote — not on the raw text.
 *
 * Same fail-closed contract as decideFromClassification: each claim guard
 * denies on anything that isn't provably `false`, so a malformed or
 * partially-populated GenerationResult can never read as safe. `reason`
 * likewise reflects only the first-detected trigger — a documented
 * simplification, not a silent gap.
 */
export function decideFromGeneration(generation: GenerationResult): PolicyResult {
    if (generation.sourceKnowledgeIds.length === 0) {
        return { decision: 'HUMAN_REQUIRED', reason: 'reply cites no approved knowledge source' };
    }
    const { claims } = generation;
    if (claims.financialCommitment !== false) return { decision: 'HUMAN_REQUIRED', reason: 'reply makes a financial commitment' };
    if (claims.refundPromise !== false) return { decision: 'HUMAN_REQUIRED', reason: 'reply promises a refund' };
    if (claims.discountOffer !== false) return { decision: 'HUMAN_REQUIRED', reason: 'reply offers a discount' };
    if (claims.legalCommitment !== false) return { decision: 'HUMAN_REQUIRED', reason: 'reply makes a legal commitment' };
    if (claims.securityAction !== false) return { decision: 'HUMAN_REQUIRED', reason: 'reply takes a security action' };
    if (claims.contractChange !== false) return { decision: 'HUMAN_REQUIRED', reason: 'reply changes contract terms' };

    return { decision: 'AUTONOMOUS', reason: 'reply is grounded and makes no restricted claims' };
}
