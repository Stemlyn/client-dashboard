import type { AIProvider, ModelExecutionRequest } from '../interfaces';

/**
 * The safe default and fallback target. Always resolves immediately with
 * a JSON "null" — every capability service treats that as "no real
 * answer, use my own safe default" (a NoOp-classification result, a
 * HUMAN_REQUIRED risk assessment, no generated reply). Never throws,
 * never calls out to anything. AIManager falls back to this whenever the
 * configured provider is missing, misconfigured, or fails.
 */
export class NoOpProvider implements AIProvider {
    readonly name = 'none';

    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- signature must match AIProvider.execute
    async execute(request: ModelExecutionRequest): Promise<string> {
        return 'null';
    }

    async healthCheck(): Promise<boolean> {
        return false;
    }
}
