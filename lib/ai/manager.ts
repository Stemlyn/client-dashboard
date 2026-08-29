import { prisma } from '../db.ts';
import { decryptSecret } from '../crypto.ts';
import type { AIProvider, IntakePayload, ClassificationResult } from './interfaces.ts';
import { MockProvider } from './providers/mock.ts';
import { OllamaProvider } from './providers/ollama.ts';
import { GeminiProvider } from './providers/gemini.ts';
import { GroqProvider } from './providers/groq.ts';
import { NoOpProvider } from './providers/noop.ts';
import { classify } from './capabilities/classification.ts';
import { assessRisk, type RiskAssessmentInput, type Classification } from './capabilities/risk-assessment.ts';
import { generateReply, type ReplyGenerationInput, type GenerationResult } from './capabilities/reply-generation.ts';
import { summarizeKnowledge, type SummarizationInput, type SummarizationResult } from './capabilities/knowledge-summarization.ts';

const CLASSIFY_TIMEOUT_MS = 15_000;

export interface AIProviderConfigLike {
    provider_name: string;
    encrypted_api_key: string | null;
    api_host: string | null;
    model_name: string | null;
}

/**
 * Pure: given a config row (or null, meaning nothing is active for this
 * tenant), returns the matching provider instance. No I/O — this is the
 * piece that's actually worth unit testing; the DB fetch around it
 * (getActiveProvider below) is a thin, untested wrapper, same split as
 * lib/imap-folder-sync.ts's resolveFolderSyncTargets vs lib/imap-poll.ts.
 */
export function buildProvider(config: AIProviderConfigLike | null): AIProvider {
    if (!config) return new NoOpProvider();

    switch (config.provider_name) {
        case 'mock':
            return new MockProvider();
        case 'ollama':
            return new OllamaProvider({
                host: config.api_host ?? undefined,
                model: config.model_name ?? undefined,
            });
        case 'gemini':
            if (!config.encrypted_api_key) return new NoOpProvider();
            try {
                return new GeminiProvider({
                    apiKey: decryptSecret(config.encrypted_api_key),
                    model: config.model_name ?? undefined,
                });
            } catch (error) {
                console.error('Failed to construct GeminiProvider (corrupted stored credential?), falling back to NoOp:', error);
                return new NoOpProvider();
            }
        case 'groq':
            if (!config.encrypted_api_key) return new NoOpProvider();
            try {
                return new GroqProvider({
                    apiKey: decryptSecret(config.encrypted_api_key),
                    model: config.model_name ?? undefined,
                });
            } catch (error) {
                console.error('Failed to construct GroqProvider (corrupted stored credential?), falling back to NoOp:', error);
                return new NoOpProvider();
            }
        default:
            return new NoOpProvider();
    }
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`Timed out after ${timeoutMs}ms`)), timeoutMs);
        promise.then(
            (value) => { clearTimeout(timer); resolve(value); },
            (error) => { clearTimeout(timer); reject(error); }
        );
    });
}

/**
 * Runs classify() with a timeout, and falls back to NoOpProvider's result
 * — never an unhandled rejection — if the provider throws or doesn't
 * respond in time. This is the "the system degrades gracefully" guarantee
 * from the design doc, and every caller goes through it regardless of
 * which provider is active.
 */
export async function classifyWithProvider(
    provider: AIProvider,
    payload: IntakePayload,
    timeoutMs: number = CLASSIFY_TIMEOUT_MS
): Promise<ClassificationResult> {
    try {
        return await withTimeout(classify(provider, payload), timeoutMs);
    } catch (error) {
        console.error(`AI provider "${provider.name}" failed, falling back to NoOp:`, error);
        try {
            return await classify(new NoOpProvider(), payload);
        } catch {
            return {
                phase: 'General Communications' as const,
                category: 'unclassified',
                priority: 'Medium' as const,
                confidence_score: 0,
                detected_intent: 'unknown',
                entities: {},
                suggested_actions: ['Route to a human for review'],
                provider_meta: { provider_name: 'none', latency_ms: 0 },
            };
        }
    }
}

/**
 * Same timeout/fallback shape as classifyWithProvider, but the safe
 * fallback here is `null` — there is no safe synthetic "risk
 * assessment" to fabricate, and the caller (lib/ai/triage.ts) already
 * treats a missing risk assessment as an immediate HUMAN_REQUIRED,
 * matching the fail-closed philosophy this whole system is built on.
 */
export async function assessRiskWithProvider(
    provider: AIProvider,
    input: RiskAssessmentInput,
    timeoutMs: number = CLASSIFY_TIMEOUT_MS
): Promise<Classification | null> {
    try {
        return await withTimeout(assessRisk(provider, input), timeoutMs);
    } catch (error) {
        console.error(`AI provider "${provider.name}" failed during risk assessment:`, error);
        return null;
    }
}

/**
 * DB-fetching wrapper — same untested-by-design shape as
 * classifyWithFallback below it.
 */
export async function assessRiskWithFallback(tenantId: string, input: RiskAssessmentInput): Promise<Classification | null> {
    const provider = await getActiveProvider(tenantId);
    return assessRiskWithProvider(provider, input);
}

/**
 * Same timeout/fallback shape as assessRiskWithProvider: `null` on any
 * failure, no synthetic fallback reply is ever fabricated. The caller
 * (triage.ts) already treats a missing generation result as
 * HUMAN_REQUIRED.
 */
export async function generateReplyWithProvider(
    provider: AIProvider,
    input: ReplyGenerationInput,
    timeoutMs: number = CLASSIFY_TIMEOUT_MS
): Promise<GenerationResult | null> {
    try {
        return await withTimeout(generateReply(provider, input), timeoutMs);
    } catch (error) {
        console.error(`AI provider "${provider.name}" failed during reply generation:`, error);
        return null;
    }
}

/** DB-fetching wrapper — same untested-by-design shape as the others. */
export async function generateReplyWithFallback(tenantId: string, input: ReplyGenerationInput): Promise<GenerationResult | null> {
    const provider = await getActiveProvider(tenantId);
    return generateReplyWithProvider(provider, input);
}

/**
 * DB-fetching wrapper — reads fresh on every call, no caching, so a
 * Settings-page change takes effect on the very next call with no
 * invalidation logic needed.
 */
export async function getActiveProvider(tenantId: string): Promise<AIProvider> {
    const config = await prisma.aiProviderConfig.findFirst({
        where: { tenant_id: tenantId, is_active: true },
    });
    return buildProvider(config);
}

/**
 * Convenience wrapper combining the two pieces above for callers that
 * just want "classify this for this tenant, safely."
 */
export async function classifyWithFallback(
    tenantId: string,
    payload: IntakePayload
): Promise<ClassificationResult> {
    const provider = await getActiveProvider(tenantId);
    return classifyWithProvider(provider, payload);
}

/**
 * Same timeout/fallback shape as generateReplyWithProvider: `null` on
 * any failure (provider down, timeout, malformed output). Callers
 * (the Knowledge Base extract-pdf/extract-url routes) treat `null` as
 * "fall back to the raw extracted text" — summarization is a
 * convenience, never a hard requirement for saving a knowledge item.
 */
export async function summarizeKnowledgeWithProvider(
    provider: AIProvider,
    input: SummarizationInput,
    timeoutMs: number = CLASSIFY_TIMEOUT_MS
): Promise<SummarizationResult | null> {
    try {
        return await withTimeout(summarizeKnowledge(provider, input), timeoutMs);
    } catch (error) {
        console.error(`AI provider "${provider.name}" failed during knowledge summarization:`, error);
        return null;
    }
}

/** DB-fetching wrapper — same untested-by-design shape as the others. */
export async function summarizeKnowledgeWithFallback(tenantId: string, input: SummarizationInput): Promise<SummarizationResult | null> {
    const provider = await getActiveProvider(tenantId);
    return summarizeKnowledgeWithProvider(provider, input);
}
