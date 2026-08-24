// lib/ai/triage.ts
import type { KnowledgeRetriever } from './knowledge-retriever.ts';
import type { Classification } from './capabilities/risk-assessment.ts';
import type { GenerationResult, KnowledgeForPrompt } from './capabilities/reply-generation.ts';
import type { RiskAssessmentInput } from './capabilities/risk-assessment.ts';
import type { ReplyGenerationInput } from './capabilities/reply-generation.ts';
import { decideFromClassification, decideFromGeneration } from './autonomy-policy.ts';
import { validateReplyGrounding } from './validate-reply.ts';
import { assessRiskWithFallback, generateReplyWithFallback } from './manager.ts';

export interface TriageInput {
    retriever: KnowledgeRetriever;
    tenantId: string;
    channel: 'EMAIL' | 'WHATSAPP';
    subject: string | null;
    content: string;
}

export interface TriageResult {
    finalDecision: 'AUTONOMOUS' | 'HUMAN_REQUIRED';
    reason: string;
    classification: Classification | null;
    generation: GenerationResult | null;
}

/** Injectable so lib/ai/triage.test.ts can test the pipeline's branching
 *  logic without any DB access or network call — production callers
 *  never pass this second argument and get the real AIManager functions. */
export interface TriageDeps {
    assessRisk: (tenantId: string, input: RiskAssessmentInput) => Promise<Classification | null>;
    generateReply: (tenantId: string, input: ReplyGenerationInput) => Promise<GenerationResult | null>;
}

const DEFAULT_DEPS: TriageDeps = {
    assessRisk: assessRiskWithFallback,
    generateReply: generateReplyWithFallback,
};

/**
 * The whole pipeline in one place: assess risk → policy gate #1 → (only
 * if AUTONOMOUS) retrieve → generate → grounding check → policy gate #2.
 * Never throws — every failure mode (provider unavailable, malformed
 * output, no matching knowledge, a claim that trips policy) resolves to
 * HUMAN_REQUIRED with a reason, because a ticket that fails safe into
 * the existing human inbox is always an acceptable outcome; a ticket
 * that fails open into an unreviewed autonomous send is not.
 *
 * Provider resolution happens inside AIManager's assessRiskWithFallback/
 * generateReplyWithFallback (per-tenant, DB-backed, same as
 * classification) — this function has no idea which provider is active,
 * matching the reconciliation design's goal of triage being
 * provider-swappable through the same Settings page as everything else.
 */
export async function runAiTriage(input: TriageInput, deps: TriageDeps = DEFAULT_DEPS): Promise<TriageResult> {
    const classification = await deps.assessRisk(input.tenantId, {
        channel: input.channel, subject: input.subject, content: input.content,
    });
    if (!classification) {
        return {
            finalDecision: 'HUMAN_REQUIRED',
            reason: 'risk assessment unavailable',
            classification: null, generation: null,
        };
    }

    const firstGate = decideFromClassification(classification);
    if (firstGate.decision === 'HUMAN_REQUIRED') {
        return { finalDecision: 'HUMAN_REQUIRED', reason: firstGate.reason, classification, generation: null };
    }

    let knowledge: KnowledgeForPrompt[];
    try {
        knowledge = await input.retriever.retrieve(input.tenantId, classification, input.content);
    } catch (error) {
        return {
            finalDecision: 'HUMAN_REQUIRED',
            reason: `knowledge retrieval unavailable: ${error instanceof Error ? error.message : 'unknown error'}`,
            classification, generation: null,
        };
    }
    if (knowledge.length === 0) {
        return { finalDecision: 'HUMAN_REQUIRED', reason: 'no matching approved knowledge found', classification, generation: null };
    }

    const generation = await deps.generateReply(input.tenantId, {
        channel: input.channel, subject: input.subject, content: input.content, knowledge,
    });
    if (!generation) {
        return {
            finalDecision: 'HUMAN_REQUIRED',
            reason: 'reply generation unavailable',
            classification, generation: null,
        };
    }

    const grounding = validateReplyGrounding(generation, new Set(knowledge.map((k) => k.id)));
    if (!grounding.valid) {
        return { finalDecision: 'HUMAN_REQUIRED', reason: grounding.reason!, classification, generation };
    }

    const secondGate = decideFromGeneration(generation);
    if (secondGate.decision === 'HUMAN_REQUIRED') {
        return { finalDecision: 'HUMAN_REQUIRED', reason: secondGate.reason, classification, generation };
    }

    return { finalDecision: 'AUTONOMOUS', reason: secondGate.reason, classification, generation };
}
