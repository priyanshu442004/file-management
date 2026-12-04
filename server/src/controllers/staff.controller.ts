import { Response } from 'express';
import { prisma } from '../lib/prisma';
import { AuthenticatedRequest } from '../middleware/auth';
import bcrypt from 'bcryptjs';
import { persistUploadedFile } from '../middleware/upload';
import { DESIGNATION_ROLES, UserRole, canRemove, getVisibleSubordinateRoles } from '../../../shared/types';
import { sendMail, renderMail, APP_URL } from '../lib/mailer';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Next firm login ID in the AS-001, AS-002 ... series used for staff accounts. */
const nextLoginId = async (): Promise<string> => {
  const rows = await prisma.user.findMany({ where: { login_id: { startsWith: 'AS-' } }, select: { login_id: true } });
  const max = rows.reduce((m, r) => Math.max(m, parseInt(r.login_id.slice(3), 10) || 0), 0);
  return `AS-${String(max + 1).padStart(3, '0')}`;
};

const parseJsonArray = (val: any): any[] => {
  if (Array.isArray(val)) return val;
  if (typeof val === 'string' && val.trim()) {
    try {
      const parsed = JSON.parse(val);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
};

const extractFileUrl = async (
  files: Record<string, Express.Multer.File[]> | undefined,
  field: string
): Promise<string | undefined> => {
  const fileArr = files?.[field];
  if (fileArr && fileArr.length > 0) {
    const key = await persistUploadedFile(fileArr[0]);
    return `/uploads/${key}`;
  }
  return undefined;
};

export const listStaff = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const { status } = req.query;
    const whereClause: any = {};
    if (status && typeof status === 'string' && status !== 'ALL') {
      whereClause.approval_status = status;
    }

    const staffList = await prisma.staffProfile.findMany({
      where: whereClause,
      include: {
        user: { select: { user_id: true, name: true, email: true, role: true, login_id: true } },
      },
      orderBy: { created_at: 'desc' },
    });

    const now = new Date();
    const enriched = staffList.map((s) => {
      const expiresAt = new Date(s.temp_expires_at);
      const msLeft = expiresAt.getTime() - now.getTime();
      const daysRemaining = Math.max(0, Math.ceil(msLeft / (1000 * 60 * 60 * 24)));
      const isExpired = s.id_type === 'Temp' && s.approval_status === 'Pending' && msLeft <= 0;

      return {
        ...s,
        days_remaining: daysRemaining,
        is_expired: isExpired,
      };
    });

    res.json({ success: true, data: enriched });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

export const createStaff = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const files = req.files as Record<string, Express.Multer.File[]> | undefined;
    const {
      first_name,
      last_name,
      gender,
      age,
      marital_status,
      qualification,
      aadhar_number,
      pan_number,
      current_address,
      permanent_address,
      bank_account_no,
      confirm_bank_account_no,
      ifsc_code,
      branch_name,
      designation,
      nature_of_employee,
      whom_to_report,
      references,
      employment_type,
      agreed_salary,
      committed_increment_timeline,
      committed_increment_amount,
      official_email_app,
      official_mobile,
      official_email,
      admin_remarks,
      user_id,
      login_email,
      login_password,
    } = req.body;

    // Staff log in with their Mail ID and a default password set here (client feedback, Dec 2026)
    const loginEmail = String(login_email || official_email || '').trim().toLowerCase();
    if (!user_id) {
      if (!EMAIL_RE.test(loginEmail)) {
        res.status(400).json({ error: 'Mail ID of the staff member is required for login.' });
        return;
      }
      if (!login_password || String(login_password).length < 6) {
        res.status(400).json({ error: 'A default password of at least 6 characters is required for login.' });
        return;
      }
      if (await prisma.user.findUnique({ where: { email: loginEmail } })) {
        res.status(400).json({ error: `A login with the Mail ID ${loginEmail} already exists.` });
        return;
      }
      const callerRole = (req.user?.role || 'Article Trainee') as UserRole;
      const role = (DESIGNATION_ROLES as string[]).includes(designation) ? (designation as UserRole) : 'Article Trainee';
      if (callerRole !== 'Super Admin' && !getVisibleSubordinateRoles(callerRole).includes(role)) {
        res.status(403).json({ error: `As a ${callerRole} you cannot create a login with the designation ${role}.` });
        return;
      }
    }

    if (!first_name || !last_name || !aadhar_number || !pan_number || !bank_account_no) {
      res.status(400).json({
        error: 'First name, Last name, Aadhar number, PAN number, and Bank Account number are required.',
      });
      return;
    }

    if (confirm_bank_account_no !== undefined && bank_account_no !== confirm_bank_account_no) {
      res.status(400).json({ error: 'Bank Account Number and Re-entered Account Number do not match.' });
      return;
    }

    // Initially creates a Temporary Employee ID valid for 7 Days
    const empCode = `TEMP-${Date.now().toString().slice(-6)}`;
    const tempExpiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    let linkedUserId: number | null = user_id ? parseInt(user_id, 10) : null;
    let createdLogin: { login_id: string; email: string } | null = null;
    if (!linkedUserId) {
      const role = (DESIGNATION_ROLES as string[]).includes(designation) ? designation : 'Article Trainee';
      const loginId = await nextLoginId();
      const u = await prisma.user.create({
        data: {
          name: `${String(first_name).trim()} ${String(last_name).trim()}`.trim(),
          email: loginEmail,
          password_hash: await bcrypt.hash(String(login_password), 10),
          role,
          login_id: loginId,
          auth_provider: 'local',
          must_change_password: true, // default password: replaced at first login
        },
      });
      linkedUserId = u.user_id;
      createdLogin = { login_id: loginId, email: loginEmail };
    }

    const staff = await prisma.staffProfile.create({
      data: {
        user_id: linkedUserId,
        emp_code: empCode,
        id_type: 'Temp',
        approval_status: 'Pending',
        temp_expires_at: tempExpiresAt,
        first_name: first_name.trim(),
        last_name: last_name.trim(),
        gender: gender || 'Male',
        age: parseInt(age, 10) || 18,
        marital_status: marital_status || 'Single',
        qualification: qualification || '',
        profile_pic_url: await extractFileUrl(files, 'profile_pic'),
        aadhar_number: aadhar_number.trim(),
        aadhar_doc_url: await extractFileUrl(files, 'aadhar_doc'),
        pan_number: pan_number.trim().toUpperCase(),
        pan_doc_url: await extractFileUrl(files, 'pan_doc'),
        certificate_doc_url: await extractFileUrl(files, 'certificate_doc'),
        current_address: current_address || '',
        permanent_address: permanent_address || '',
        bank_account_no: bank_account_no.trim(),
        ifsc_code: (ifsc_code || '').trim().toUpperCase(),
        branch_name: (branch_name || '').trim(),
        cancelled_cheque_url: await extractFileUrl(files, 'cancelled_cheque'),
        designation: designation || 'Article Trainee',
        nature_of_employee: nature_of_employee || '',
        whom_to_report: parseJsonArray(whom_to_report),
        references: parseJsonArray(references),
        employment_type: employment_type || null,
        agreed_salary: agreed_salary || null,
        committed_increment_timeline: committed_increment_timeline || null,
        committed_increment_amount: committed_increment_amount || null,
        official_email_app: official_email_app || null,
        official_mobile: official_mobile || null,
        official_email: official_email || (createdLogin ? createdLogin.email : null),
        joining_letter_url: await extractFileUrl(files, 'joining_letter'),
        offer_letter_url: await extractFileUrl(files, 'offer_letter'),
        memo_misconduct_url: await extractFileUrl(files, 'memo_misconduct'),
        admin_remarks: admin_remarks || null,
        created_by: req.user?.user_id || null,
      },
    });

    if (req.user) {
      await prisma.auditActivityLog.create({
        data: {
          actor_id: req.user.user_id,
          action: 'CREATE_STAFF_TEMP',
          entity_type: 'StaffProfile',
          entity_id: staff.staff_id,
          details: `Created temporary staff profile ${staff.first_name} ${staff.last_name} (${staff.emp_code}), expires in 7 days.`,
        },
      });
    }

    let mailNote = '';
    if (createdLogin) {
      const mail = await sendMail(
        createdLogin.email,
        'Your login for the Agarwal & Saxena audit system',
        renderMail(
          'Your login account is ready',
          [
            `Dear ${staff.first_name} ${staff.last_name},`,
            'A login has been created for you on the audit engagement management system.',
            `Mail ID: ${createdLogin.email}`,
            `Login ID: ${createdLogin.login_id}`,
            'Password: the default password given to you by the office. Please change it after your first sign-in.',
          ],
          { label: 'Sign in', url: `${APP_URL}/login` }
        )
      );
      mailNote = mail.sent ? ' Login details emailed.' : '';
    }

    res.status(201).json({
      success: true,
      message: `Temporary Staff ID ${staff.emp_code} created (valid for 7 days pending Admin approval).${
        createdLogin ? ` Login ID ${createdLogin.login_id} created for ${createdLogin.email}.` : ''
      }${mailNote}`,
      data: staff,
      login: createdLogin,
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

export const updateStaff = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const staffId = parseInt(req.params.id, 10);
    const files = req.files as Record<string, Express.Multer.File[]> | undefined;
    const body = req.body;

    const existing = await prisma.staffProfile.findUnique({ where: { staff_id: staffId } });
    if (!existing) {
      res.status(404).json({ error: 'Staff profile not found.' });
      return;
    }

    if (
      body.bank_account_no &&
      body.confirm_bank_account_no !== undefined &&
      body.bank_account_no !== body.confirm_bank_account_no
    ) {
      res.status(400).json({ error: 'Bank Account Number and Re-entered Account Number do not match.' });
      return;
    }

    const updateData: any = {};
    const stringFields = [
      'first_name',
      'last_name',
      'gender',
      'marital_status',
      'qualification',
      'aadhar_number',
      'pan_number',
      'current_address',
      'permanent_address',
      'bank_account_no',
      'ifsc_code',
      'branch_name',
      'designation',
      'nature_of_employee',
      'employment_type',
      'agreed_salary',
      'committed_increment_timeline',
      'committed_increment_amount',
      'official_email_app',
      'official_mobile',
      'official_email',
      'admin_remarks',
    ];

    for (const f of stringFields) {
      if (body[f] !== undefined) {
        updateData[f] = typeof body[f] === 'string' ? body[f].trim() : body[f];
      }
    }

    if (body.age !== undefined) updateData.age = parseInt(body.age, 10) || existing.age;
    if (body.whom_to_report !== undefined) updateData.whom_to_report = parseJsonArray(body.whom_to_report);
    if (body.references !== undefined) updateData.references = parseJsonArray(body.references);

    const fileMap: Record<string, string> = {
      profile_pic: 'profile_pic_url',
      aadhar_doc: 'aadhar_doc_url',
      pan_doc: 'pan_doc_url',
      certificate_doc: 'certificate_doc_url',
      cancelled_cheque: 'cancelled_cheque_url',
      joining_letter: 'joining_letter_url',
      offer_letter: 'offer_letter_url',
      memo_misconduct: 'memo_misconduct_url',
    };

    for (const [inputField, dbCol] of Object.entries(fileMap)) {
      const url = await extractFileUrl(files, inputField);
      if (url) updateData[dbCol] = url;
    }

    const updated = await prisma.staffProfile.update({
      where: { staff_id: staffId },
      data: updateData,
    });

    res.json({ success: true, message: 'Staff profile updated successfully.', data: updated });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

export const decideStaffApproval = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const staffId = parseInt(req.params.id, 10);
    const files = req.files as Record<string, Express.Multer.File[]> | undefined;
    const {
      decision,
      employment_type,
      agreed_salary,
      committed_increment_timeline,
      committed_increment_amount,
      official_email_app,
      official_mobile,
      official_email,
      admin_remarks,
    } = req.body;

    if (!decision || !['Approved', 'Deleted', 'Review'].includes(decision)) {
      res.status(400).json({ error: "Decision must be 'Approved', 'Deleted', or 'Review'." });
      return;
    }

    if (decision === 'Deleted' && !canRemove(req.user?.role)) {
      res.status(403).json({ error: 'Only a Partner can reject or terminate staff.' });
      return;
    }
    if (decision !== 'Deleted' && !['Super Admin', 'Admin'].includes(req.user?.role || '')) {
      res.status(403).json({ error: 'Only an Admin can approve staff or mark them for review.' });
      return;
    }

    const existing = await prisma.staffProfile.findUnique({ where: { staff_id: staffId } });
    if (!existing) {
      res.status(404).json({ error: 'Staff profile not found.' });
      return;
    }

    const updateData: any = {
      approval_status: decision,
      approved_by: req.user?.user_id || null,
      approved_at: new Date(),
    };

    if (decision === 'Approved') {
      updateData.id_type = 'Permanent';
      if (existing.emp_code.startsWith('TEMP-')) {
        updateData.emp_code = `PERM-${String(existing.staff_id).padStart(4, '0')}`;
      }
    } else if (decision === 'Review') {
      // Renew 7-day temp review window
      updateData.temp_expires_at = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    }

    if (employment_type !== undefined) updateData.employment_type = employment_type;
    if (agreed_salary !== undefined) updateData.agreed_salary = agreed_salary;
    if (committed_increment_timeline !== undefined) {
      updateData.committed_increment_timeline = committed_increment_timeline;
    }
    if (committed_increment_amount !== undefined) {
      updateData.committed_increment_amount = committed_increment_amount;
    }
    if (official_email_app !== undefined) updateData.official_email_app = official_email_app;
    if (official_mobile !== undefined) updateData.official_mobile = official_mobile;
    if (official_email !== undefined) updateData.official_email = official_email;
    if (admin_remarks !== undefined) updateData.admin_remarks = admin_remarks;

    const joiningUrl = await extractFileUrl(files, 'joining_letter');
    const offerUrl = await extractFileUrl(files, 'offer_letter');
    const memoUrl = await extractFileUrl(files, 'memo_misconduct');
    if (joiningUrl) updateData.joining_letter_url = joiningUrl;
    if (offerUrl) updateData.offer_letter_url = offerUrl;
    if (memoUrl) updateData.memo_misconduct_url = memoUrl;

    const updated = await prisma.staffProfile.update({
      where: { staff_id: staffId },
      data: updateData,
    });
    if (existing.user_id) {
      // Terminated staff can no longer sign in; approval / review re-enables the login
      await prisma.user.update({ where: { user_id: existing.user_id }, data: { is_active: decision !== 'Deleted' } });
    }

    if (req.user) {
      await prisma.auditActivityLog.create({
        data: {
          actor_id: req.user.user_id,
          action: `STAFF_${decision.toUpperCase()}`,
          entity_type: 'StaffProfile',
          entity_id: staffId,
          details: `Staff ${updated.first_name} ${updated.last_name} (${updated.emp_code}) marked ${decision}.`,
        },
      });
    }

    res.json({
      success: true,
      message:
        decision === 'Approved'
          ? `Approved! Converted to Permanent ID ${updated.emp_code}.`
          : `Staff status updated to ${decision}.`,
      data: updated,
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};
