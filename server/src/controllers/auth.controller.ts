import { Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { prisma } from '../lib/prisma';
import { AuthenticatedRequest, JWT_SECRET } from '../middleware/auth';
import { UserRole } from '../../../shared/types';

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
      res.status(401).json({ error: 'This account uses Google Sign-In. Please sign in with Google.' });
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
        created_at: user.created_at,
      },
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Login failed.' });
  }
};

export const googleLogin = async (req: Request, res: Response): Promise<void> => {
  try {
    const { email, name, google_id } = req.body;

    if (!email || !google_id) {
      res.status(400).json({ error: 'Google email and Google ID are required.' });
      return;
    }

    let user = await prisma.user.findUnique({
      where: { email: email.toLowerCase().trim() },
    });

    if (!user) {
      // Create new user with default Performer role
      const defaultPasswordHash = await bcrypt.hash(`GoogleAuth@${Date.now()}`, 10);
      user = await prisma.user.create({
        data: {
          name: name || email.split('@')[0],
          email: email.toLowerCase().trim(),
          password_hash: defaultPasswordHash,
          role: 'Article Trainee',
          auth_provider: 'google',
          google_id,
          login_id: `GOOGLE-${Date.now().toString().slice(-4)}`,
        },
      });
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
        created_at: user.created_at,
      },
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Google authentication failed.' });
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
      updateData.password_hash = await bcrypt.hash(new_password, 10);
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
