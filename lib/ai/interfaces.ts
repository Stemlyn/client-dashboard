export interface IntakePayload {
    id: string;
    channel: 'email' | 'whatsapp' | 'form' | 'ad_lead' | 'chatbot' | 'manual';
    sender: {
        id: string;
        name?: string;
        email?: string;
        phone?: string;
    };
    content: {
        raw_text: string;
        subject?: string;
        attachments?: { filename: string; mimeType: string }[];
    };
    timestamp: string;
}

export interface ClassificationResult {
    phase: 'Leads' | 'Support' | 'General Communications';
    category: string;
    priority: 'Low' | 'Medium' | 'High';
    confidence_score: number;
    detected_intent: string;
    entities: {
        deal_size_hint?: string;
        timeline?: string;
        urgency_reason?: string;
        [key: string]: unknown;
    };
    suggested_actions: string[];
    provider_meta: {
        provider_name: string;
        model_name?: string;
        latency_ms: number;
    };
}

export type AICapability = 'classification' | 'risk_assessment' | 'reply_generation' | 'knowledge_summarization';

export interface ModelExecutionRequest {
    capability: AICapability;
    systemPrompt: string;
    userPrompt: string;
    timeoutMs?: number;
}

/**
 * Normalized model execution — the provider's ONLY job is "send this
 * prompt to my vendor's API, return the raw text response." It never
 * knows what STEMLYN is asking for; that's the AI Capability Services'
 * job (lib/ai/capabilities/). `capability` exists purely for Mock/NoOp
 * to stay realistic without a network call — the 3 real network
 * providers (Ollama/Gemini/Groq) ignore it entirely.
 */
export interface AIProvider {
    readonly name: string;
    execute(request: ModelExecutionRequest): Promise<string>;
    healthCheck(): Promise<boolean>;
}
