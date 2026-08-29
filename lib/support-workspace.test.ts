// lib/support-workspace.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupSupportTickets } from './support-workspace.ts';
import type { WorkItemSummary } from '../types/work-item.ts';

function makeItem(overrides: Partial<WorkItemSummary> = {}): WorkItemSummary {
    return {
        id: 'id-1',
        ticketNumber: 1001,
        category: 'SUPPORT',
        ticketCode: 'STM-SUPP-0001',
        priority: 'MEDIUM',
        customerName: 'A Customer',
        customerEmail: 'customer@example.com',
        subject: 'A subject',
        type: 'SUPPORT',
        department: 'Customer Support',
        assigneeName: null,
        status: 'OPENED',
        sla: {
            metric: 'FIRST_RESPONSE', label: 'First response', startedAt: '2026-08-01T00:00:00Z',
            dueAt: '2026-08-02T00:00:00Z', completedAt: null, status: 'RUNNING',
            remainingMinutes: 60, overdueMinutes: null, percentElapsed: 50,
        },
        escalated: false,
        lastActivityAt: '2026-08-01T00:00:00Z',
        hasDraft: false,
        isCompose: false,
        channel: 'EMAIL',
        preview: null,
        withinWindow: null,
        windowExpiresAt: null,
        windowRemainingMinutes: null,
        atRisk: false,
        nextAction: null,
        escalationState: 'ACTIVE',
        aiSignal: null,
        needsAttention: false,
        ...overrides,
    };
}

test('groupSupportTickets: filters out anything that is not category SUPPORT', () => {
    const items = [
        makeItem({ id: 'a', category: 'SUPPORT' }),
        makeItem({ id: 'b', category: 'SALES' }),
        makeItem({ id: 'c', category: 'LEAD' }),
        makeItem({ id: 'd', category: null }),
    ];
    const groups = groupSupportTickets(items);
    const allTicketIds = groups.flatMap((g) => [...g.openTickets, ...g.resolvedTickets]).map((t) => t.id);
    assert.deepEqual(allTicketIds, ['a']);
});

test('groupSupportTickets: groups tickets by customerEmail', () => {
    const items = [
        makeItem({ id: 'a', customerEmail: 'x@example.com', customerName: 'X' }),
        makeItem({ id: 'b', customerEmail: 'x@example.com', customerName: 'X' }),
        makeItem({ id: 'c', customerEmail: 'y@example.com', customerName: 'Y' }),
    ];
    const groups = groupSupportTickets(items);
    assert.equal(groups.length, 2);
    const xGroup = groups.find((g) => g.customerEmail === 'x@example.com')!;
    assert.equal(xGroup.openTickets.length, 2);
});

test('groupSupportTickets: a missing/empty customerEmail buckets under "Unknown sender", not one group per ticket', () => {
    const items = [
        makeItem({ id: 'a', customerEmail: '', customerName: '' }),
        makeItem({ id: 'b', customerEmail: '', customerName: '' }),
    ];
    const groups = groupSupportTickets(items);
    assert.equal(groups.length, 1);
    assert.equal(groups[0].customerName, 'Unknown sender');
    assert.equal(groups[0].openTickets.length, 2);
});

test('groupSupportTickets: splits RESOLVED and CLOSED into resolvedTickets, everything else into openTickets', () => {
    const items = [
        makeItem({ id: 'a', status: 'OPENED' }),
        makeItem({ id: 'b', status: 'ACKNOWLEDGED' }),
        makeItem({ id: 'c', status: 'RESPONDED' }),
        makeItem({ id: 'd', status: 'RESOLVED' }),
        makeItem({ id: 'e', status: 'CLOSED' }),
    ];
    const groups = groupSupportTickets(items);
    assert.equal(groups.length, 1);
    assert.deepEqual(groups[0].openTickets.map((t) => t.id).sort(), ['a', 'b', 'c']);
    assert.deepEqual(groups[0].resolvedTickets.map((t) => t.id).sort(), ['d', 'e']);
});

test('groupSupportTickets: sorts tickets within a group by lastActivityAt descending', () => {
    const items = [
        makeItem({ id: 'old', lastActivityAt: '2026-08-01T00:00:00Z' }),
        makeItem({ id: 'new', lastActivityAt: '2026-08-03T00:00:00Z' }),
        makeItem({ id: 'mid', lastActivityAt: '2026-08-02T00:00:00Z' }),
    ];
    const groups = groupSupportTickets(items);
    assert.deepEqual(groups[0].openTickets.map((t) => t.id), ['new', 'mid', 'old']);
});

test('groupSupportTickets: sorts groups themselves by their most recent activity descending', () => {
    const items = [
        makeItem({ id: 'a', customerEmail: 'stale@example.com', customerName: 'Stale', lastActivityAt: '2026-08-01T00:00:00Z' }),
        makeItem({ id: 'b', customerEmail: 'fresh@example.com', customerName: 'Fresh', lastActivityAt: '2026-08-05T00:00:00Z' }),
    ];
    const groups = groupSupportTickets(items);
    assert.deepEqual(groups.map((g) => g.customerEmail), ['fresh@example.com', 'stale@example.com']);
});

test('groupSupportTickets: a group\'s most-recent-activity considers both open and resolved tickets', () => {
    const items = [
        makeItem({ id: 'a', customerEmail: 'x@example.com', customerName: 'X', status: 'OPENED', lastActivityAt: '2026-08-01T00:00:00Z' }),
        makeItem({ id: 'b', customerEmail: 'x@example.com', customerName: 'X', status: 'RESOLVED', lastActivityAt: '2026-08-10T00:00:00Z' }),
        makeItem({ id: 'c', customerEmail: 'y@example.com', customerName: 'Y', status: 'OPENED', lastActivityAt: '2026-08-05T00:00:00Z' }),
    ];
    const groups = groupSupportTickets(items);
    // x's resolved ticket (Aug 10) is more recent than y's open ticket (Aug 5),
    // so x sorts first even though the most-recent activity was on a resolved ticket.
    assert.deepEqual(groups.map((g) => g.customerEmail), ['x@example.com', 'y@example.com']);
});

test('groupSupportTickets: an empty input returns an empty array', () => {
    assert.deepEqual(groupSupportTickets([]), []);
});

test('groupSupportTickets: falls back to a non-empty customerName from any ticket in the group, not just the most recent', () => {
    const items = [
        makeItem({ id: 'a', customerEmail: 'x@example.com', customerName: 'Real Name', lastActivityAt: '2026-08-01T00:00:00Z' }),
        makeItem({ id: 'b', customerEmail: 'x@example.com', customerName: '', lastActivityAt: '2026-08-05T00:00:00Z' }),
    ];
    const groups = groupSupportTickets(items);
    assert.equal(groups.length, 1);
    assert.equal(groups[0].customerName, 'Real Name');
});

test('groupSupportTickets: groups by email case-insensitively', () => {
    const items = [
        makeItem({ id: 'a', customerEmail: 'Jane@Example.com', customerName: 'Jane' }),
        makeItem({ id: 'b', customerEmail: 'jane@example.com', customerName: 'Jane' }),
    ];
    const groups = groupSupportTickets(items);
    assert.equal(groups.length, 1);
    assert.equal(groups[0].openTickets.length, 2);
});

test('groupSupportTickets: exposes mostRecentActivityAt as the actual most recent timestamp across open and resolved tickets', () => {
    const items = [
        makeItem({ id: 'a', customerEmail: 'x@example.com', customerName: 'X', status: 'OPENED', lastActivityAt: '2026-08-01T00:00:00Z' }),
        makeItem({ id: 'b', customerEmail: 'x@example.com', customerName: 'X', status: 'RESOLVED', lastActivityAt: '2026-08-10T00:00:00Z' }),
        makeItem({ id: 'c', customerEmail: 'y@example.com', customerName: 'Y', status: 'OPENED', lastActivityAt: '2026-08-05T00:00:00Z' }),
    ];
    const groups = groupSupportTickets(items);
    assert.equal(groups[0].mostRecentActivityAt, '2026-08-10T00:00:00Z');
});
