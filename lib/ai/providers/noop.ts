import type { AIProvider, IntakePayload, ClassificationResult } from '../interfaces';

/**
 * The safe default and fallback target. Always resolves immediately with
 * a result that routes everything to a human — never throws, never calls
 * out to anything. AIManager falls back to this whenever the configured
 * provider is missing, misconfigured, or fails.
 */
export class NoOpProvider implements AIProvider {
    readonly name = 'none';

    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- signature must match AIProvider.classify
    async classify(payload: IntakePayload): Promise<ClassificationResult> {
        return {
            phase: 'General Communications',
            category: 'unclassified',
            priority: 'Medium',
            confidence_score: 0,
            detected_intent: 'unknown',
            entities: {},
            suggested_actions: ['Route to a human for review'],
            provider_meta: {
                provider_name: 'none',
                latency_ms: 0,
            },
        };
    }

    async healthCheck(): Promise<boolean> {
        return false;
    }
}
