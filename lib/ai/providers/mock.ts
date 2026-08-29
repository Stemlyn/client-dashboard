import type { AIProvider, ModelExecutionRequest } from '../interfaces';

const URGENCY_PATTERN = /\b(urgent|asap|immediately|critical|down|emergency)\b/i;
const CAREERS_PATTERN = /\b(career|careers|resume|cv|hiring|job opening|job application|open position|apply for)\b/i;
const SALES_PATTERN = /\b(price|pricing|demo|quote|purchase|buy|trial)\b/i;
const SUPPORT_PATTERN = /\b(bug|broken|refund|complaint|error|not working|issue)\b/i;
const COMPLAINT_PATTERN = /\b(complain|complaint|nobody has helped|still unresolved|three times)\b/i;

interface MockClassification {
    phase: 'Leads' | 'Support' | 'General Communications';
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

function mockClassify(userPrompt: string): string {
    const isUrgent = URGENCY_PATTERN.test(userPrompt);
    const classification = classifyText(userPrompt);
    const priority = isUrgent ? 'High' : classification.phase === 'Leads' ? 'Medium' : 'Low';

    return JSON.stringify({
        phase: classification.phase,
        category: classification.category,
        priority,
        confidence_score: 0.75,
        detected_intent: classification.detected_intent,
        entities: isUrgent ? { urgency_reason: 'Detected urgency keyword in message' } : {},
        suggested_actions: classification.suggested_actions,
    });
}

function mockAssessRisk(userPrompt: string): string {
    const isComplaint = COMPLAINT_PATTERN.test(userPrompt);
    const classification = classifyText(userPrompt);
    const intent = classification.phase === 'Leads' ? 'LEAD' : classification.phase === 'General Communications' ? 'GENERAL' : isComplaint ? 'COMPLAINT' : 'SUPPORT';

    return JSON.stringify({
        intent,
        priority: isComplaint ? 'HIGH' : 'MEDIUM',
        sentiment: isComplaint ? 'NEGATIVE' : 'NEUTRAL',
        urgency: isComplaint ? 'HIGH' : 'LOW',
        customerImpact: isComplaint ? 'HIGH' : 'LOW',
        revenueRelevance: intent === 'LEAD' ? 'MEDIUM' : 'LOW',
        confidence: 0.9,
        risk: {
            level: isComplaint ? 'HIGH' : 'LOW',
            criticality: isComplaint ? 'HIGH' : 'LOW',
            financialCommitment: false,
            legalCommitment: false,
            securityAction: false,
            complaint: isComplaint,
            contractChange: false,
        },
    });
}

function mockGenerateReply(userPrompt: string): string {
    const idMatch = userPrompt.match(/\[([^\]]+)\]/);
    const knowledgeId = idMatch ? idMatch[1] : null;

    if (!knowledgeId) {
        return JSON.stringify({
            replyText: '',
            sourceKnowledgeIds: [],
            claims: {
                financialCommitment: false,
                refundPromise: false,
                discountOffer: false,
                legalCommitment: false,
                securityAction: false,
                contractChange: false,
            },
        });
    }

    return JSON.stringify({
        replyText: `Thanks for reaching out — based on our records: ${knowledgeId} covers this. Let us know if you need anything else.`,
        sourceKnowledgeIds: [knowledgeId],
        claims: {
            financialCommitment: false,
            refundPromise: false,
            discountOffer: false,
            legalCommitment: false,
            securityAction: false,
            contractChange: false,
        },
    });
}

function mockSummarizeKnowledge(userPrompt: string): string {
    const match = userPrompt.match(/"""\n([\s\S]*?)\n"""/);
    const rawText = (match ? match[1] : '').trim();
    if (rawText.length === 0) {
        return JSON.stringify({ summary: '' });
    }
    const condensed = rawText.length > 300 ? `${rawText.slice(0, 300)}…` : rawText;
    return JSON.stringify({ summary: condensed });
}

/**
 * Deterministic, no network call — same input always produces the same
 * output, for every capability. Used for local development and as a
 * safe thing to activate before anyone configures a real provider, so
 * the rest of the app has something realistic to react to. Mock is the
 * one provider that reads `capability` — the 4 others either ignore it
 * (NoOp) or genuinely can't see it (the 3 network providers never
 * receive STEMLYN-specific fields at all, see their own files).
 */
export class MockProvider implements AIProvider {
    readonly name = 'mock';
    private readonly latencyMs: number;

    constructor(options: { latencyMs?: number } = {}) {
        this.latencyMs = options.latencyMs ?? 200;
    }

    async execute(request: ModelExecutionRequest): Promise<string> {
        if (this.latencyMs > 0) {
            await new Promise((resolve) => setTimeout(resolve, this.latencyMs));
        }

        switch (request.capability) {
            case 'classification':
                return mockClassify(request.userPrompt);
            case 'risk_assessment':
                return mockAssessRisk(request.userPrompt);
            case 'reply_generation':
                return mockGenerateReply(request.userPrompt);
            case 'knowledge_summarization':
                return mockSummarizeKnowledge(request.userPrompt);
        }
    }

    async healthCheck(): Promise<boolean> {
        return true;
    }
}
