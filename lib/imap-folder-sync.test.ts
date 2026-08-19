import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveFolderSyncTargets } from './imap-folder-sync.ts';

test('zero mappings: syncs INBOX only, using the connection cursor', () => {
    const targets = resolveFolderSyncTargets({ last_synced_uid: 42 }, []);
    assert.deepEqual(targets, [
        { folderPath: 'INBOX', sinceUid: 42, cursorTarget: { type: 'connection' } },
    ]);
});

test('zero mappings, never-synced connection: sinceUid is null', () => {
    const targets = resolveFolderSyncTargets({ last_synced_uid: null }, []);
    assert.deepEqual(targets, [
        { folderPath: 'INBOX', sinceUid: null, cursorTarget: { type: 'connection' } },
    ]);
});

test('mappings exist: only enabled ones are synced', () => {
    const targets = resolveFolderSyncTargets(
        { last_synced_uid: 999 },
        [
            { id: 'm1', folder_path: 'INBOX', enabled: true, last_synced_uid: 10 },
            { id: 'm2', folder_path: 'INBOX/Sales', enabled: false, last_synced_uid: null },
            { id: 'm3', folder_path: 'INBOX/Support', enabled: true, last_synced_uid: 5 },
        ]
    );
    assert.deepEqual(targets, [
        { folderPath: 'INBOX', sinceUid: 10, cursorTarget: { type: 'mapping', mappingId: 'm1' } },
        { folderPath: 'INBOX/Support', sinceUid: 5, cursorTarget: { type: 'mapping', mappingId: 'm3' } },
    ]);
});

test('mappings exist: connection cursor is ignored entirely, even if set', () => {
    const targets = resolveFolderSyncTargets(
        { last_synced_uid: 999 },
        [{ id: 'm1', folder_path: 'INBOX', enabled: true, last_synced_uid: null }]
    );
    assert.deepEqual(targets, [
        { folderPath: 'INBOX', sinceUid: null, cursorTarget: { type: 'mapping', mappingId: 'm1' } },
    ]);
});

test('mappings exist but all disabled: syncs nothing', () => {
    const targets = resolveFolderSyncTargets(
        { last_synced_uid: 5 },
        [{ id: 'm1', folder_path: 'INBOX', enabled: false, last_synced_uid: 3 }]
    );
    assert.deepEqual(targets, []);
});
