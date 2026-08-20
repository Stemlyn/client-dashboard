import type { AIProvider, IntakePayload, ClassificationResult } from '../interfaces';

const URGENCY_PATTERN = /\b(urgent|asap|immediately|critical|down|emergency)\b/i;
const CAREERS_PATTERN = /\b(career|careers|resume|cv|hiring|job opening|job application|open position|apply for)\b/i;
const SALES_PATTERN = /\b(price|pricing|demo|quote|purchase|buy|trial)\b/i;
const SUPPORT_PATTERN = /\b(bug|broken|refund|complaint|error|not working|issue)\b/i;

interface MockClassification {
    phase: ClassificationResult['phase'];
    category: string;
    detected_intent: string;
    suggested_actions: string[];
}

function classifyText(text: string): MockClassification {
    if (CAREERS_PATTERN.test(text)) {
        return {
            phase: 'General Communications',
            category: 'HR/Careers',
            detected_intent: 'job_application',
            suggested_actions: ['Forward to HR', 'Send acknowledgment'],
        };
    }
    if (SALES_PATTERN.test(text)) {
        return {
            phase: 'Leads',
            category: 'Sales Inquiry',
            detected_intent: 'purchase_interest',
            suggested_actions: ['Assign to sales rep', 'Send pricing info'],
        };
    }
    if (SUPPORT_PATTERN.test(text)) {
        return {
            phase: 'Support',
            category: 'Bug Report',
            detected_intent: 'reporting_issue',
            suggested_actions: ['Assign to support agent', 'Create ticket'],
        };
    }
    return {
        phase: 'Support',
        category: 'General Inquiry',
        detected_intent: 'general_question',
        suggested_actions: ['Route to appropriate team'],
    };
}

/**
 * Deterministic, no network call — same input always produces the same
 * output. Used for local development and as a safe thing to activate
 * before anyone configures a real provider, so the rest of the app has
 * something realistic to react to without Ollama/Gemini/Groq running.
 */
export class MockProvider implements AIProvider {
    readonly name = 'mock';
    private readonly latencyMs: number;

    constructor(options: { latencyMs?: number } = {}) {
        this.latencyMs = options.latencyMs ?? 200;
    }

    async classify(payload: IntakePayload): Promise<ClassificationResult> {
        const start = Date.now();
        if (this.latencyMs > 0) {
            await new Promise((resolve) => setTimeout(resolve, this.latencyMs));
        }

        const text = payload.content.raw_text;
        const isUrgent = URGENCY_PATTERN.test(text);
        const classification = classifyText(text);
        const priority: ClassificationResult['priority'] = isUrgent
            ? 'High'
            : classification.phase === 'Leads'
                ? 'Medium'
                : 'Low';

        return {
            phase: classification.phase,
            category: classification.category,
            priority,
            confidence_score: 0.75,
            detected_intent: classification.detected_intent,
            entities: isUrgent ? { urgency_reason: 'Detected urgency keyword in message' } : {},
            suggested_actions: classification.suggested_actions,
            provider_meta: {
                provider_name: 'mock',
                latency_ms: Date.now() - start,
            },
        };
    }

    async healthCheck(): Promise<boolean> {
        return true;
    }
}
