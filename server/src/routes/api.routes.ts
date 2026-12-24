import { Router } from 'express';
import { login, getMe, updateMyProfile, changePassword, saveLoginLocation } from '../controllers/auth.controller';
import {
  listStaff,
  createStaff,
  updateStaff,
  decideStaffApproval,
} from '../controllers/staff.controller';
import { listUsers, createUser, updateUser } from '../controllers/users.controller';
import {
  listClients,
  getClientById,
  createClient,
  updateClient,
  uploadClientPicture,
  listClientDocuments,
  uploadClientDocuments,
  downloadClientDocument,
  deleteClientDocument,
  listClientWorkingDocuments,
} from '../controllers/clients.controller';
import { listAuditTypes, getAuditTypeChecklist } from '../controllers/audit-types.controller';
import {
  listEngagements,
  getEngagementById,
  createEngagement,
  signOffEngagement,
  updatePartnerDates,
  updateEngagementPeriod,
  updateChecklistHeadings,
} from '../controllers/engagements.controller';
import {
  listWorkingItems,
  updateWorkingItem,
  submitWorkingItem,
  reviewWorkingItem,
  getChecklistMeta,
  createChecklists,
  bulkUpdateWorkingItems,
} from '../controllers/working-items.controller';
import {
  getWorkingItemDetail,
  addSubItem,
  updateSubItem,
  deleteSubItem,
  uploadSubItemAttachment,
  requestSubItemUploadToken,
  registerSubItemAttachment,
  getSubItemAttachmentFile,
  deleteSubItemAttachment,
  reorderSubItems,
  bulkSetSubItemStatus,
  bulkSetChecklistsStatus,
  bulkUpdateSubItems,
  importSubItemTemplate,
} from '../controllers/sub-checklist.controller';
import {
  uploadAttachment,
  uploadMultipleAttachments,
  downloadAttachment,
  deleteAttachment,
  listAllEvidence,
} from '../controllers/attachments.controller';
import {
  listAdditionalActivities,
  updateAdditionalActivity,
} from '../controllers/additional-activities.controller';
import { getDashboardMetrics } from '../controllers/dashboard.controller';
import { listAuditTrail } from '../controllers/audit-trail.controller';
import { getWorkspaceSettings, updateWorkspaceSettings } from '../controllers/settings.controller';
import {
  importStatutoryLibrary,
  getStatutoryLibrary,
  getChecklistFile,
  listGuidedDocs,
  getWorkbook,
  saveWorkbook,
  listSectionDocs,
} from '../controllers/checklist-files.controller';
import { pasteSubItem, pasteWorkingItem, deleteWorkingItem, reorderWorkingItems } from '../controllers/clipboard.controller';
import {
  getSubItemTables,
  addTableRow,
  updateTableRow,
  deleteTableRow,
  reorderTableRows,
  deleteCellAttachment,
  getAttachmentWorkingCopy,
  saveAttachmentWorkingCopy,
} from '../controllers/checklist-tables.controller';
import {
  previewTrialBalance,
  importTrialBalance,
  getTrialBalanceSummary,
  deleteTrialBalance,
  getWorkingItemTrialBalance,
  listTrialBalances,
  getTrialBalanceFile,
  deleteTrialBalanceFile,
  getTrialBalanceLines,
} from '../controllers/trial-balance.controller';
import { getRollForwardSource } from '../controllers/roll-forward.controller';
import express from 'express';
import multer from 'multer';
import { authenticateToken, requireRole } from '../middleware/auth';
import { upload } from '../middleware/upload';
import {
  ALL_ROLES,
  MANAGEMENT_ROLES,
  REVIEWER_ROLES,
  PARTNER_ROLES,
  STAFF_MANAGER_ROLES,
  AUDIT_TRAIL_ROLES,
  REMOVE_ROLES,
  EDIT_PREDEFINED_ROLES,
  LIBRARY_ROLES,
} from '../../../shared/types';

const router = Router();

// --- Auth Routes ---
router.post('/auth/login', login);
router.get('/auth/me', authenticateToken, getMe);
router.post('/auth/location', authenticateToken, saveLoginLocation);
router.put('/auth/profile', authenticateToken, updateMyProfile);
router.post('/auth/change-password', authenticateToken, changePassword);

// --- User Management (Staff module -> Users & Access) ---
router.get('/users', authenticateToken, listUsers);
router.post('/users', authenticateToken, requireRole(STAFF_MANAGER_ROLES), createUser);
router.put('/users/:id', authenticateToken, requireRole(STAFF_MANAGER_ROLES), updateUser);

// --- Client Management ---
router.get('/clients', authenticateToken, listClients);
router.get('/clients/:id', authenticateToken, getClientById);
router.post('/clients', authenticateToken, requireRole(MANAGEMENT_ROLES), createClient);
router.put('/clients/:id', authenticateToken, requireRole(MANAGEMENT_ROLES), updateClient);
router.post(
  '/clients/:id/picture',
  authenticateToken,
  requireRole(MANAGEMENT_ROLES),
  upload.single('picture'),
  uploadClientPicture
);

// --- Client-wise documents (Registration certificates + Working module) ---
router.get('/clients/:id/documents', authenticateToken, listClientDocuments);
router.get('/clients/:id/working-documents', authenticateToken, listClientWorkingDocuments);
router.post(
  '/clients/:id/documents',
  authenticateToken,
  requireRole(ALL_ROLES),
  upload.array('files', 15),
  uploadClientDocuments
);
router.get('/client-documents/:docId/download', authenticateToken, downloadClientDocument);
router.delete('/client-documents/:docId', authenticateToken, requireRole(REMOVE_ROLES), deleteClientDocument);

// --- Audit Types & master checklists ---
router.get('/audit-types', authenticateToken, listAuditTypes);
router.get('/audit-types/:id/checklist', authenticateToken, getAuditTypeChecklist);

// --- Audit Engagements ---
router.get('/engagements', authenticateToken, listEngagements);
router.get('/engagements/:id', authenticateToken, getEngagementById);
router.post('/engagements', authenticateToken, requireRole(MANAGEMENT_ROLES), createEngagement);
router.get('/engagements/:id/roll-forward', authenticateToken, requireRole(MANAGEMENT_ROLES), getRollForwardSource);
router.put('/engagements/:id/partner-dates', authenticateToken, requireRole(PARTNER_ROLES), updatePartnerDates);
router.post('/engagements/:id/signoff', authenticateToken, requireRole(PARTNER_ROLES), signOffEngagement);
router.put('/engagements/:id/period', authenticateToken, requireRole(MANAGEMENT_ROLES), updateEngagementPeriod);
router.put('/engagements/:id/headings', authenticateToken, requireRole(EDIT_PREDEFINED_ROLES), updateChecklistHeadings);
router.get('/engagements/:id/checklist-meta', authenticateToken, getChecklistMeta);
router.post('/engagements/:id/checklists', authenticateToken, requireRole(EDIT_PREDEFINED_ROLES), createChecklists);
router.get('/checklist-items/:id/guided-docs', authenticateToken, listSectionDocs);

// --- Checklist rows (working items) ---
router.get('/working-items/engagement/:engagementId', authenticateToken, listWorkingItems);
router.put('/engagements/:id/checklist-order', authenticateToken, requireRole(EDIT_PREDEFINED_ROLES), reorderWorkingItems);
router.post('/working-items/paste', authenticateToken, requireRole(EDIT_PREDEFINED_ROLES), pasteWorkingItem);
router.put('/working-items/bulk', authenticateToken, requireRole(EDIT_PREDEFINED_ROLES), bulkUpdateWorkingItems);
router.delete('/working-items/:id', authenticateToken, requireRole(REMOVE_ROLES), deleteWorkingItem);
router.get('/working-items/:id/guided-docs', authenticateToken, listGuidedDocs);
router.get('/working-items/:id/detail', authenticateToken, getWorkingItemDetail);
router.put('/working-items/:id', authenticateToken, requireRole(ALL_ROLES), updateWorkingItem);
router.post('/working-items/:id/submit', authenticateToken, requireRole(ALL_ROLES), submitWorkingItem);
router.post('/working-items/:id/review', authenticateToken, requireRole(REVIEWER_ROLES), reviewWorkingItem);

// --- Sub checklists ---
router.post('/working-items/:id/sub-items', authenticateToken, requireRole(ALL_ROLES), addSubItem);
router.put('/working-items/:id/sub-items/order', authenticateToken, requireRole(ALL_ROLES), reorderSubItems);
router.put('/working-items/sub-items/status', authenticateToken, requireRole(ALL_ROLES), bulkSetChecklistsStatus);
router.put('/working-items/:id/sub-items/status', authenticateToken, requireRole(ALL_ROLES), bulkSetSubItemStatus);
router.put('/working-items/:id/sub-items/import', authenticateToken, requireRole(ALL_ROLES), importSubItemTemplate);
router.put('/sub-items/bulk', authenticateToken, requireRole(EDIT_PREDEFINED_ROLES), bulkUpdateSubItems);
router.post('/sub-items/paste', authenticateToken, requireRole(ALL_ROLES), pasteSubItem);
router.put('/sub-items/:subId', authenticateToken, requireRole(ALL_ROLES), updateSubItem);
router.get('/sub-items/:subId/workbook', authenticateToken, requireRole(ALL_ROLES), getWorkbook);
router.put(
  '/sub-items/:subId/workbook',
  authenticateToken,
  requireRole(ALL_ROLES),
  express.raw({ type: '*/*', limit: '60mb' }),
  saveWorkbook
);

// --- Statutory checklist library (BGJC folder): folders, Excel workbooks, Guided Audit Procedures ---
const libraryUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 150 * 1024 * 1024 } });
router.get('/library/statutory', authenticateToken, getStatutoryLibrary);
router.post('/library/statutory/import', authenticateToken, requireRole(LIBRARY_ROLES), libraryUpload.single('file'), importStatutoryLibrary);
router.get('/checklist-files/:fileId/file', authenticateToken, getChecklistFile);
router.delete('/sub-items/:subId', authenticateToken, requireRole(REMOVE_ROLES), deleteSubItem);
router.post('/sub-items/:subId/attachments', authenticateToken, requireRole(ALL_ROLES), upload.single('file'), uploadSubItemAttachment);
router.post('/sub-items/:subId/attachments/token', authenticateToken, requireRole(ALL_ROLES), requestSubItemUploadToken);
router.post('/sub-items/:subId/attachments/register', authenticateToken, requireRole(ALL_ROLES), registerSubItemAttachment);
router.get('/sub-items/attachments/:id/file', authenticateToken, requireRole(ALL_ROLES), getSubItemAttachmentFile);
router.delete('/sub-items/attachments/:id', authenticateToken, requireRole(REMOVE_ROLES), deleteSubItemAttachment);
router.get('/sub-items/attachments/:id/working-copy', authenticateToken, requireRole(ALL_ROLES), getAttachmentWorkingCopy);
router.put(
  '/sub-items/attachments/:id/working-copy',
  authenticateToken,
  requireRole(ALL_ROLES),
  express.raw({ type: '*/*', limit: '60mb' }),
  saveAttachmentWorkingCopy
);

// --- Checklist tables (an Excel questionnaire filled in as a table: points are columns, entries are rows) ---
router.get('/sub-items/:subId/tables', authenticateToken, requireRole(ALL_ROLES), getSubItemTables);
router.post('/checklist-tables/:tableId/rows', authenticateToken, requireRole(ALL_ROLES), addTableRow);
router.put('/checklist-tables/:tableId/row-order', authenticateToken, requireRole(ALL_ROLES), reorderTableRows);
router.put('/checklist-table-rows/:rowId', authenticateToken, requireRole(ALL_ROLES), updateTableRow);
router.delete('/checklist-table-rows/:rowId', authenticateToken, requireRole(ALL_ROLES), deleteTableRow);
router.delete('/checklist-table-rows/attachments/:id', authenticateToken, requireRole(ALL_ROLES), deleteCellAttachment);

// --- Trial balance (groups linked to checklist rows; shown on each row's lead schedule) ---
router.get('/engagements/:id/trial-balance', authenticateToken, requireRole(ALL_ROLES), getTrialBalanceSummary);
router.post('/engagements/:id/trial-balance/preview', authenticateToken, requireRole(ALL_ROLES), previewTrialBalance);
router.post('/engagements/:id/trial-balance', authenticateToken, requireRole(ALL_ROLES), importTrialBalance);
router.delete('/engagements/:id/trial-balance', authenticateToken, requireRole(EDIT_PREDEFINED_ROLES), deleteTrialBalance);
router.get('/engagements/:id/trial-balance/lines', authenticateToken, requireRole(ALL_ROLES), getTrialBalanceLines);
router.get('/trial-balances', authenticateToken, requireRole(ALL_ROLES), listTrialBalances);
router.get('/trial-balances/:fileId', authenticateToken, requireRole(ALL_ROLES), getTrialBalanceFile);
router.delete('/trial-balances/:fileId', authenticateToken, requireRole(ALL_ROLES), deleteTrialBalanceFile);
router.get('/working-items/:id/trial-balance', authenticateToken, requireRole(ALL_ROLES), getWorkingItemTrialBalance);

// --- Evidence & Attachments (checklist evidence) ---
router.post('/attachments/upload', authenticateToken, upload.single('file'), uploadAttachment);
router.post('/attachments/upload-multiple', authenticateToken, upload.array('files', 15), uploadMultipleAttachments);
router.get('/attachments/:id/download', downloadAttachment);
router.delete('/attachments/:id', authenticateToken, requireRole(REMOVE_ROLES), deleteAttachment);
router.get('/attachments', authenticateToken, listAllEvidence);

// --- Additional Governance Activities (Sheet 2) ---
router.get('/additional-activities', authenticateToken, listAdditionalActivities);
router.put(
  '/additional-activities/:id',
  authenticateToken,
  requireRole(REVIEWER_ROLES),
  updateAdditionalActivity
);

// --- Executive Dashboard Metrics ---
router.get('/dashboard/metrics', authenticateToken, getDashboardMetrics);

// --- Audit Trail ---
router.get('/audit-trail', authenticateToken, requireRole(AUDIT_TRAIL_ROLES), listAuditTrail);

// --- Workspace settings (My Profile & Workspace) ---
router.get('/settings/workspace', authenticateToken, getWorkspaceSettings);
router.put(
  '/settings/workspace',
  authenticateToken,
  requireRole(['Super Admin', 'Admin', 'Partner']),
  updateWorkspaceSettings
);

// --- Staff Onboarding & Profiles (Staff module) ---
const staffUploadFields = upload.fields([
  { name: 'profile_pic', maxCount: 1 },
  { name: 'aadhar_doc', maxCount: 1 },
  { name: 'pan_doc', maxCount: 1 },
  { name: 'cancelled_cheque', maxCount: 1 },
  { name: 'certificate_doc', maxCount: 1 },
  { name: 'joining_letter', maxCount: 1 },
  { name: 'offer_letter', maxCount: 1 },
  { name: 'memo_misconduct', maxCount: 1 },
]);

router.get('/staff', authenticateToken, listStaff);
router.post('/staff', authenticateToken, requireRole(STAFF_MANAGER_ROLES), staffUploadFields, createStaff);
router.put('/staff/:id', authenticateToken, requireRole(STAFF_MANAGER_ROLES), staffUploadFields, updateStaff);
router.post(
  '/staff/:id/decision',
  authenticateToken,
  requireRole(['Super Admin', 'Admin', 'Partner', 'Quality Partner']),
  staffUploadFields,
  decideStaffApproval
);

export default router;
