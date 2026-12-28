import {PrismaClient} from '@prisma/client';

let singleton: PrismaClient | undefined;

export function createPrismaClient(databaseUrl?: string): PrismaClient {
  return new PrismaClient(
    databaseUrl ? {datasources: {db: {url: databaseUrl}}} : undefined,
  );
}

export function getPrisma(databaseUrl?: string): PrismaClient {
  if (!singleton) {
    singleton = createPrismaClient(databaseUrl);
  }
  return singleton;
}

export async function isDatabaseUp(prisma: PrismaClient): Promise<boolean> {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return true;
  } catch {
    return false;
  }
}
