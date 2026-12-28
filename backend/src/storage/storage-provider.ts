import type {Readable} from 'node:stream';

export interface ObjectInfo {
  key: string;
  sizeBytes: number;
  contentType: string | null;
  etag: string | null;
}

export interface PutOptions {
  contentType: string;
  cacheControl?: string;
}

export interface UploadedPart {
  partNumber: number;
  etag: string;
}

export interface StorageProvider {
  isAvailable(): Promise<boolean>;
  put(key: string, body: Buffer | Readable | string, options: PutOptions): Promise<void>;
  putFile(key: string, path: string, options: PutOptions): Promise<void>;
  getStream(key: string): Promise<Readable>;
  getText(key: string): Promise<string>;
  download(key: string, path: string): Promise<void>;
  head(key: string): Promise<ObjectInfo | null>;
  delete(key: string): Promise<void>;
  deletePrefix(prefix: string): Promise<number>;
  list(prefix: string): Promise<string[]>;
  presignGet(key: string, expiresInSeconds?: number): Promise<string>;
  publicUrl(key: string): string;
  createMultipartUpload(key: string, contentType: string): Promise<string>;
  presignUploadPart(
    key: string,
    uploadId: string,
    partNumber: number,
    expiresInSeconds?: number,
  ): Promise<string>;
  listParts(key: string, uploadId: string): Promise<UploadedPart[]>;
  completeMultipartUpload(key: string, uploadId: string, parts: UploadedPart[]): Promise<void>;
  abortMultipartUpload(key: string, uploadId: string): Promise<void>;
}
