import { useQuery } from '@tanstack/react-query';

async function fetchEmails() {
    const response = await fetch('/api/emails');
    if (!response.ok) {
        throw new Error('Network response was not ok');
    }
    return response.json();
}

// Polls so lists/dashboards using this hook pick up new inbound mail
// without requiring a manual reload — this app has no push/websocket
// layer, so short polling is the honest "live" available today.
const LIVE_REFETCH_INTERVAL_MS = 30_000;

export function useEmails() {
    return useQuery({
        queryKey: ['emails'],
        queryFn: fetchEmails,
        refetchInterval: LIVE_REFETCH_INTERVAL_MS,
    });
}
