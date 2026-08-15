import { runSlaSweep } from '@/lib/automation';

/**
 * POST /api/emails/check-sla
 *
 * Sweeps for email_events past their SLA deadline and marks them escalated.
 * Meant to be called on an interval (see instrumentation.ts for the local
 * dev scheduler) or by an external cron in production.
 */
export async function POST() {
    try {
        const tenantId = process.env.NEXT_PUBLIC_MOCK_TENANT_ID;
        const escalated = await runSlaSweep(tenantId);
        return Response.json({ escalated_count: escalated.length, data: escalated });
    } catch (error) {
        console.error('SLA check error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
