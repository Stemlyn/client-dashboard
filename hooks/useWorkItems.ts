import { useQuery } from '@tanstack/react-query';
import type { WorkItemSummary } from '@/types/work-item';

async function fetchWorkItems(): Promise<{ data: WorkItemSummary[] }> {
    const response = await fetch('/api/work-items');
    if (!response.ok) {
        throw new Error('Network response was not ok');
    }
    return response.json();
}

export function useWorkItems() {
    return useQuery({
        queryKey: ['work-items'],
        queryFn: fetchWorkItems,
        refetchInterval: 10_000,
    });
}
