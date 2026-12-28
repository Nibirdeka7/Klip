import {randomBytes} from 'node:crypto';
import type {PrismaClient, Session, User} from '@prisma/client';

const SESSION_TTL_MS = 30 * 24 * 3600 * 1000;

export class UserRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async createUser(input: {name: string; email: string; passwordHash: string}): Promise<User> {
    return this.prisma.user.create({
      data: {
        name: input.name,
        email: input.email.toLowerCase(),
        passwordHash: input.passwordHash,
      },
    });
  }

  findByEmail(email: string): Promise<User | null> {
    return this.prisma.user.findUnique({where: {email: email.toLowerCase()}});
  }

  findById(id: string): Promise<User | null> {
    return this.prisma.user.findUnique({where: {id}});
  }

  async createSession(
    userId: string,
    meta?: {ipAddress?: string; userAgent?: string},
  ): Promise<Session> {
    const token = randomBytes(32).toString('base64url');
    return this.prisma.session.create({
      data: {
        token,
        userId,
        expiresAt: new Date(Date.now() + SESSION_TTL_MS),
        ipAddress: meta?.ipAddress ?? null,
        userAgent: meta?.userAgent ?? null,
      },
    });
  }

  async findSessionWithUser(token: string): Promise<{session: Session; user: User} | null> {
    const session = await this.prisma.session.findUnique({
      where: {token},
      include: {user: true},
    });
    if (!session || session.expiresAt <= new Date()) return null;
    return {session, user: session.user};
  }

  async deleteSession(token: string): Promise<void> {
    await this.prisma.session.deleteMany({where: {token}});
  }
}
