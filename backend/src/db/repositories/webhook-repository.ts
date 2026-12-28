import {randomBytes} from 'node:crypto';
import type {
  Prisma,
  PrismaClient,
  Webhook,
  WebhookDelivery,
  WebhookDeliveryStatus,
} from '@prisma/client';

export function generateWebhookSecret(): string {
  return `whsec_${randomBytes(32).toString('base64url')}`;
}

export class WebhookRepository {
  constructor(private readonly prisma: PrismaClient) {}

  create(input: {userId: string; url: string; events: string[]}): Promise<Webhook> {
    return this.prisma.webhook.create({
      data: {...input, secret: generateWebhookSecret()},
    });
  }

  listByUser(userId: string): Promise<Webhook[]> {
    return this.prisma.webhook.findMany({
      where: {userId},
      orderBy: {createdAt: 'desc'},
    });
  }

  findForUser(id: string, userId: string): Promise<Webhook | null> {
    return this.prisma.webhook.findFirst({where: {id, userId}});
  }

  update(
    id: string,
    patch: Partial<Pick<Webhook, 'url' | 'events' | 'active'>>,
  ): Promise<Webhook> {
    return this.prisma.webhook.update({where: {id}, data: patch});
  }

  async delete(id: string): Promise<void> {
    await this.prisma.webhook.delete({where: {id}});
  }

  listSubscribed(userId: string, event: string): Promise<Webhook[]> {
    return this.prisma.webhook.findMany({
      where: {
        userId,
        active: true,
        events: {has: event},
      },
    });
  }

  async createDeliveries(
    rows: {webhookId: string; videoId: string | null; event: string; payload: Prisma.InputJsonValue}[],
  ): Promise<WebhookDelivery[]> {
    if (rows.length === 0) return [];
    return this.prisma.webhookDelivery.createManyAndReturn({
      data: rows,
      skipDuplicates: true,
    });
  }

  async findDelivery(
    id: string,
  ): Promise<{delivery: WebhookDelivery; webhook: Webhook} | null> {
    const row = await this.prisma.webhookDelivery.findUnique({
      where: {id},
      include: {webhook: true},
    });
    if (!row) return null;
    const {webhook, ...delivery} = row;
    return {delivery, webhook};
  }

  async recordAttempt(
    id: string,
    patch: {
      status: WebhookDeliveryStatus;
      attempts: number;
      lastStatusCode: number | null;
      lastError: string | null;
      deliveredAt?: Date;
    },
  ): Promise<void> {
    await this.prisma.webhookDelivery.update({where: {id}, data: patch});
  }

  listDeliveries(webhookId: string, limit = 50): Promise<WebhookDelivery[]> {
    return this.prisma.webhookDelivery.findMany({
      where: {webhookId},
      orderBy: {createdAt: 'desc'},
      take: limit,
    });
  }
}
