import { Request, Response } from 'express';
import { prisma } from '../lib/prisma';
import { AuthenticatedRequest } from '../middleware/auth';
import { canRemove, constitutionRole } from '../../../shared/types';
import { persistUploadedFile, readUploadedFile, removeUploadedFile } from '../middleware/upload';

const GSTIN_REGEX = /^[0-9]{2}[A-Z0-9]{13}$/;
// Company identification numbers (Client Addition, Section 1)
const CIN_REGEX = /^[LUFlu][0-9]{5}[A-Za-z]{2}[0-9]{4}[A-Za-z]{3}[0-9]{6}$/; // 21 chars; LLPIN (AAA-1234) also accepted
const LLPIN_REGEX = /^[A-Za-z]{3}-?[0-9]{4}$/;
const TAN_REGEX = /^[A-Za-z]{4}[0-9]{5}[A-Za-z]$/;

/** Checks CIN / TAN; returns an error message or null. */
const checkIds = (body: any): string | null => {
  const cin = String(body.cin || '').trim();
  const tan = String(body.tan || '').trim();
  if (cin && !CIN_REGEX.test(cin) && !LLPIN_REGEX.test(cin)) return `CIN "${cin}" is not valid (21 characters, e.g. L17110MH1973PLC019786; LLPIN like AAB-1234 is also accepted).`;
  if (tan && !TAN_REGEX.test(tan)) return `TAN "${tan}" is not valid (10 characters, e.g. DELA12345B).`;
  return null;
};
const REGISTRATION_DOC_TYPES = ['AOA', 'MOA', 'Others'];

const clientInclude = {
  _count: { select: { engagements: true, documents: true } },
  points_of_contact: { orderBy: [{ is_primary: 'desc' as const }, { poc_id: 'asc' as const }] },
  constitution_members: { orderBy: { member_id: 'asc' as const } },
  engagements: {
    select: {
      engagement_id: true,
      status: true,
      start_date: true,
      end_date: true,
      audit_type: { select: { audit_name: true } },
    },
  },
};

const withPictureUrl = (c: any) => ({
  ...c,
  profile_pic_url: c.profile_pic_key ? `/uploads/${c.profile_pic_key}` : null,
});

const parseArray = (val: any): any[] => {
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

type Contact = { name: string; mobile?: string; email?: string; address?: string; is_primary?: boolean };
type GstReg = { state_code?: string; state?: string; gstin: string; address?: string };

const normalizeContacts = (raw: any): { contacts: Contact[]; error?: string } => {
  const contacts: Contact[] = parseArray(raw)
    .map((c: any) => ({
      name: String(c?.name || '').trim(),
      mobile: String(c?.mobile || '').trim(),
      email: String(c?.email || '').trim().toLowerCase(),
      address: String(c?.address || '').trim(),
      is_primary: Boolean(c?.is_primary),
    }))
    .filter((c) => c.name);

  if (contacts.length === 0) return { contacts, error: 'Add at least one point of contact.' };

  // Exactly one primary contact
  const primaryIdx = contacts.findIndex((c) => c.is_primary);
  contacts.forEach((c, i) => (c.is_primary = i === (primaryIdx >= 0 ? primaryIdx : 0)));
  return { contacts };
};

type Member = { member_role: string; name: string; mobile: string | null; email: string | null; address: string | null; pan: string | null };
const PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]$/;

/**
 * Key persons of the nature of incorporation (directors, proprietor, partners, karta...).
 * Returns null when the request does not send the list (older callers): saved persons are then kept.
 */
const normalizeMembers = (raw: any, constitutionType: any): { members: Member[] | null; error?: string } => {
  if (raw === undefined) return { members: null };
  const info = constitutionRole(constitutionType ? String(constitutionType) : null);
  const members: Member[] = parseArray(raw)
    .map((m: any) => ({
      member_role: info?.role || String(m?.member_role || 'Key Person').slice(0, 60),
      name: String(m?.name || '').trim().slice(0, 200),
      mobile: String(m?.mobile || '').trim().slice(0, 40) || null,
      email: String(m?.email || '').trim().toLowerCase().slice(0, 200) || null,
      address: String(m?.address || '').trim().slice(0, 500) || null,
      pan: String(m?.pan || '').trim().toUpperCase().slice(0, 10) || null,
    }))
    .filter((m) => m.name);
  if (info?.single && members.length > 1) return { members, error: `Only one ${info.role} can be entered for this nature of incorporation.` };
  const badPan = members.find((m) => m.pan && !PAN_REGEX.test(m.pan));
  if (badPan) return { members, error: `PAN of ${badPan.name} is not valid (10 characters, e.g. ABCDE1234F).` };
  return { members };
};

const normalizeGst = (raw: any): { regs: GstReg[]; error?: string } => {
  const regs: GstReg[] = parseArray(raw)
    .map((g: any) => ({
      state_code: String(g?.state_code || '').trim(),
      state: String(g?.state || '').trim(),
      gstin: String(g?.gstin || '').trim().toUpperCase(),
      address: String(g?.address || '').trim(),
    }))
    .filter((g) => g.gstin || g.state);

  for (const g of regs) {
    if (!g.gstin) return { regs, error: `GSTIN is required for ${g.state || 'each selected state'}.` };
    if (!GSTIN_REGEX.test(g.gstin)) return { regs, error: `GSTIN "${g.gstin}" is not a valid 15-character GSTIN.` };
    if (!g.state_code) g.state_code = g.gstin.slice(0, 2);
  }
  const seen = new Set<string>();
  for (const g of regs) {
    if (seen.has(g.gstin)) return { regs, error: `GSTIN ${g.gstin} is entered more than once.` };
    seen.add(g.gstin);
  }
  return { regs };
};

const buildClientData = (body: any, contacts: Contact[], regs: GstReg[]) => {
  const primary = contacts.find((c) => c.is_primary) || contacts[0];
  return {
    client_name: String(body.client_name || '').trim(),
    nature_of_client: body.nature_of_client ? String(body.nature_of_client).trim() : null,
    msme_status: body.msme_status === 'Yes' ? 'Yes' : 'No',
    pan: body.pan ? String(body.pan).trim().toUpperCase() : null,
    cin: body.cin ? String(body.cin).trim().toUpperCase() : null,
    tan: body.tan ? String(body.tan).trim().toUpperCase() : null,
    constitution_type: body.constitution_type ? String(body.constitution_type).trim().slice(0, 120) : null,
    business_description: body.business_description ? String(body.business_description).trim().slice(0, 4000) : null,
    address: body.address ? String(body.address).trim() : null,
    gst_registrations: regs as any,
    gstin: regs[0]?.gstin || null,
    // legacy summary columns used by cards / other modules
    contact_person: primary?.name || null,
    email: primary?.email || null,
    phone: primary?.mobile || null,
    contact_details: primary ? [primary.name, primary.mobile, primary.email].filter(Boolean).join(' • ') : '',
  };
};

export const listClients = async (_req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const clients = await prisma.client.findMany({
      include: clientInclude,
      orderBy: { created_at: 'desc' },
    });
    res.json({ success: true, data: clients.map(withPictureUrl) });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

export const getClientById = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const clientId = parseInt(req.params.id, 10);
    const client = await prisma.client.findUnique({
      where: { client_id: clientId },
      include: {
        ...clientInclude,
        documents: {
          where: { category: 'Registration' },
          orderBy: { uploaded_at: 'desc' },
          include: { uploader: { select: { user_id: true, name: true } } },
        },
      },
    });

    if (!client) {
      res.status(404).json({ error: 'Client not found.' });
      return;
    }
    res.json({ success: true, data: withPictureUrl(client) });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

export const createClient = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const body = req.body || {};
    if (!String(body.client_name || '').trim()) {
      res.status(400).json({ error: 'Company / Entity name is required.' });
      return;
    }
    if (!String(body.nature_of_client || '').trim()) {
      res.status(400).json({ error: 'Nature of Business is required.' });
      return;
    }

    const idErr = checkIds(body);
    if (idErr) {
      res.status(400).json({ error: idErr });
      return;
    }
    const { contacts, error: cErr } = normalizeContacts(body.points_of_contact);
    if (cErr) {
      res.status(400).json({ error: cErr });
      return;
    }
    const { regs, error: gErr } = normalizeGst(body.gst_registrations);
    if (gErr) {
      res.status(400).json({ error: gErr });
      return;
    }

    const { members, error: mErr } = normalizeMembers(body.constitution_members, body.constitution_type);
    if (mErr) {
      res.status(400).json({ error: mErr });
      return;
    }

    const newClient = await prisma.client.create({
      data: {
        ...buildClientData(body, contacts, regs),
        points_of_contact: { create: contacts.map((c) => ({ ...c, is_primary: !!c.is_primary })) },
        ...(members?.length ? { constitution_members: { create: members } } : {}),
      },
      include: clientInclude,
    });

    if (req.user) {
      await prisma.auditActivityLog.create({
        data: {
          actor_id: req.user.user_id,
          action: 'CREATE_CLIENT',
          entity_type: 'Client',
          entity_id: newClient.client_id,
          details: `Client registered: ${newClient.client_name} (${regs.length} GST registration(s), ${contacts.length} contact(s)).`,
        },
      });
    }

    res.status(201).json({ success: true, data: withPictureUrl(newClient) });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

export const updateClient = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const clientId = parseInt(req.params.id, 10);
    const body = req.body || {};

    const existing = await prisma.client.findUnique({ where: { client_id: clientId } });
    if (!existing) {
      res.status(404).json({ error: 'Client not found.' });
      return;
    }

    // Simple activate / deactivate toggle
    if (Object.keys(body).length === 1 && typeof body.is_active === 'boolean') {
      if (!body.is_active && !canRemove(req.user?.role)) {
        res.status(403).json({ error: 'Only a Partner can deactivate (remove) a client.' });
        return;
      }
      const updated = await prisma.client.update({
        where: { client_id: clientId },
        data: { is_active: body.is_active },
        include: clientInclude,
      });
      res.json({ success: true, data: withPictureUrl(updated) });
      return;
    }

    if (!String(body.client_name || '').trim()) {
      res.status(400).json({ error: 'Company / Entity name is required.' });
      return;
    }
    const idErr = checkIds(body);
    if (idErr) {
      res.status(400).json({ error: idErr });
      return;
    }
    const { contacts, error: cErr } = normalizeContacts(body.points_of_contact);
    if (cErr) {
      res.status(400).json({ error: cErr });
      return;
    }
    const { regs, error: gErr } = normalizeGst(body.gst_registrations);
    if (gErr) {
      res.status(400).json({ error: gErr });
      return;
    }
    const { members, error: mErr } = normalizeMembers(body.constitution_members, body.constitution_type);
    if (mErr) {
      res.status(400).json({ error: mErr });
      return;
    }
    // Removing saved contacts, GST registrations or key persons is reserved for partners
    if (!canRemove(req.user?.role)) {
      const before = await prisma.client.findUnique({
        where: { client_id: clientId },
        select: { gst_registrations: true, constitution_type: true, _count: { select: { points_of_contact: true, constitution_members: true } } },
      });
      const beforeGst = Array.isArray(before?.gst_registrations) ? (before!.gst_registrations as any[]).length : 0;
      // Changing the nature of incorporation replaces its persons, so that is not counted as a removal
      const sameType = (before?.constitution_type || '') === String(body.constitution_type || '');
      const fewerMembers = members !== null && sameType && members.length < (before?._count.constitution_members || 0);
      if (before && (contacts.length < before._count.points_of_contact || regs.length < beforeGst || fewerMembers)) {
        res.status(403).json({ error: 'Only a Partner can remove saved contacts, GST registrations or key persons.' });
        return;
      }
    }

    const updated = await prisma.$transaction(async (tx) => {
      if (members !== null) {
        // Keep fields this form does not edit (Aadhaar, photo) for persons that are still listed
        const old = await tx.clientConstitutionMember.findMany({ where: { client_id: clientId } });
        const byName = new Map(old.map((o) => [o.name.trim().toLowerCase(), o]));
        await tx.clientConstitutionMember.deleteMany({ where: { client_id: clientId } });
        if (members.length) {
          await tx.clientConstitutionMember.createMany({
            data: members.map((m) => {
              const o = byName.get(m.name.toLowerCase());
              return { ...m, client_id: clientId, aadhar: o?.aadhar ?? null, profile_pic_key: o?.profile_pic_key ?? null, is_alternative: o?.is_alternative ?? false };
            }),
          });
        }
      }
      await tx.clientPointOfContact.deleteMany({ where: { client_id: clientId } });
      return tx.client.update({
        where: { client_id: clientId },
        data: {
          ...buildClientData(body, contacts, regs),
          points_of_contact: { create: contacts.map((c) => ({ ...c, is_primary: !!c.is_primary })) },
        },
        include: clientInclude,
      });
    });

    if (req.user) {
      await prisma.auditActivityLog.create({
        data: {
          actor_id: req.user.user_id,
          action: 'UPDATE_CLIENT',
          entity_type: 'Client',
          entity_id: clientId,
          details: `Client updated: ${updated.client_name}.`,
        },
      });
    }

    res.json({ success: true, data: withPictureUrl(updated) });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// POST /clients/:id/picture  (multipart: picture)
export const uploadClientPicture = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const clientId = parseInt(req.params.id, 10);
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'No picture uploaded.' });
      return;
    }
    if (!(file.mimetype || '').startsWith('image/')) {
      res.status(400).json({ error: 'Client picture must be an image file.' });
      return;
    }
    const existing = await prisma.client.findUnique({ where: { client_id: clientId } });
    if (!existing) {
      res.status(404).json({ error: 'Client not found.' });
      return;
    }

    const key = await persistUploadedFile(file);
    if (existing.profile_pic_key) {
      await removeUploadedFile(existing.profile_pic_key).catch(() => undefined);
    }
    const updated = await prisma.client.update({
      where: { client_id: clientId },
      data: { profile_pic_key: key },
    });
    res.json({ success: true, data: withPictureUrl(updated) });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// ---------------------------------------------------------------------------
// Client documents (Registration certificates & Working-module documents)
// ---------------------------------------------------------------------------

// GET /clients/:id/documents?category=Registration|Working
export const listClientDocuments = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const clientId = parseInt(req.params.id, 10);
    const where: any = { client_id: clientId };
    if (req.query.category) where.category = String(req.query.category);

    const docs = await prisma.clientDocument.findMany({
      where,
      orderBy: { uploaded_at: 'desc' },
      include: {
        uploader: { select: { user_id: true, name: true, role: true } },
        engagement: { select: { engagement_id: true, audit_type: { select: { audit_name: true } } } },
      },
    });
    res.json({ success: true, data: docs });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// POST /clients/:id/documents  (multipart: files[], category, document_type, other_specify, engagement_id)
export const uploadClientDocuments = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const clientId = parseInt(req.params.id, 10);
    const files = (req.files as Express.Multer.File[]) || [];
    if (files.length === 0) {
      res.status(400).json({ error: 'Select at least one file to upload.' });
      return;
    }

    const client = await prisma.client.findUnique({ where: { client_id: clientId } });
    if (!client) {
      res.status(404).json({ error: 'Client not found.' });
      return;
    }

    const category = req.body.category === 'Working' ? 'Working' : 'Registration';
    let documentType = String(req.body.document_type || '').trim();
    const otherSpecify = String(req.body.other_specify || '').trim();
    const engagementId = req.body.engagement_id ? parseInt(req.body.engagement_id, 10) : null;

    if (category === 'Registration') {
      if (!REGISTRATION_DOC_TYPES.includes(documentType)) {
        res.status(400).json({ error: 'Document type must be AOA, MOA or Others.' });
        return;
      }
      if (documentType === 'Others' && !otherSpecify) {
        res.status(400).json({ error: 'Please specify the document for "Others".' });
        return;
      }
    } else {
      documentType = documentType || 'Working Document';
    }

    const created = [];
    for (const file of files) {
      const key = await persistUploadedFile(file);
      const doc = await prisma.clientDocument.create({
        data: {
          client_id: clientId,
          uploaded_by: req.user?.user_id || 1,
          category,
          document_type: documentType,
          other_specify: otherSpecify || null,
          document_name:
            category === 'Registration'
              ? documentType === 'Others'
                ? otherSpecify
                : documentType
              : file.originalname,
          file_name: file.originalname,
          storage_key: key,
          mime_type: file.mimetype || null,
          file_size: file.size || null,
          engagement_id: engagementId || null,
        },
        include: { uploader: { select: { user_id: true, name: true, role: true } } },
      });
      created.push(doc);
    }

    if (req.user) {
      await prisma.auditActivityLog.create({
        data: {
          actor_id: req.user.user_id,
          action: 'UPLOAD_CLIENT_DOCUMENT',
          entity_type: 'Client',
          entity_id: clientId,
          details: `Uploaded ${created.length} ${category.toLowerCase()} document(s) for ${client.client_name}: ${created
            .map((d) => d.file_name)
            .join(', ')}.`,
        },
      });
    }

    res.status(201).json({ success: true, data: created });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// GET /client-documents/:docId/download  (auth header required)
export const downloadClientDocument = async (req: Request, res: Response): Promise<void> => {
  try {
    const docId = parseInt(req.params.docId, 10);
    const doc = await prisma.clientDocument.findUnique({ where: { document_id: docId } });
    if (!doc) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    const fileData = await readUploadedFile(doc.storage_key);
    if (!fileData) {
      res.status(404).json({ error: 'File not found in storage.' });
      return;
    }
    res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(doc.file_name)}"`);
    res.setHeader('Content-Type', fileData.mimeType || doc.mime_type || 'application/octet-stream');
    res.send(fileData.buffer);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// DELETE /client-documents/:docId
export const deleteClientDocument = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const docId = parseInt(req.params.docId, 10);
    const doc = await prisma.clientDocument.findUnique({ where: { document_id: docId } });
    if (!doc) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    await removeUploadedFile(doc.storage_key).catch(() => undefined);
    await prisma.clientDocument.delete({ where: { document_id: docId } });

    if (req.user) {
      await prisma.auditActivityLog.create({
        data: {
          actor_id: req.user.user_id,
          action: 'DELETE_CLIENT_DOCUMENT',
          entity_type: 'Client',
          entity_id: doc.client_id,
          details: `Deleted client document ${doc.file_name}.`,
        },
      });
    }
    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// GET /clients/:id/working-documents -> all documents attached for this client
// (Working-module uploads + checklist evidence attached on any of the client's engagements)
export const listClientWorkingDocuments = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const clientId = parseInt(req.params.id, 10);

    const [docs, attachments] = await Promise.all([
      prisma.clientDocument.findMany({
        where: { client_id: clientId, category: 'Working' },
        include: {
          uploader: { select: { user_id: true, name: true, role: true } },
          engagement: { select: { engagement_id: true, audit_type: { select: { audit_name: true } } } },
        },
        orderBy: { uploaded_at: 'desc' },
      }),
      prisma.attachment.findMany({
        where: { working_item: { engagement: { client_id: clientId } } },
        include: {
          uploader: { select: { user_id: true, name: true, role: true } },
          working_item: {
            select: {
              working_id: true,
              engagement_id: true,
              checklist_item: { select: { item_ref: true } },
              engagement: { select: { audit_type: { select: { audit_name: true } } } },
            },
          },
        },
        orderBy: { uploaded_at: 'desc' },
      }),
    ]);

    const unified = [
      ...docs.map((d) => ({
        key: `doc-${d.document_id}`,
        source: 'Working' as const,
        id: d.document_id,
        file_name: d.file_name,
        mime_type: d.mime_type,
        file_size: d.file_size,
        uploaded_at: d.uploaded_at,
        uploader: d.uploader,
        engagement_id: d.engagement_id,
        engagement_label: d.engagement?.audit_type?.audit_name || null,
        reference: null as string | null,
        working_id: null as number | null,
        download_url: `/api/client-documents/${d.document_id}/download`,
      })),
      ...attachments.map((a) => ({
        key: `att-${a.attachment_id}`,
        source: 'Checklist' as const,
        id: a.attachment_id,
        file_name: a.file_name,
        mime_type: null as string | null,
        file_size: null as number | null,
        uploaded_at: a.uploaded_at,
        uploader: a.uploader,
        engagement_id: a.working_item.engagement_id,
        engagement_label: a.working_item.engagement?.audit_type?.audit_name || null,
        reference: a.working_item.checklist_item?.item_ref || null,
        working_id: a.working_item.working_id,
        download_url: `/api/attachments/${a.attachment_id}/download`,
      })),
    ].sort((x, y) => new Date(y.uploaded_at).getTime() - new Date(x.uploaded_at).getTime());

    res.json({ success: true, data: unified });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};
