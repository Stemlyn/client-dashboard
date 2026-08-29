// lib/knowledge-url-guard.ts
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

/**
 * SSRF guard for the Knowledge Base URL extractor (POST
 * /api/settings/knowledge/extract-url): that endpoint fetches an
 * arbitrary URL supplied by an authenticated SUPER_ADMIN, from the
 * server. Without this check, that endpoint could be used to probe or
 * reach internal services — including cloud metadata endpoints like
 * 169.254.169.254, which often expose real secrets.
 *
 * This covers the guardrails the design spec calls for (scheme,
 * private/reserved/loopback/link-local IPv4 ranges, common IPv6
 * loopback/private prefixes) — it is deliberately not an exhaustive
 * SSRF-hardening implementation (it doesn't handle IPv4-mapped IPv6
 * addresses, unusual decimal/octal/hex IP encodings, or DNS-rebinding
 * races between this check and the actual fetch). That's an accepted
 * scope limit for an admin-only convenience feature already gated
 * behind SUPER_ADMIN, not an oversight.
 */
export class UnsafeUrlError extends Error {}

function ipToInt(ip: string): number {
    return ip.split('.').reduce((acc, octet) => ((acc << 8) + Number(octet)) | 0, 0) >>> 0;
}

const PRIVATE_IPV4_RANGES: [number, number][] = [
    [ipToInt('10.0.0.0'), ipToInt('10.255.255.255')],
    [ipToInt('172.16.0.0'), ipToInt('172.31.255.255')],
    [ipToInt('192.168.0.0'), ipToInt('192.168.255.255')],
    [ipToInt('127.0.0.0'), ipToInt('127.255.255.255')],
    [ipToInt('169.254.0.0'), ipToInt('169.254.255.255')],
];

function isPrivateIPv4(ip: string): boolean {
    const value = ipToInt(ip);
    return PRIVATE_IPV4_RANGES.some(([start, end]) => value >= start && value <= end);
}

function isPrivateIPv6(ip: string): boolean {
    const lower = ip.toLowerCase();
    return lower === '::1' || lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80');
}

/** Strips the enclosing [] the WHATWG URL parser keeps on IPv6 hostnames. */
function stripBrackets(hostname: string): string {
    return hostname.replace(/^\[/, '').replace(/\]$/, '');
}

/**
 * Throws UnsafeUrlError if the URL isn't safe to fetch server-side.
 * On success, returns the parsed URL (so the caller doesn't have to
 * re-parse it). The DNS lookup (for a real hostname, not an IP
 * literal) happens here, before any request reaches the resolved
 * address.
 */
export async function assertSafeUrl(rawUrl: string): Promise<URL> {
    let url: URL;
    try {
        url = new URL(rawUrl);
    } catch {
        throw new UnsafeUrlError('Not a valid URL');
    }

    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        throw new UnsafeUrlError('Only http/https URLs are allowed');
    }

    const hostname = stripBrackets(url.hostname);
    if (hostname === 'localhost') {
        throw new UnsafeUrlError('URL resolves to a disallowed host');
    }

    const ipVersion = isIP(hostname);
    const addresses: string[] = [];
    if (ipVersion !== 0) {
        addresses.push(hostname);
    } else {
        const results = await lookup(hostname, { all: true });
        addresses.push(...results.map((r) => r.address));
    }

    for (const address of addresses) {
        const version = isIP(address);
        if (version === 4 && isPrivateIPv4(address)) {
            throw new UnsafeUrlError('URL resolves to a private/reserved IP address');
        }
        if (version === 6 && isPrivateIPv6(address)) {
            throw new UnsafeUrlError('URL resolves to a private/reserved IP address');
        }
    }

    return url;
}
