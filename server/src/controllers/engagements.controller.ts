import { Response } from 'express';
import { prisma } from '../lib/prisma';
import { AuthenticatedRequest } from '../middleware/auth';
import { MAX_WORKING_DAYS, PARTNER_ROLES, hasRole, isDoneStatus } from '../../../shared/types';
import { rollForward } from './roll-forward.controller';
import { sendMail, renderMail, APP_URL, MailResult } from '../lib/mailer';

/** Today's date in India (YYYY-MM-DD); back-dated entries are compared against it. */
export const todayIST = (): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const dayOf = (v: any): string => String(v || '').slice(0, 10);
const isBackDated = (v: any): boolean => !!v && dayOf(v) < todayIST();
/** 45-day rule: the archival date must fall within MAX_WORKING_DAYS of the signing date. */
const signingWindowError = (signing?: Date | null, archival?: Date | null): string | null => {
  if (!signing || !archival) return null;
  const days = Math.round((archival.getTime() - signing.getTime()) / 86_400_000);
  return days > MAX_WORKING_DAYS
    ? `Signing Date to Archival Date is ${days} days. The maximum allowed is ${MAX_WORKING_DAYS} days.`
    : null;
};

// Engagement team roles chosen in "Launch Audit Engagement"
export const TEAM_PERFORMER = 'Performer';
export const TEAM_REVIEWER = 'Reviewer';
const PERFORMER_ALIASES = [TEAM_PERFORMER, 'Performed By', 'Prepared By', 'Article Trainee'];
const REVIEWER_ALIASES = [TEAM_REVIEWER, 'Reviewed By', 'Senior'];

// Signing Date / Archival Date / UDIN are partner-level information
const redactForRole = (eng: any, role?: string) => {
  if (hasRole(role, PARTNER_ROLES)) return { ...eng, can_view_partner_dates: true };
  const { signing_date, archival_date, ...rest } = eng;
  return { ...rest, can_view_partner_dates: false };
};

/** Headings hidden in the engagement's checklist layout. */
export const hiddenHeadings = (layout: any): Set<string> =>
  new Set((Array.isArray(layout) ? layout : []).filter((h: any) => h && h.hidden).map((h: any) => String(h.name)));

/** Rows that count towards progress: not hidden, and not under a hidden heading. */
export const visibleRows = (eng: any) => {
  const hidden = hiddenHeadings(eng.checklist_layout);
  return (eng.working_items || []).filter(
    (w: any) => !w.is_hidden && !hidden.has(w.display_category || w.checklist_item?.phase_category || '')
  );
};

export const statsOf = (rows: any[]) => {
  const total = rows.length;
  const completedOrPending = rows.filter((w) => isDoneStatus(w.status)).length;
  const inProgress = rows.filter((w) => w.status === 'In Progress').length;
  const started = rows.filter((w) => w.status === 'Started').length;
  const notStarted = rows.filter((w) => w.status === 'Not Started').length;
  const percent = total > 0 ? Math.round(((completedOrPending + inProgress * 0.5 + started * 0.25) / total) * 100) : 0;
  return { total, completedOrPending, inProgress, started, notStarted, percent };
};

const parseOptionalDate = (v: any): Date | null | undefined => {
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  const d = new Date(v);
  return isNaN(d.getTime()) ? undefined : d;
};

export const listEngagements = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const engagements = await prisma.auditEngagement.findMany({
      include: {
        client: true,
        audit_type: true,
        creator: { select: { user_id: true, name: true, email: true } },
        team_members: {
          include: {
            user: { select: { user_id: true, name: true, role: true, email: true } },
          },
        },
        working_items: {
          select: { status: true, is_hidden: true, display_category: true, checklist_item: { select: { phase_category: true } } },
        },
      },
      orderBy: { created_at: 'desc' },
    });

    const enriched = engagements.map((eng) => {
      const stats = statsOf(visibleRows(eng));

      // Calculate calendar duration
      const diffMs = new Date(eng.end_date).getTime() - new Date(eng.start_date).getTime();
      const durationDays = Math.ceil(diffMs / (1000 * 60 * 60 * 24));

      return redactForRole({
        ...eng,
        durationDays,
        stats,
      }, req.user?.role);
    });

    res.json({ success: true, data: enriched });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

export const getEngagementById = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const engagementId = parseInt(req.params.id, 10);
    const eng = await prisma.auditEngagement.findUnique({
      where: { engagement_id: engagementId },
      include: {
        client: true,
        audit_type: true,
        creator: { select: { user_id: true, name: true, email: true } },
        team_members: {
          include: {
            user: { select: { user_id: true, name: true, role: true, email: true } },
          },
        },
        additional_activities: true,
        working_items: {
          include: {
            checklist_item: true,
            performer: { select: { user_id: true, name: true, role: true } },
            reviewer: { select: { user_id: true, name: true, role: true } },
            _count: {
              select: { attachments: true, submissions: true, reviews: true },
            },
          },
        },
      },
    });

    if (!eng) {
      res.status(404).json({ error: 'Audit engagement not found.' });
      return;
    }

    const stats = statsOf(visibleRows(eng));

    const diffMs = new Date(eng.end_date).getTime() - new Date(eng.start_date).getTime();
    const durationDays = Math.ceil(diffMs / (1000 * 60 * 60 * 24));

    res.json({
      success: true,
      data: redactForRole(
        {
          ...eng,
          durationDays,
          stats,
        },
        req.user?.role
      ),
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

export const createEngagement = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const { client_id, audit_type_id, start_date, end_date, team_members, signing_date, archival_date, period_from, period_to, backdate_reason, roll_forward } = req.body;

    if (!client_id || !audit_type_id || !start_date || !end_date) {
      res.status(400).json({ error: 'Client, audit type, start date, and end date are required.' });
      return;
    }

    const start = new Date(start_date);
    const end = new Date(end_date);

    if (isNaN(start.getTime()) || isNaN(end.getTime())) {
      res.status(400).json({ error: 'Invalid start or end date format.' });
      return;
    }

    if (end < start) {
      res.status(400).json({ error: 'The end date cannot be before the start date.' });
      return;
    }
    // The 45-day limit applies from the Signing Date to the Archival Date (checked below); past
    // start / end dates are allowed so older engagements can be entered (client feedback, Dec 2026).

    // Period of engagement (period under audit), e.g. 01-04-2026 to 30-09-2026
    const periodFrom = parseOptionalDate(period_from);
    const periodTo = parseOptionalDate(period_to);
    if ((period_from && periodFrom === undefined) || (period_to && periodTo === undefined)) {
      res.status(400).json({ error: 'Invalid period of engagement.' });
      return;
    }
    if (periodFrom && periodTo && periodTo < periodFrom) {
      res.status(400).json({ error: 'The period of engagement must end after it starts.' });
      return;
    }

    // Every master row of the type (section holders and checklists created inside other engagements are not copied)
    const checklistItems = await prisma.checklistItem.findMany({
      where: { audit_type_id: parseInt(audit_type_id, 10), kind: 'item' },
      orderBy: { checklist_item_id: 'asc' },
    });

    if (checklistItems.length === 0) {
      res.status(400).json({ error: 'Selected audit type has no checklist items configured.' });
      return;
    }


    // Roll forward: checklists of an earlier engagement whose structure this one starts with
    const rollFrom = parseInt(roll_forward?.engagement_id, 10) || null;
    const rollIds: number[] = Array.from(new Set((Array.isArray(roll_forward?.working_ids) ? roll_forward.working_ids : []).map(Number).filter((n: number) => Number.isInteger(n) && n > 0)));
    if (rollFrom && rollIds.length) {
      const found = await prisma.workingItem.count({ where: { engagement_id: rollFrom, working_id: { in: rollIds } } });
      if (found !== rollIds.length) {
        res.status(400).json({ error: 'Some of the checklists chosen for roll forward no longer exist. Choose the engagement again.' });
        return;
      }
    }

    // Performers and reviewers are chosen explicitly (multi-select); nothing is auto-assigned
    const members: { user_id: number; role: string }[] = (Array.isArray(team_members) ? team_members : [])
      .map((m: any) => ({ user_id: parseInt(m.user_id, 10), role: String(m.role || '') }))
      .filter((m: { user_id: number }) => Number.isInteger(m.user_id) && m.user_id > 0);
    const performers = members.filter((m) => PERFORMER_ALIASES.includes(m.role)).map((m) => m.user_id);
    const reviewers = members.filter((m) => REVIEWER_ALIASES.includes(m.role)).map((m) => m.user_id);
    if (performers.length === 0 || reviewers.length === 0) {
      res.status(400).json({ error: 'Select at least one staff member for Performed By and one for Reviewed By.' });
      return;
    }
    const both = performers.filter((id) => reviewers.includes(id));
    if (both.length) {
      res.status(400).json({ error: 'The same person cannot both perform and review this engagement.' });
      return;
    }
    const memberIds = Array.from(new Set(members.map((m) => m.user_id)));
    const activeUsers = await prisma.user.findMany({
      where: { user_id: { in: memberIds }, is_active: true },
      select: { user_id: true },
    });
    if (activeUsers.length !== memberIds.length) {
      res.status(400).json({ error: 'One or more selected staff members are inactive or no longer exist.' });
      return;
    }
    const performerId = performers[0];
    const reviewerId: number | null = reviewers[0];

    // Signing / Archival dates are only accepted from partner-level users
    const isPartnerCaller = hasRole(req.user?.role, PARTNER_ROLES);
    const signingDate = isPartnerCaller ? parseOptionalDate(signing_date) : undefined;
    const archivalDate = isPartnerCaller ? parseOptionalDate(archival_date) : undefined;
    // A back-dated signing date is allowed (partners only) with a reason, recorded in the audit trail
    if (signingDate && isBackDated(signing_date) && !String(backdate_reason || '').trim()) {
      res.status(400).json({ error: 'Give a reason for the back-dated signing date (it is recorded in the audit trail).' });
      return;
    }
    if (signingDate && archivalDate && archivalDate < signingDate) {
      res.status(400).json({ error: 'Archival date cannot be before the signing date.' });
      return;
    }
    const windowError = signingWindowError(signingDate, archivalDate);
    if (windowError) {
      res.status(400).json({ error: windowError });
      return;
    }

    // Atomic transaction: Create engagement, assign team, generate working items
    const newEngagement = await prisma.$transaction(async (tx) => {
      const eng = await tx.auditEngagement.create({
        data: {
          client_id: parseInt(client_id, 10),
          audit_type_id: parseInt(audit_type_id, 10),
          created_by: req.user?.user_id || 1,
          start_date: start,
          end_date: end,
          status: 'Active',
          signing_date: signingDate || null,
          archival_date: archivalDate || null,
          period_from: periodFrom || null,
          period_to: periodTo || null,
        },
      });

      // Selected team (performers, reviewers, partner), then the creator as Manager if not already in it
      const seen = new Set<number>();
      for (const m of members) {
        if (seen.has(m.user_id)) continue;
        seen.add(m.user_id);
        const role = PERFORMER_ALIASES.includes(m.role) ? TEAM_PERFORMER : REVIEWER_ALIASES.includes(m.role) ? TEAM_REVIEWER : m.role || 'Partner';
        await tx.engagementTeam.create({ data: { engagement_id: eng.engagement_id, user_id: m.user_id, assigned_role: role } });
      }
      const creatorId = req.user?.user_id || 1;
      if (!seen.has(creatorId)) {
        await tx.engagementTeam.create({ data: { engagement_id: eng.engagement_id, user_id: creatorId, assigned_role: 'Manager' } });
      }

      // Generate Working Items for every single checklist item!
      const workingItemData = checklistItems.map((ci) => ({
        engagement_id: eng.engagement_id,
        checklist_item_id: ci.checklist_item_id,
        performed_by: performerId,
        reviewed_by: reviewerId,
        accounting_reference_snapshot: ci.accounting_reference,
        status: 'Not Started', // Strictly 4 statuses
      }));

      await tx.workingItem.createMany({
        data: workingItemData,
      });

      // Audit log
      if (req.user) {
        await tx.auditActivityLog.create({
          data: {
            actor_id: req.user.user_id,
            action: 'CREATE_ENGAGEMENT',
            entity_type: 'AuditEngagement',
            entity_id: eng.engagement_id,
            details: `Engagement ${eng.engagement_id} created with ${checklistItems.length} working items generated (work window: ${Math.round((end.getTime() - start.getTime()) / 86_400_000)} days).`,
          },
        });
        if (signingDate && isBackDated(signing_date)) {
          await tx.auditActivityLog.create({
            data: {
              actor_id: req.user.user_id,
              action: 'BACKDATED_SIGNING_DATE',
              entity_type: 'AuditEngagement',
              entity_id: eng.engagement_id,
              details: `Signing date set to ${dayOf(signing_date)} (back-dated; entered on ${todayIST()}). Reason: ${String(backdate_reason).trim().slice(0, 500)}`,
            },
          });
        }
      }

      return eng;
    });

    // The engagement exists from here on: a problem while copying is reported, not thrown away
    let rolled = 0;
    let rollError = '';
    if (rollFrom && rollIds.length) {
      try {
        rolled = await rollForward(req.user?.user_id ?? null, rollFrom, newEngagement.engagement_id, rollIds);
        if (req.user) {
          await prisma.auditActivityLog.create({
            data: {
              actor_id: req.user.user_id,
              action: 'ROLL_FORWARD',
              entity_type: 'AuditEngagement',
              entity_id: newEngagement.engagement_id,
              details: `Rolled forward the structure of ${rolled} checklist(s) from engagement ${rollFrom}.`,
            },
          });
        }
      } catch (e: any) {
        console.error('[roll-forward]', e?.message || e);
        rollError = ' Some checklists could not be rolled forward; they start from the standard checklist.';
      }
    }

    const mail = await notifyEngagementTeam(newEngagement.engagement_id, req.user?.user_id);

    res.status(201).json({
      success: true,
      message: `Audit engagement created successfully with ${checklistItems.length} working items.${rolled ? ` ${rolled} checklist(s) rolled forward.` : ''}${rollError}${
        mail.sent ? ` Assignment email sent to ${mail.recipients} team member(s).` : mail.skipped ? ` Assignment email not sent (${mail.skipped}).` : ''
      }`,
      data: newEngagement,
      rolled_forward: rolled,
      mail,
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

export const signOffEngagement = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const engagementId = parseInt(req.params.id, 10);
    const { udin, partner_notes } = req.body;

    if (!udin) {
      res.status(400).json({ error: 'Unique Document Identification Number (UDIN) is required for partner sign-off.' });
      return;
    }

    const updated = await prisma.auditEngagement.update({
      where: { engagement_id: engagementId },
      data: {
        status: 'Completed',
        udin: udin.trim().toUpperCase(),
        udin_signoff_date: new Date(),
        udin_partner_notes: partner_notes || 'Partner sign-off executed per SRE 2410 standards.',
      },
    });

    if (req.user) {
      await prisma.auditActivityLog.create({
        data: {
          actor_id: req.user.user_id,
          action: 'PARTNER_SIGNOFF',
          entity_type: 'AuditEngagement',
          entity_id: engagementId,
          details: `Partner sign-off executed with UDIN: ${udin.trim().toUpperCase()}`,
        },
      });
    }

    res.json({ success: true, message: 'Engagement signed off successfully.', data: updated });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// PUT /engagements/:id/partner-dates  { signing_date, archival_date }  (Partner / Quality Partner / Super Admin)
export const updatePartnerDates = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const engagementId = parseInt(req.params.id, 10);
    const existing = await prisma.auditEngagement.findUnique({ where: { engagement_id: engagementId } });
    if (!existing) {
      res.status(404).json({ error: 'Audit engagement not found.' });
      return;
    }

    const signingDate = parseOptionalDate(req.body.signing_date);
    const archivalDate = parseOptionalDate(req.body.archival_date);
    const changedTo = (v: Date | null | undefined, old: Date | null) =>
      v ? v.toISOString().slice(0, 10) !== (old ? old.toISOString().slice(0, 10) : '') : false;
    const signingBackdated = changedTo(signingDate, existing.signing_date) && isBackDated(req.body.signing_date);
    const reason = String(req.body.backdate_reason || '').trim();
    if (signingBackdated && !reason) {
      res.status(400).json({ error: 'Give a reason for the back-dated signing date (it is recorded in the audit trail).' });
      return;
    }
    if (req.body.signing_date && signingDate === undefined) {
      res.status(400).json({ error: 'Invalid signing date.' });
      return;
    }
    if (req.body.archival_date && archivalDate === undefined) {
      res.status(400).json({ error: 'Invalid archival date.' });
      return;
    }
    const finalSigning = signingDate !== undefined ? signingDate : existing.signing_date;
    const finalArchival = archivalDate !== undefined ? archivalDate : existing.archival_date;
    if (finalSigning && finalArchival && finalArchival < finalSigning) {
      res.status(400).json({ error: 'Archival date cannot be before the signing date.' });
      return;
    }
    const windowError = signingWindowError(finalSigning, finalArchival);
    if (windowError) {
      res.status(400).json({ error: windowError });
      return;
    }

    const updated = await prisma.auditEngagement.update({
      where: { engagement_id: engagementId },
      data: { signing_date: finalSigning, archival_date: finalArchival },
    });

    if (req.user) {
      const fmt = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : 'not set');
      await prisma.auditActivityLog.create({
        data: {
          actor_id: req.user.user_id,
          action: signingBackdated ? 'BACKDATED_SIGNING_DATE' : 'SET_SIGNING_ARCHIVAL_DATES',
          entity_type: 'AuditEngagement',
          entity_id: engagementId,
          details: `Signing date: ${fmt(existing.signing_date)} → ${fmt(finalSigning)}, Archival date: ${fmt(existing.archival_date)} → ${fmt(finalArchival)}.${
            signingBackdated ? ` Back-dated on ${todayIST()}. Reason: ${reason.slice(0, 500)}` : ''
          }`,
        },
      });
    }

    res.json({ success: true, message: 'Signing and archival dates saved.', data: updated });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// PUT /engagements/:id/period  { period_from, period_to }  (management roles)
export const updateEngagementPeriod = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const engagementId = parseInt(req.params.id, 10);
    const existing = await prisma.auditEngagement.findUnique({ where: { engagement_id: engagementId } });
    if (!existing) {
      res.status(404).json({ error: 'Audit engagement not found.' });
      return;
    }
    const from = parseOptionalDate(req.body.period_from);
    const to = parseOptionalDate(req.body.period_to);
    if ((req.body.period_from && from === undefined) || (req.body.period_to && to === undefined)) {
      res.status(400).json({ error: 'Invalid period of engagement.' });
      return;
    }
    if (from && to && to < from) {
      res.status(400).json({ error: 'The period of engagement must end after it starts.' });
      return;
    }
    const updated = await prisma.auditEngagement.update({
      where: { engagement_id: engagementId },
      data: { period_from: from ?? null, period_to: to ?? null },
    });
    if (req.user) {
      const fmt = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : 'not set');
      await prisma.auditActivityLog.create({
        data: {
          actor_id: req.user.user_id,
          action: 'SET_ENGAGEMENT_PERIOD',
          entity_type: 'AuditEngagement',
          entity_id: engagementId,
          details: `Period of engagement: ${fmt(existing.period_from)} – ${fmt(existing.period_to)} → ${fmt(updated.period_from)} – ${fmt(updated.period_to)}.`,
        },
      });
    }
    res.json({ success: true, data: updated });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

/**
 * PUT /engagements/:id/headings  — rename, hide / show, add, remove (empty) or reorder the headings of
 * the engagement's checklist.
 *   { action: 'rename', name, to } | { action: 'hide' | 'show', name } | { action: 'add', name }
 *   { action: 'remove', name } | { action: 'order', names: string[] }
 * A rename moves every row of the heading with it (display_category).
 */
export const updateChecklistHeadings = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const engagementId = parseInt(req.params.id, 10);
    const eng = await prisma.auditEngagement.findUnique({
      where: { engagement_id: engagementId },
      select: {
        checklist_layout: true,
        working_items: { select: { working_id: true, display_category: true, checklist_item: { select: { phase_category: true } } } },
      },
    });
    if (!eng) {
      res.status(404).json({ error: 'Audit engagement not found.' });
      return;
    }
    const clean = (v: any) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, 160);
    const action = String(req.body.action || '');
    const name = clean(req.body.name);
    const catOf = (w: any) => w.display_category || w.checklist_item.phase_category;
    // Current headings in display order: the saved layout first, then any heading only rows know about
    const layout: any[] = (Array.isArray(eng.checklist_layout) ? (eng.checklist_layout as any[]) : []).filter((h) => h && h.name);
    const known = new Set(layout.map((h) => h.name));
    eng.working_items.forEach((w) => {
      const c = catOf(w);
      if (!known.has(c)) {
        known.add(c);
        layout.push({ name: c });
      }
    });
    const find = (n: string) => layout.find((h) => h.name === n);
    let details = '';

    if (action === 'add') {
      if (!name) {
        res.status(400).json({ error: 'Type a name for the heading.' });
        return;
      }
      if (find(name)) {
        res.status(400).json({ error: `A heading called "${name}" already exists.` });
        return;
      }
      layout.push({ name, added: true });
      details = `Added heading "${name}".`;
    } else if (action === 'rename') {
      const to = clean(req.body.to);
      const h = find(name);
      if (!h || !to) {
        res.status(400).json({ error: 'Choose the heading and its new name.' });
        return;
      }
      if (to !== name && find(to)) {
        res.status(400).json({ error: `A heading called "${to}" already exists.` });
        return;
      }
      h.name = to;
      const ids = eng.working_items.filter((w) => catOf(w) === name).map((w) => w.working_id);
      if (ids.length) {
        // Rows whose master category already matches the new name go back to null
        await prisma.$transaction(
          eng.working_items
            .filter((w) => ids.includes(w.working_id))
            .map((w) =>
              prisma.workingItem.update({
                where: { working_id: w.working_id },
                data: { display_category: w.checklist_item.phase_category === to ? null : to },
              })
            )
        );
      }
      details = `Renamed heading "${name}" to "${to}".`;
    } else if (action === 'hide' || action === 'show') {
      const h = find(name);
      if (!h) {
        res.status(404).json({ error: 'Heading not found.' });
        return;
      }
      h.hidden = action === 'hide';
      details = `${action === 'hide' ? 'Hid' : 'Showed'} heading "${name}".`;
    } else if (action === 'remove') {
      if (eng.working_items.some((w) => catOf(w) === name)) {
        res.status(400).json({ error: 'Only an empty heading can be removed. Move or delete its checklists first, or hide it.' });
        return;
      }
      const i = layout.findIndex((h) => h.name === name);
      if (i >= 0) layout.splice(i, 1);
      details = `Removed heading "${name}".`;
    } else if (action === 'order') {
      const names: string[] = Array.isArray(req.body.names) ? req.body.names.map(clean) : [];
      const rank = new Map(names.map((n, i) => [n, i]));
      layout.sort((a, b) => (rank.get(a.name) ?? 1e6) - (rank.get(b.name) ?? 1e6));
      details = 'Re-ordered the checklist headings.';
    } else {
      res.status(400).json({ error: 'Unknown heading action.' });
      return;
    }
    layout.forEach((h, i) => (h.order = i));
    await prisma.auditEngagement.update({ where: { engagement_id: engagementId }, data: { checklist_layout: layout } });
    if (req.user) {
      await prisma.auditActivityLog.create({
        data: { actor_id: req.user.user_id, action: 'CHECKLIST_HEADINGS', entity_type: 'AuditEngagement', entity_id: engagementId, details },
      });
    }
    res.json({ success: true, data: layout });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

/** Emails every assigned team member that the engagement was created and assigned to them. */
export const notifyEngagementTeam = async (
  engagementId: number,
  actorId?: number
): Promise<MailResult & { recipients: number }> => {
  try {
    const eng = await prisma.auditEngagement.findUnique({
      where: { engagement_id: engagementId },
      include: {
        client: { select: { client_name: true } },
        audit_type: { select: { audit_name: true } },
        creator: { select: { name: true } },
        team_members: { include: { user: { select: { user_id: true, name: true, email: true, is_active: true } } } },
      },
    });
    if (!eng) return { sent: false, skipped: 'engagement not found', recipients: 0 };

    const fmt = (d: Date) => d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
    const roleNames = (role: string) =>
      eng.team_members.filter((t) => t.assigned_role === role).map((t) => t.user.name).join(', ') || '-';
    const link = `${APP_URL}/engagements/${eng.engagement_id}/checklist`;
    const recipients = eng.team_members.filter((t) => t.user.is_active && t.user.user_id !== actorId);

    let sent = 0;
    let last: MailResult = { sent: false, skipped: 'no team members to notify' };
    for (const t of recipients) {
      last = await sendMail(
        t.user.email,
        `New audit engagement assigned: ${eng.client.client_name} - ${eng.audit_type.audit_name}`,
        renderMail(
          'Audit engagement assigned to you',
          [
            `Dear ${t.user.name},`,
            `You have been assigned as ${t.assigned_role} on a new audit engagement created by ${eng.creator.name}.`,
            `Client: ${eng.client.client_name}`,
            `Engagement: ${eng.audit_type.audit_name}`,
            `Audit period: ${fmt(eng.start_date)} to ${fmt(eng.end_date)}`,
            `Performed by: ${roleNames(TEAM_PERFORMER)}`,
            `Reviewed by: ${roleNames(TEAM_REVIEWER)}`,
          ],
          { label: 'Open engagement checklist', url: link }
        )
      );
      if (last.sent) sent++;
    }
    if (actorId) {
      await prisma.auditActivityLog.create({
        data: {
          actor_id: actorId,
          action: 'ENGAGEMENT_ASSIGNMENT_EMAIL',
          entity_type: 'AuditEngagement',
          entity_id: engagementId,
          details: sent
            ? `Assignment email sent to ${sent} of ${recipients.length} team member(s).`
            : `Assignment email not sent: ${last.skipped || last.error || 'unknown reason'}.`,
        },
      });
    }
    return sent ? { sent: true, recipients: sent } : { ...last, recipients: 0 };
  } catch (err: any) {
    return { sent: false, error: err.message, recipients: 0 };
  }
};
