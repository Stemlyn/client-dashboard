import { useQuery } from '@tanstack/react-query';

export type DashboardRangePreset = 'day' | 'week' | 'month' | 'year';
export type DashboardRange = DashboardRangePreset | { preset: 'custom'; from: string; to: string };

export interface DashboardMetrics {
    range: string;
    windowStart: string;
    windowEnd: string;
    totalVolume: number;
    volumeTrendPct: number | null;
    automationRate: number;
    automationRateTrendPts: number;
    riskLevel: 'None' | 'Low' | 'Medium' | 'High';
    atRiskCount: number;
    openCount: number;
    avgResponseMinutes: number | null;
    avgResponseTrendMinutes: number | null;
}

function rangeToQuery(range: DashboardRange): string {
    if (typeof range === 'string') return `range=${range}`;
    return `range=custom&from=${encodeURIComponent(range.from)}&to=${encodeURIComponent(range.to)}`;
}

async function fetchDashboardMetrics(range: DashboardRange): Promise<{ data: DashboardMetrics }> {
    const response = await fetch(`/api/dashboard/metrics?${rangeToQuery(range)}`);
    if (!response.ok) {
        throw new Error('Network response was not ok');
    }
    return response.json();
}

// Polls on an interval so the dashboard stays current without a manual
// reload when new mail arrives — this app has no push/websocket layer, so
// short polling is the honest "live" this can offer today.
const LIVE_REFETCH_INTERVAL_MS = 30_000;

export function useDashboardMetrics(range: DashboardRange = 'week') {
    const key = typeof range === 'string' ? range : `custom:${range.from}:${range.to}`;
    return useQuery({
        queryKey: ['dashboard-metrics', key],
        queryFn: () => fetchDashboardMetrics(range),
        refetchInterval: LIVE_REFETCH_INTERVAL_MS,
    });
}
