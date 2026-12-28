import {createHash, randomBytes} from 'node:crypto';
import type {ApiKey, PrismaClient} from '@prisma/client';

const KEY_PREFIX = 'klip_';
const VISIBLE_PREFIX_LENGTH = 14;

export function hashApiKey(key: string): string {
  return createHash('sha256').update(key).digest('hex');
}

export function generateApiKey(): string {
  return KEY_PREFIX + randomBytes(30).toString('base64url');
}

export class ApiKeyRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async create(userId: string, name: string): Promise<{key: string; apiKey: ApiKey}> {
    const key = generateApiKey();
    const apiKey = await this.prisma.apiKey.create({
      data: {
        userId,
        name,
        prefix: key.slice(0, VISIBLE_PREFIX_LENGTH),
        hash: hashApiKey(key),
      },
    });
    return {key, apiKey};
  }

  verify(key: string): Promise<ApiKey | null> {
    if (!key.startsWith(KEY_PREFIX)) return Promise.resolve(null);
    return this.prisma.apiKey.findFirst({
      where: {
        hash: hashApiKey(key),
        revokedAt: null,
      },
    });
  }

  async touch(id: string): Promise<void> {
    await this.prisma.apiKey.update({
      where: {id},
      data: {lastUsedAt: new Date()},
    });
  }

  listByUser(userId: string): Promise<ApiKey[]> {
    return this.prisma.apiKey.findMany({
      where: {userId, revokedAt: null},
      orderBy: {createdAt: 'desc'},
    });
  }

  async revoke(id: string, userId: string): Promise<boolean> {
    const res = await this.prisma.apiKey.updateMany({
      where: {id, userId, revokedAt: null},
      data: {revokedAt: new Date()},
    });
    return res.count === 1;
  }
}
