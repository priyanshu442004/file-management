import { Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { prisma } from '../lib/prisma';
import { AuthenticatedRequest, JWT_SECRET } from '../middleware/auth';
import { UserRole } from '../../../shared/types';
import { clientIp, forgetPosition, rememberPosition } from '../lib/request-context';

export const login = async (req: Request, res: Response): Promise<void> => {
  try {
    const { email, login_id, username, password } = req.body;
    const identifier = (email || login_id || username || '').trim();

    if (!identifier || !password) {
      res.status(400).json({ error: 'Email or Login ID and password are required.' });
      return;
    }

    const user = await prisma.user.findFirst({
      where: {
        OR: [
          { email: identifier.toLowerCase() },
          { login_id: identifier.toUpperCase() },
          { login_id: identifier.toLowerCase() },
          { login_id: identifier },
        ],
      },
    });

    if (!user) {
      res.status(401).json({ error: 'Invalid email/login ID or password.' });
      return;
    }

    if (!user.is_active) {
      res.status(403).json({ error: 'Your account has been deactivated. Please contact the administrator.' });
      return;
    }

    if (!user.password_hash) {
      res.status(401).json({ error: 'This account has no password set. Please contact the administrator.' });
      return;
    }

    const isMatch = await bcrypt.compare(password, user.password_hash);
    if (!isMatch) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    const token = jwt.sign(
      {
        user_id: user.user_id,
        email: user.email,
        role: user.role,
        name: user.name,
      },
      JWT_SECRET,
      { expiresIn: '7d' }
    );

    // Audit log
    await prisma.auditActivityLog.create({
      data: {
        actor_id: user.user_id,
        action: 'USER_LOGIN',
        entity_type: 'User',
        entity_id: user.user_id,
        details: `User ${user.name} logged in successfully as ${user.role}.`,
      },
    });

    res.json({
      success: true,
      token,
      user: {
        user_id: user.user_id,
        name: user.name,
        email: user.email,
        role: user.role,
        login_id: user.login_id,
        auth_provider: user.auth_provider,
        must_change_password: user.must_change_password,
        created_at: user.created_at,
      },
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Login failed.' });
  }
};

const inRange = (n: number, max: number) => Number.isFinite(n) && Math.abs(n) <= max;

// POST /auth/location  { latitude, longitude, accuracy } | { denied: true }
// Sent once after sign-in, when the person allows (or refuses) location in the browser. A shared
// position is written to that sign-in's audit trail entry; a refusal leaves the IP address there.
export const saveLoginLocation = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const userId = req.user!.user_id;
    const latitude = Number(req.body?.latitude);
    const longitude = Number(req.body?.longitude);
    if (req.body?.denied) {
      forgetPosition(userId);
      res.json({ success: true, source: 'ip' });
      return;
    }
    if (req.body?.latitude == null || req.body?.longitude == null || !inRange(latitude, 90) || !inRange(longitude, 180)) {
      res.status(400).json({ error: 'The location was not received.' });
      return;
    }
    const accuracy = Number.isFinite(Number(req.body.accuracy)) ? Math.round(Number(req.body.accuracy)) : null;
    const location = rememberPosition(userId, { ip: clientIp(req), latitude, longitude, accuracy });
    const login = await prisma.auditActivityLog.findFirst({
      where: { actor_id: userId, action: 'USER_LOGIN', timestamp: { gte: new Date(Date.now() - 15 * 60 * 1000) } },
      orderBy: { timestamp: 'desc' },
      select: { log_id: true },
    });
    if (login) await prisma.auditActivityLog.update({ where: { log_id: login.log_id }, data: { location, latitude, longitude, location_source: 'device' } });
    res.json({ success: true, source: 'device', location });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

export const getMe = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    const user = await prisma.user.findUnique({
      where: { user_id: req.user.user_id },
      select: {
        user_id: true,
        name: true,
        email: true,
        role: true,
        login_id: true,
        auth_provider: true,
        is_active: true,
        must_change_password: true,
        created_at: true,
      },
    });

    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    res.json({ success: true, user });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

export const updateMyProfile = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    const { name, email, current_password, new_password } = req.body;
    const existing = await prisma.user.findUnique({ where: { user_id: req.user.user_id } });
    if (!existing) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    const updateData: any = {};
    if (name && name.trim()) updateData.name = name.trim();
    if (email && email.trim() && email.toLowerCase().trim() !== existing.email) {
      const taken = await prisma.user.findUnique({ where: { email: email.toLowerCase().trim() } });
      if (taken) {
        res.status(400).json({ error: 'This email address is already in use by another account.' });
        return;
      }
      updateData.email = email.toLowerCase().trim();
    }

    if (new_password) {
      if (!current_password) {
        res.status(400).json({ error: 'Current password is required to set a new password.' });
        return;
      }
      const matches = await bcrypt.compare(current_password, existing.password_hash);
      if (!matches) {
        res.status(400).json({ error: 'Current password is incorrect.' });
        return;
      }
      const problem = passwordProblem(new_password);
      if (problem) {
        res.status(400).json({ error: problem });
        return;
      }
      updateData.password_hash = await bcrypt.hash(new_password, 10);
      updateData.must_change_password = false;
    }

    const updated = await prisma.user.update({
      where: { user_id: req.user.user_id },
      data: updateData,
      select: {
        user_id: true,
        name: true,
        email: true,
        role: true,
        login_id: true,
        auth_provider: true,
        created_at: true,
      },
    });

    res.json({ success: true, message: 'Profile updated successfully.', user: updated });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

/** Returns a reason the password is not acceptable, or null. */
export const passwordProblem = (pw: unknown): string | null => {
  if (typeof pw !== 'string' || pw.length < 8) return 'The new password must be at least 8 characters.';
  if (pw.length > 128) return 'The new password is too long (max 128 characters).';
  if (!/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) return 'The new password must contain at least one letter and one number.';
  return null;
};

// POST /auth/change-password  { new_password, current_password? }
// current_password is needed unless the account is on its default password (first login).
export const changePassword = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const { new_password, current_password } = req.body || {};
    const existing = await prisma.user.findUnique({ where: { user_id: req.user.user_id } });
    if (!existing) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    if (!existing.must_change_password) {
      if (!current_password || !(await bcrypt.compare(current_password, existing.password_hash))) {
        res.status(400).json({ error: 'Current password is incorrect.' });
        return;
      }
    }
    const problem = passwordProblem(new_password);
    if (problem) {
      res.status(400).json({ error: problem });
      return;
    }
    if (await bcrypt.compare(new_password, existing.password_hash)) {
      res.status(400).json({ error: 'The new password must be different from the default / current password.' });
      return;
    }

    const updated = await prisma.user.update({
      where: { user_id: existing.user_id },
      data: { password_hash: await bcrypt.hash(new_password, 10), must_change_password: false },
      select: {
        user_id: true,
        name: true,
        email: true,
        role: true,
        login_id: true,
        auth_provider: true,
        is_active: true,
        must_change_password: true,
        created_at: true,
      },
    });
    await prisma.auditActivityLog.create({
      data: {
        actor_id: existing.user_id,
        action: 'PASSWORD_CHANGED',
        entity_type: 'User',
        entity_id: existing.user_id,
        details: `${existing.name} set a new password${existing.must_change_password ? ' (first login)' : ''}.`,
      },
    });
    res.json({ success: true, message: 'Password updated.', user: updated });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Could not change the password.' });
  }
};
