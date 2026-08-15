/**
 * Object storage abstraction. EmailAttachment.storage_key is an opaque
 * string as far as the database and API layer are concerned — swapping
 * this local-disk implementation for S3 (or anything else) later means
 * changing this file only, not the schema or routes that call it.
 */
export interface Storage {
    put(key: string, data: Buffer): Promise<void>;
    get(key: string): Promise<Buffer>;
    delete(key: string): Promise<void>;
}

export { fileStorage as storage } from './storage-local';
