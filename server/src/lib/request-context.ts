import { AsyncLocalStorage } from 'async_hooks';
import { Request, Response, NextFunction } from 'express';
import { prisma } from './prisma';
import { describePoint, locateIp } from './geo';

/**
 * Where a request came from (client feedback, 24 Dec 2026): every audit trail entry written while a
 * request is handled carries its IP address and, when known, the place.
 *
 * The place is the position the person allowed the browser to share at sign-in; without it, the
 * approximate city of the IP address, looked up in a database on this server (no address is sent
 * to an outside service).
 */
type Ctx = { ip: string | null };
const store = new AsyncLocalStorage<Ctx>();

export const clientIp = (req: Request): string | null => {
  const h = (name: string) => String(req.headers[name] || '').split(',')[0].trim();
  // The hosting platform's own header first: X-Forwarded-For ends in the proxy's address
  const ip = h('do-connecting-ip') || h('cf-connecting-ip') || req.ip || req.socket?.remoteAddress || '';
  return ip.replace(/^::ffff:/, '').slice(0, 64) || null;
};

export const requestContext = (req: Request, _res: Response, next: NextFunction) => {
  store.run({ ip: clientIp(req) }, () => next());
};

type Shared = { ip: string | null; latitude: number; longitude: number; accuracy: number | null; location: string; at: number };
/** Position shared by a signed-in person: used for what they do from the same address. */
const shared = new Map<number, Shared>();
const SHARED_MS = 12 * 60 * 60 * 1000;

export const rememberPosition = (userId: number, p: Omit<Shared, 'at' | 'location'>): string => {
  const location = describePoint(p.latitude, p.longitude);
  shared.set(userId, { ...p, location, at: Date.now() });
  return location;
};
export const forgetPosition = (userId: number) => shared.delete(userId);

const originOf = async (actorId: number) => {
  const ip = store.getStore()?.ip ?? null;
  if (!ip) return {};
  const s = shared.get(actorId);
  if (s && s.ip === ip && Date.now() - s.at < SHARED_MS) {
    return { ip_address: ip, location: s.location, latitude: s.latitude, longitude: s.longitude, location_source: 'device' };
  }
  const place = await locateIp(ip);
  return { ip_address: ip, ...(place ? { location: place, location_source: 'ip' } : {}) };
};

prisma.$use(async (params, next) => {
  if (params.model === 'AuditActivityLog' && (params.action === 'create' || params.action === 'createMany')) {
    try {
      const rows: any[] = Array.isArray(params.args?.data) ? params.args.data : [params.args?.data];
      for (const row of rows) if (row && !row.ip_address && row.actor_id) Object.assign(row, await originOf(row.actor_id));
    } catch {
      /* the entry itself matters more than its origin */
    }
  }
  return next(params);
});
