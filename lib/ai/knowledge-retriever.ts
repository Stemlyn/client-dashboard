// lib/ai/knowledge-retriever.ts
import { prisma } from '../db.ts';
import type { Classification } from './capabilities/risk-assessment.ts';
import type { KnowledgeForPrompt } from './capabilities/reply-generation.ts';

/**
 * V1 → keyword/category (this file). V2 → semantic search. V3 → hybrid +
 * reranking. Nothing outside this file needs to change when that happens.
 */
export interface KnowledgeRetriever {
    retrieve(tenantId: string, classification: Classification, rawMessage: string): Promise<KnowledgeForPrompt[]>;
}

interface ScorableItem {
    id: string;
    title: string;
    content: string;
    category: string;
}

/** Exported for unit testing in isolation from the database. */
export function scoreKnowledgeMatch(item: ScorableItem, query: string): number {
    const queryWords = new Set(query.toLowerCase().split(/\W+/).filter((w) => w.length > 2));
    const itemWords = `${item.title} ${item.content}`.toLowerCase().split(/\W+/);
    let score = 0;
    for (const word of itemWords) {
        if (queryWords.has(word)) score += 1;
    }
    return score;
}

const MIN_MATCH_SCORE = 2;
const MAX_RESULTS = 3;

export class KeywordKnowledgeRetriever implements KnowledgeRetriever {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- signature must match KnowledgeRetriever.retrieve; classification isn't used by the V1 keyword scorer
    async retrieve(tenantId: string, classification: Classification, rawMessage: string): Promise<KnowledgeForPrompt[]> {
        const items = await prisma.knowledgeItem.findMany({
            where: { tenant_id: tenantId, status: 'APPROVED' },
            select: { id: true, title: true, content: true, category: true },
        });

        const scored = items
            .map((item) => ({ item, score: scoreKnowledgeMatch(item, rawMessage) }))
            .filter(({ score }) => score >= MIN_MATCH_SCORE)
            .sort((a, b) => b.score - a.score)
            .slice(0, MAX_RESULTS);

        return scored.map(({ item }) => ({ id: item.id, title: item.title, content: item.content }));
    }
}
