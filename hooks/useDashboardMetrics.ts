import { useQuery } from '@tanstack/react-query';

export interface DashboardMetrics {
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

async function fetchDashboardMetrics(): Promise<{ data: DashboardMetrics }> {
    const response = await fetch('/api/dashboard/metrics');
    if (!response.ok) {
        throw new Error('Network response was not ok');
    }
    return response.json();
}

export function useDashboardMetrics() {
    return useQuery({
        queryKey: ['dashboard-metrics'],
        queryFn: fetchDashboardMetrics,
    });
}
