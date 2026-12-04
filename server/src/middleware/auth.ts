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
const PASSWORD_RESET_ALLOWED = ['/api/auth/me', '/api/auth/change-password'];
export const PASSWORD_CHANGE_REQUIRED = 'PASSWORD_CHANGE_REQUIRED';

export interface AuthenticatedRequest extends Request {
  user?: {
    user_id: number;
    email: string;
    role: UserRole;
    name: string;
  };
}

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

  try {
    const decoded = jwt.verify(token, JWT_SECRET) as {
      user_id: number;
      email: string;
      role: UserRole;
      name: string;
    };

    const user = await prisma.user.findUnique({
      where: { user_id: decoded.user_id },
      select: { user_id: true, email: true, role: true, name: true, is_active: true, must_change_password: true },
    });

    if (!user || !user.is_active) {
      res.status(403).json({ error: 'User account is inactive or not found.' });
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
    res.status(403).json({ error: 'Invalid or expired token.' });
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
