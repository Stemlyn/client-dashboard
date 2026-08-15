const WINDOW_HOURS = 24;

export interface WindowCheckMessage {
    direction: string;
    created_at: Date | string;
}

export interface WindowCheckEvent {
    created_at: Date | string;
    messages?: WindowCheckMessage[];
}

export interface WindowStatus {
    withinWindow: boolean;
    expiresAt: string; // ISO timestamp the free-form reply window closes at
}

/**
 * Meta only allows free-form text replies within 24h of the customer's
 * last inbound message — outside that, a send must be a pre-approved
 * template message (not supported yet, see WhatsApp integration plan).
 * Pure date math, no I/O, so both the send route (hard gate) and the
 * composer (advance warning) can call it with the same result.
 *
 * The original inbound message of a WhatsApp thread lives on the
 * EmailEvent itself (content/created_at), not as an EmailMessage row —
 * same synthesis lib/work-item-adapter.ts does — so with no messages yet,
 * the event's own created_at is the last-inbound timestamp.
 */
export function isWithin24hWindow(event: WindowCheckEvent, now: Date = new Date()): WindowStatus {
    const inboundTimestamps = (event.messages ?? [])
        .filter((m) => m.direction === 'INBOUND')
        .map((m) => new Date(m.created_at).getTime());

    const lastInboundMs = Math.max(new Date(event.created_at).getTime(), ...inboundTimestamps);
    const expiresAtMs = lastInboundMs + WINDOW_HOURS * 60 * 60 * 1000;

    return {
        withinWindow: now.getTime() < expiresAtMs,
        expiresAt: new Date(expiresAtMs).toISOString(),
    };
}
