import { useQuery } from '@tanstack/react-query';

async function fetchEscalations() {
    const response = await fetch('/api/escalations');
    if (!response.ok) {
        throw new Error('Network response was not ok');
    }
    return response.json();
}

// Polls so lists/dashboards using this hook pick up new escalations
// without requiring a manual reload — this app has no push/websocket
// layer, so short polling is the honest "live" available today.
const LIVE_REFETCH_INTERVAL_MS = 30_000;

export function useEscalations() {
    return useQuery({
        queryKey: ['escalations'],
        queryFn: fetchEscalations,
        refetchInterval: LIVE_REFETCH_INTERVAL_MS,
    });
}
