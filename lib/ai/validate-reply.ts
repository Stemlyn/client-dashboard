// lib/ai/validate-reply.ts
import type { GenerationResult } from './capabilities/reply-generation.ts';

export interface ValidationResult {
    valid: boolean;
    reason?: string;
}

const MAX_REPLY_LENGTH = 2000;

/**
 * Grounding + length checks only — the semantic claim checks (does this
 * reply promise a refund, etc.) live in autonomy-policy.ts's
 * decideFromGeneration, which reads the model's own self-reported
 * `claims` rather than pattern-matching this text. Keeping those two
 * concerns separate is deliberate: this file never needs to change if
 * the claim categories evolve.
 */
export function validateReplyGrounding(generation: GenerationResult, approvedKnowledgeIds: Set<string>): ValidationResult {
    if (generation.sourceKnowledgeIds.length === 0) {
        return { valid: false, reason: 'reply cites no knowledge sources' };
    }
    const unapproved = generation.sourceKnowledgeIds.filter((id) => !approvedKnowledgeIds.has(id));
    if (unapproved.length > 0) {
        return { valid: false, reason: `reply cites ids that are not approved knowledge: ${unapproved.join(', ')}` };
    }
    if (generation.replyText.length > MAX_REPLY_LENGTH) {
        return { valid: false, reason: `reply exceeds max length of ${MAX_REPLY_LENGTH} characters` };
    }
    return { valid: true };
}
