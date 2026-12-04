import { Response } from 'express';
import { prisma } from '../lib/prisma';
import { AuthenticatedRequest } from '../middleware/auth';

export const WORKSPACE_DEFAULTS: Record<string, string> = {
  firm_name: 'Agarwal & Saxena, Chartered Accountants',
  firm_registration_no: '',
  firm_address: '',
  firm_email: '',
  firm_phone: '',
  active_workspace: 'Apex Global Q2 Limited Review',
  framework_standard: 'SEBI (LODR) Reg. 33 & SRE 2410',
  max_engagement_days: '45',
};

const loadWorkspace = async (): Promise<Record<string, string>> => {
  const rows = await prisma.appSetting.findMany({
    where: { key: { in: Object.keys(WORKSPACE_DEFAULTS) } },
  });
  const out = { ...WORKSPACE_DEFAULTS };
  for (const r of rows) out[r.key] = r.value;
  return out;
};

export const getWorkspaceSettings = async (_req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    res.json({ success: true, data: await loadWorkspace() });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

export const updateWorkspaceSettings = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const body = req.body || {};
    const changed: string[] = [];
    for (const key of Object.keys(WORKSPACE_DEFAULTS)) {
      if (body[key] === undefined) continue;
      const value = String(body[key]).trim();
      if (key === 'firm_name' && !value) {
        res.status(400).json({ error: 'Firm name cannot be empty.' });
        return;
      }
      if (key === 'max_engagement_days' && !(Number(value) > 0)) {
        res.status(400).json({ error: 'Max engagement window must be a positive number of days.' });
        return;
      }
      await prisma.appSetting.upsert({
        where: { key },
        create: { key, value, updated_by: req.user?.user_id || null },
        update: { value, updated_by: req.user?.user_id || null },
      });
      changed.push(key);
    }

    if (req.user && changed.length > 0) {
      await prisma.auditActivityLog.create({
        data: {
          actor_id: req.user.user_id,
          action: 'UPDATE_WORKSPACE_SETTINGS',
          entity_type: 'Workspace',
          entity_id: 0,
          details: `Workspace settings updated: ${changed.join(', ')}.`,
        },
      });
    }

    res.json({ success: true, message: 'Workspace settings saved.', data: await loadWorkspace() });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};
