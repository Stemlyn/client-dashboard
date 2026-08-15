import tls from 'tls';

export interface ImapTestParams {
    host: string;
    port: number;
    username: string;
    password: string;
}

export interface ImapTestResult {
    success: boolean;
    error?: string;
}

function imapEscape(str: string): string {
    return `"${str.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/**
 * Attempts a real IMAP LOGIN over TLS and reports success/failure.
 * No message data is fetched — this only proves the mailbox is reachable
 * and the credentials are valid, same as scripts/test-imap-connection.js.
 */
export function testImapConnection({ host, port, username, password }: ImapTestParams): Promise<ImapTestResult> {
    return new Promise((resolve) => {
        let settled = false;
        const finish = (result: ImapTestResult) => {
            if (settled) return;
            settled = true;
            resolve(result);
        };

        let buffer = '';
        let stage: 'greeting' | 'login' = 'greeting';

        const socket = tls.connect({ host, port, timeout: 10_000 });
        socket.setEncoding('utf8');

        socket.on('data', (chunk: string) => {
            buffer += chunk;

            if (stage === 'greeting' && buffer.includes('\r\n')) {
                stage = 'login';
                socket.write(`A1 LOGIN ${imapEscape(username)} ${imapEscape(password)}\r\n`);
                buffer = '';
            } else if (stage === 'login' && /A1 (OK|NO|BAD)/.test(buffer)) {
                if (/A1 OK/.test(buffer)) {
                    socket.write('A2 LOGOUT\r\n');
                    setTimeout(() => socket.end(), 200);
                    finish({ success: true });
                } else {
                    const reasonMatch = buffer.match(/A1 (NO|BAD)(.*)/);
                    socket.end();
                    finish({ success: false, error: reasonMatch ? reasonMatch[0].trim() : 'Login rejected' });
                }
            }
        });

        socket.on('error', (err: Error) => {
            finish({ success: false, error: err.message });
        });

        socket.setTimeout(10_000, () => {
            socket.destroy();
            finish({ success: false, error: 'Connection timed out after 10s' });
        });
    });
}
