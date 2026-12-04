import { Response } from 'express';
import bcrypt from 'bcryptjs';
import { prisma } from '../lib/prisma';
import { AuthenticatedRequest } from '../middleware/auth';
import { UserRole, getVisibleSubordinateRoles, canRemove } from '../../../shared/types';

export const listUsers = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const callerRole = (req.user?.role || 'Article Trainee') as UserRole;
    const { all } = req.query;
    const visibleRoles = getVisibleSubordinateRoles(callerRole);

    const whereClause: any = {};
    if (all !== 'true' && callerRole !== 'Super Admin') {
      whereClause.role = { in: visibleRoles };
    }

    const users = await prisma.user.findMany({
      where: whereClause,
      select: {
        user_id: true,
        name: true,
        email: true,
        role: true,
        login_id: true,
        auth_provider: true,
        is_active: true,
        created_at: true,
        _count: {
          select: {
            team_assignments: true,
            performed_items: true,
            reviewed_items: true,
          },
        },
      },
      orderBy: { created_at: 'asc' },
    });

    res.json({
      success: true,
      caller_role: callerRole,
      visible_roles: visibleRoles,
      data: users,
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

export const createUser = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const { name, email, password, role } = req.body;

    if (!name || !email || !password || !role) {
      res.status(400).json({ error: 'Name, email, password, and role are required.' });
      return;
    }

    const callerRole = (req.user?.role || 'Article Trainee') as UserRole;
    const allowedCreatableRoles = getVisibleSubordinateRoles(callerRole);

    // Enforce downward hierarchy: Can only create accounts with roles strictly below caller!
    if (callerRole !== 'Super Admin' && !allowedCreatableRoles.includes(role)) {
      res.status(403).json({
        error: `Hierarchy Restriction: As a ${callerRole}, you can only provision subordinate accounts (${allowedCreatableRoles.join(', ')}). You cannot provision '${role}'.`,
      });
      return;
    }

    const existing = await prisma.user.findUnique({
      where: { email: email.toLowerCase().trim() },
    });

    if (existing) {
      res.status(400).json({ error: 'A user with this email already exists.' });
      return;
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const loginId = `USR-${Date.now().toString().slice(-6)}`;

    const newUser = await prisma.user.create({
      data: {
        name,
        email: email.toLowerCase().trim(),
        password_hash: passwordHash,
        role,
        login_id: loginId,
        auth_provider: 'local',
        must_change_password: true, // the person sets their own password at first login
      },
      select: {
        user_id: true,
        name: true,
        email: true,
        role: true,
        login_id: true,
        created_at: true,
      },
    });

    if (req.user) {
      await prisma.auditActivityLog.create({
        data: {
          actor_id: req.user.user_id,
          action: 'CREATE_USER',
          entity_type: 'User',
          entity_id: newUser.user_id,
          details: `Provisioned subordinate user ${newUser.name} with role ${newUser.role} by ${callerRole}.`,
        },
      });
    }

    res.status(201).json({ success: true, data: newUser });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

export const updateUser = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const userId = parseInt(req.params.id, 10);
    const { name, role, is_active, password } = req.body;

    const callerRole = (req.user?.role || 'Article Trainee') as UserRole;
    const allowedCreatableRoles = getVisibleSubordinateRoles(callerRole);

    const targetUser = await prisma.user.findUnique({
      where: { user_id: userId },
    });

    if (!targetUser) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }

    // Caller cannot modify higher or equal hierarchy accounts unless Super Admin
    if (callerRole !== 'Super Admin' && !allowedCreatableRoles.includes(targetUser.role as UserRole)) {
      res.status(403).json({
        error: `Hierarchy Restriction: As a ${callerRole}, you cannot modify an account with role '${targetUser.role}'.`,
      });
      return;
    }

    const data: any = {};
    if (name) data.name = name;
    if (role) {
      if (callerRole !== 'Super Admin' && !allowedCreatableRoles.includes(role)) {
        res.status(403).json({ error: `Cannot elevate role to '${role}'.` });
        return;
      }
      data.role = role;
    }
    if (typeof is_active === 'boolean') {
      if (!is_active && targetUser.is_active && !canRemove(callerRole)) {
        res.status(403).json({ error: 'Only a Partner can deactivate (remove) a login.' });
        return;
      }
      data.is_active = is_active;
    }
    if (password) {
      // An admin-set password is temporary: the person must replace it at next login
      data.password_hash = await bcrypt.hash(password, 10);
      data.must_change_password = true;
    }

    const updated = await prisma.user.update({
      where: { user_id: userId },
      data,
      select: {
        user_id: true,
        name: true,
        email: true,
        role: true,
        login_id: true,
        is_active: true,
        created_at: true,
      },
    });

    res.json({ success: true, data: updated });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};
