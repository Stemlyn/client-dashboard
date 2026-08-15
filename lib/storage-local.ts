import { promises as fs } from 'fs';
import path from 'path';
import type { Storage } from './storage';

const ROOT = path.join(process.cwd(), 'storage', 'attachments');

function resolveKey(key: string): string {
    const resolved = path.join(ROOT, key);
    if (!resolved.startsWith(ROOT)) {
        throw new Error('Invalid storage key');
    }
    return resolved;
}

export const fileStorage: Storage = {
    async put(key, data) {
        const filePath = resolveKey(key);
        await fs.mkdir(path.dirname(filePath), { recursive: true });
        await fs.writeFile(filePath, data);
    },
    async get(key) {
        return fs.readFile(resolveKey(key));
    },
    async delete(key) {
        await fs.rm(resolveKey(key), { force: true });
    },
};
