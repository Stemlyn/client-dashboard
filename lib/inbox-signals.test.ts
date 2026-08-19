// lib/inbox-signals.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isAtRisk, computeNextAction, deriveAiSignal } from './inbox-signals.ts';
import type { SlaInstance, WorkItemStatus } from '../types/work-item.ts';

function fakeSla(overrides: Partial<SlaInstance> = {}): SlaInstance {
    return {
        metric: 'RESOLUTION', label: 'Resolution',
        startedAt: '2026-08-19T00:00:00.000Z', dueAt: '2026-08-20T00:00:00.000Z',
        completedAt: null, status: 'RUNNING',
        remainingMinutes: 360, overdueMinutes: null, percentElapsed: 50,
        ...overrides,
    };
}

test('isAtRisk: true when unopened and 75%+ elapsed', () => {
    assert.equal(isAtRisk('UNOPENED', fakeSla({ percentElapsed: 75 })), true);
});

test('isAtRisk: true when opened (not yet acknowledged) and 75%+ elapsed', () => {
    assert.equal(isAtRisk('OPENED', fakeSla({ percentElapsed: 90 })), true);
});

test('isAtRisk: false when under 75% elapsed', () => {
    assert.equal(isAtRisk('UNOPENED', fakeSla({ percentElapsed: 74 })), false);
});

test('isAtRisk: false once acknowledged, even if elapsed is high', () => {
    assert.equal(isAtRisk('ACKNOWLEDGED', fakeSla({ percentElapsed: 95 })), false);
});

test('isAtRisk: false when SLA is not RUNNING (already breached/met)', () => {
    assert.equal(isAtRisk('UNOPENED', fakeSla({ status: 'BREACHED', percentElapsed: 100 })), false);
    assert.equal(isAtRisk('UNOPENED', fakeSla({ status: 'MET', percentElapsed: 100 })), false);
});

test('computeNextAction: unopened + unassigned -> Assign', () => {
    const result = computeNextAction({ status: 'UNOPENED', assigneeName: null, atRisk: false, escalated: false, remainingMinutes: 300 });
    assert.deepEqual(result, { label: 'Assign', dueInMinutes: null });
});

test('computeNextAction: at risk -> Respond, due in remaining minutes', () => {
    const result = computeNextAction({ status: 'OPENED', assigneeName: 'Rohan', atRisk: true, escalated: false, remainingMinutes: 42 });
    assert.deepEqual(result, { label: 'Respond — at risk', dueInMinutes: 42 });
});

test('computeNextAction: escalated (and not at-risk) -> Reassign or resolve escalation', () => {
    const result = computeNextAction({ status: 'ACKNOWLEDGED', assigneeName: 'Rohan', atRisk: false, escalated: true, remainingMinutes: 100 });
    assert.deepEqual(result, { label: 'Reassign or resolve escalation', dueInMinutes: null });
});

test('computeNextAction: unopened + assigned -> Open and respond', () => {
    const result = computeNextAction({ status: 'UNOPENED', assigneeName: 'Rohan', atRisk: false, escalated: false, remainingMinutes: 500 });
    assert.deepEqual(result, { label: 'Open and respond', dueInMinutes: 500 });
});

test('computeNextAction: stable ticket (responded, no risk, no escalation) -> null', () => {
    const result = computeNextAction({ status: 'RESPONDED', assigneeName: 'Rohan', atRisk: false, escalated: false, remainingMinutes: null });
    assert.equal(result, null);
});

test('computeNextAction: rule order — at-risk takes priority over plain unopened+assigned', () => {
    const result = computeNextAction({ status: 'UNOPENED', assigneeName: 'Rohan', atRisk: true, escalated: false, remainingMinutes: 10 });
    assert.deepEqual(result, { label: 'Respond — at risk', dueInMinutes: 10 });
});

test('deriveAiSignal: null when metadata has no ai_classification', () => {
    assert.equal(deriveAiSignal(null, 'UNOPENED'), null);
    assert.equal(deriveAiSignal({}, 'UNOPENED'), null);
    assert.equal(deriveAiSignal({ ai_classification: null }, 'UNOPENED'), null);
});

test('deriveAiSignal: null when ai_classification is malformed', () => {
    assert.equal(deriveAiSignal({ ai_classification: 'not an object' }, 'UNOPENED'), null);
    assert.equal(deriveAiSignal({ ai_classification: { intent: 'LEAD' } }, 'UNOPENED'), null); // missing confidence/risk
});

test('deriveAiSignal: complaint flag -> ESCALATION RISK, regardless of confidence', () => {
    const classification = { intent: 'SUPPORT', confidence: 0.4, risk: { complaint: true, securityAction: false, legalCommitment: false, financialCommitment: false } };
    assert.deepEqual(deriveAiSignal({ ai_classification: classification }, 'OPENED'), { label: 'ESCALATION RISK', detail: 'Complaint detected' });
});

test('deriveAiSignal: restricted-action flags -> REQUIRES REVIEW (checked before HIGH INTENT/SAFE)', () => {
    const classification = { intent: 'LEAD', confidence: 0.9, risk: { complaint: false, securityAction: true, legalCommitment: false, financialCommitment: false } };
    assert.deepEqual(deriveAiSignal({ ai_classification: classification }, 'UNOPENED'), { label: 'REQUIRES REVIEW', detail: 'Restricted-action flag set' });
});

test('deriveAiSignal: high-confidence LEAD pre-response -> HIGH INTENT', () => {
    const classification = { intent: 'LEAD', confidence: 0.85, risk: { complaint: false, securityAction: false, legalCommitment: false, financialCommitment: false } };
    assert.deepEqual(deriveAiSignal({ ai_classification: classification }, 'OPENED'), { label: 'HIGH INTENT', detail: 'Lead — no response yet' });
});

test('deriveAiSignal: LEAD but already responded -> not HIGH INTENT (falls through to SAFE FOR TIER-1)', () => {
    const classification = { intent: 'LEAD', confidence: 0.85, risk: { complaint: false, securityAction: false, legalCommitment: false, financialCommitment: false } };
    assert.deepEqual(deriveAiSignal({ ai_classification: classification }, 'RESPONDED'), { label: 'SAFE FOR TIER-1', detail: 'Matches approved knowledge pattern' });
});

test('deriveAiSignal: high confidence, no risk flags, not a lead -> SAFE FOR TIER-1', () => {
    const classification = { intent: 'SUPPORT', confidence: 0.95, risk: { complaint: false, securityAction: false, legalCommitment: false, financialCommitment: false } };
    assert.deepEqual(deriveAiSignal({ ai_classification: classification }, 'UNOPENED'), { label: 'SAFE FOR TIER-1', detail: 'Matches approved knowledge pattern' });
});

test('deriveAiSignal: low confidence, no risk flags -> null (ambiguous, not worth surfacing)', () => {
    const classification = { intent: 'SUPPORT', confidence: 0.5, risk: { complaint: false, securityAction: false, legalCommitment: false, financialCommitment: false } };
    assert.equal(deriveAiSignal({ ai_classification: classification }, 'UNOPENED'), null);
});

test('deriveAiSignal: null when a risk field is present but wrong type', () => {
    const classification = { intent: 'SUPPORT', confidence: 0.9, risk: { complaint: 'true', securityAction: false, legalCommitment: false, financialCommitment: false } };
    assert.equal(deriveAiSignal({ ai_classification: classification }, 'UNOPENED'), null);
});

test('computeNextAction: rule order — escalated takes priority over plain unopened+assigned', () => {
    const result = computeNextAction({ status: 'UNOPENED', assigneeName: 'Rohan', atRisk: false, escalated: true, remainingMinutes: 200 });
    assert.deepEqual(result, { label: 'Reassign or resolve escalation', dueInMinutes: null });
});

test('deriveAiSignal: confidence exactly at threshold (0.8) counts as high confidence', () => {
    const classification = { intent: 'SUPPORT', confidence: 0.8, risk: { complaint: false, securityAction: false, legalCommitment: false, financialCommitment: false } };
    assert.deepEqual(deriveAiSignal({ ai_classification: classification }, 'UNOPENED'), { label: 'SAFE FOR TIER-1', detail: 'Matches approved knowledge pattern' });
});

test('deriveAiSignal: confidence just under threshold (0.79) does not count as high confidence', () => {
    const classification = { intent: 'SUPPORT', confidence: 0.79, risk: { complaint: false, securityAction: false, legalCommitment: false, financialCommitment: false } };
    assert.equal(deriveAiSignal({ ai_classification: classification }, 'UNOPENED'), null);
});

test('deriveAiSignal: null when confidence is NaN or Infinity', () => {
    const base = { intent: 'SUPPORT', risk: { complaint: false, securityAction: false, legalCommitment: false, financialCommitment: false } };
    assert.equal(deriveAiSignal({ ai_classification: { ...base, confidence: NaN } }, 'UNOPENED'), null);
    assert.equal(deriveAiSignal({ ai_classification: { ...base, confidence: Infinity } }, 'UNOPENED'), null);
});
