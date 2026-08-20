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

export interface AIProvider {
    readonly name: string;
    classify(payload: IntakePayload): Promise<ClassificationResult>;
    healthCheck(): Promise<boolean>;
}
