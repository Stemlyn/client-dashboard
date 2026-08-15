/**
 * Runs once when the Next.js server boots. Used here to schedule the SLA
 * escalation sweep and the real IMAP inbound sync locally (see
 * lib/automation.ts / api/emails/check-sla and lib/imap-poll.ts). In
 * production both responsibilities should move to external cron/workers
 * hitting their respective endpoints instead of in-process intervals.
 */
export async function register() {
    if (process.env.NEXT_RUNTIME !== 'nodejs') return;

    const globalForBackground = globalThis as unknown as {
        slaIntervalStarted?: boolean;
        imapPollIntervalStarted?: boolean;
    };

    if (!globalForBackground.slaIntervalStarted) {
        globalForBackground.slaIntervalStarted = true;
        const { runSlaSweep } = await import('@/lib/automation');
        const SWEEP_INTERVAL_MS = 60_000;

        setInterval(() => {
            runSlaSweep(process.env.NEXT_PUBLIC_MOCK_TENANT_ID).catch((err) => {
                console.error('SLA sweep failed:', err);
            });
        }, SWEEP_INTERVAL_MS);
    }

    if (!globalForBackground.imapPollIntervalStarted) {
        globalForBackground.imapPollIntervalStarted = true;
        const { pollAllConnections } = await import('@/lib/imap-poll');
        const POLL_INTERVAL_MS = 30_000;

        setInterval(() => {
            pollAllConnections(process.env.NEXT_PUBLIC_MOCK_TENANT_ID).catch((err) => {
                console.error('IMAP poll failed:', err);
            });
        }, POLL_INTERVAL_MS);
    }
}
