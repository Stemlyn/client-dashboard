import { useQuery } from '@tanstack/react-query';
import type { WorkItemDetail } from '@/types/work-item';

async function fetchWorkItem(id: string): Promise<{ data: WorkItemDetail }> {
    const response = await fetch(`/api/work-items/${id}`);
    if (!response.ok) {
        throw new Error('Network response was not ok');
    }
    return response.json();
}

export function useWorkItem(id: string) {
    return useQuery({
        queryKey: ['work-item', id],
        queryFn: () => fetchWorkItem(id),
        enabled: Boolean(id),
        refetchInterval: 10_000,
    });
}
