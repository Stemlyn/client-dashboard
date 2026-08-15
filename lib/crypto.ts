import crypto from 'crypto';

/**
 * AES-256-GCM encryption for stored mailbox credentials.
 *
 * Key comes from EMAIL_CREDENTIALS_ENCRYPTION_KEY (32-byte hex, generate with
 * `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`).
 * Never log or return decrypted values outside of the server-side code path
 * that actually needs to open the mailbox connection.
 */

function getKey(): Buffer {
    const hex = process.env.EMAIL_CREDENTIALS_ENCRYPTION_KEY;
    if (!hex || hex.length !== 64) {
        throw new Error(
            'EMAIL_CREDENTIALS_ENCRYPTION_KEY must be set to a 32-byte hex string (64 hex characters).'
        );
    }
    return Buffer.from(hex, 'hex');
}

// Encrypted format: iv(12 bytes) + authTag(16 bytes) + ciphertext, all hex-joined with ':'
export function encryptSecret(plaintext: string): string {
    const key = getKey();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const authTag = cipher.getAuthTag();
    return [iv.toString('hex'), authTag.toString('hex'), encrypted.toString('hex')].join(':');
}

export function decryptSecret(stored: string): string {
    const key = getKey();
    const [ivHex, authTagHex, dataHex] = stored.split(':');
    if (!ivHex || !authTagHex || !dataHex) {
        throw new Error('Malformed encrypted credential.');
    }
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(authTagHex, 'hex'));
    const decrypted = Buffer.concat([decipher.update(Buffer.from(dataHex, 'hex')), decipher.final()]);
    return decrypted.toString('utf8');
}
