import { testImapConnection } from '@/lib/imap-test';

/**
 * POST /api/settings/email-connections/test-imap
 *
 * Stateless connectivity test — used by the "Test Connection" button on the
 * Add Email Connection form before anything is saved. Nothing is persisted
 * here; it just proves the credentials work.
 */
export async function POST(request: Request) {
    try {
        const { host, port, username, password } = await request.json();

        if (!host || !port || !username || !password) {
            return Response.json({ error: 'host, port, username, and password are required' }, { status: 400 });
        }

        const result = await testImapConnection({ host, port: Number(port), username, password });

        if (!result.success) {
            return Response.json({ success: false, error: result.error }, { status: 200 });
        }

        return Response.json({ success: true }, { status: 200 });
    } catch (error) {
        console.error('IMAP test error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
