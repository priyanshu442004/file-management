import { PrismaClient } from '@prisma/client';

export const prisma = new PrismaClient({
  log: process.env.NODE_ENV === 'development' ? ['error', 'warn'] : ['error'],
});

// The database closes idle connections: a read that hits a closed one is simply asked again, so the
// screen does not show an error (or lose the session) because of it. Writes are never repeated.
const READS = new Set(['findUnique', 'findUniqueOrThrow', 'findFirst', 'findFirstOrThrow', 'findMany', 'count', 'aggregate', 'groupBy']);
const CONNECTION_LOST = /Closed|Connection (terminated|reset|refused)|Can't reach database|Server has closed the connection|ECONNRESET|P1001|P1017/i;
prisma.$use(async (params, next) => {
  for (let attempt = 0; ; attempt++) {
    try {
      return await next(params);
    } catch (err: any) {
      if (attempt >= 2 || params.runInTransaction || !READS.has(params.action) || !CONNECTION_LOST.test(`${err?.code || ''} ${err?.message || ''}`)) throw err;
      await new Promise((r) => setTimeout(r, 150 * (attempt + 1)));
    }
  }
});
