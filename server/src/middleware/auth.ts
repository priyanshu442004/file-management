import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { randomBytes } from 'crypto';
import { prisma } from '../lib/prisma';
import { UserRole } from '../../../shared/types';

if (!process.env.JWT_SECRET) {
  console.warn('JWT_SECRET is not set: using a random per-process secret. Set JWT_SECRET so logins survive restarts.');
}
export const JWT_SECRET = process.env.JWT_SECRET || randomBytes(32).toString('hex');

// While an account still has its default password, only these API calls are allowed
const PASSWORD_RESET_ALLOWED = ['/api/auth/me', '/api/auth/change-password', '/api/auth/location'];
export const PASSWORD_CHANGE_REQUIRED = 'PASSWORD_CHANGE_REQUIRED';

export interface AuthenticatedRequest extends Request {
  user?: {
    user_id: number;
    email: string;
    role: UserRole;
    name: string;
  };
}

// Every API call checks the account; the database is remote (~100 ms a query), so the answer is
// kept for a few seconds. Changes to an account call forgetUser() so they apply at once.
type CachedUser = { user_id: number; email: string; role: string; name: string; is_active: boolean; must_change_password: boolean };
const USER_TTL_MS = 15_000;
const userCache = new Map<number, { at: number; user: CachedUser | null }>();
const lookupUser = async (userId: number): Promise<CachedUser | null> => {
  const hit = userCache.get(userId);
  if (hit && Date.now() - hit.at < USER_TTL_MS) return hit.user;
  const user = await prisma.user.findUnique({
    where: { user_id: userId },
    select: { user_id: true, email: true, role: true, name: true, is_active: true, must_change_password: true },
  });
  userCache.set(userId, { at: Date.now(), user });
  return user;
};
export const forgetUser = (userId?: number) => (userId ? userCache.delete(userId) : userCache.clear());
// Any write to users (role, deactivation, password reset flag) drops the cached answers
prisma.$use(async (params, next) => {
  const result = await next(params);
  if (params.model === 'User' && !['findUnique', 'findFirst', 'findMany', 'count', 'aggregate', 'groupBy', 'findUniqueOrThrow', 'findFirstOrThrow'].includes(params.action)) {
    forgetUser();
  }
  return result;
});

export const authenticateToken = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) {
    res.status(401).json({ error: 'Access token required. Please log in.' });
    return;
  }

  let decoded: { user_id: number; email: string; role: UserRole; name: string };
  try {
    decoded = jwt.verify(token, JWT_SECRET) as typeof decoded;
  } catch {
    res.status(403).json({ error: 'Invalid or expired token.', code: 'SESSION_INVALID' });
    return;
  }

  try {
    const user = await lookupUser(decoded.user_id);

    if (!user || !user.is_active) {
      res.status(403).json({ error: 'User account is inactive or not found.', code: 'SESSION_INVALID' });
      return;
    }

    if (user.must_change_password) {
      const path = (req.originalUrl || '').split('?')[0].replace(/\/+$/, '');
      if (!PASSWORD_RESET_ALLOWED.includes(path)) {
        res.status(403).json({ error: 'Please set a new password before continuing.', code: PASSWORD_CHANGE_REQUIRED });
        return;
      }
    }

    req.user = {
      user_id: user.user_id,
      email: user.email,
      role: user.role as UserRole,
      name: user.name,
    };

    next();
  } catch (err) {
    // The account could not be checked (database busy): the session itself is still good
    res.status(503).json({ error: 'The server is busy. Please try again in a moment.' });
    return;
  }
};

export const requireRole = (allowedRoles: UserRole[]) => {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    if (!allowedRoles.includes(req.user.role)) {
      res.status(403).json({
        error: `Access denied. Authorized roles: ${allowedRoles.join(', ')}. Current role: ${req.user.role}`,
      });
      return;
    }

    next();
  };
};
