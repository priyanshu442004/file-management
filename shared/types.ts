export type UserRole =
  | 'Super Admin'
  | 'Admin'
  | 'Partner'
  | 'Quality Partner'
  | 'Manager'
  | 'Senior'
  | 'Article Trainee';

// Firm designations (client-confirmed): Partner, Manager, Senior, Article Trainees, Quality Partner
export const DESIGNATION_ROLES: UserRole[] = [
  'Partner',
  'Quality Partner',
  'Manager',
  'Senior',
  'Article Trainee',
];

export const ALL_ROLES: UserRole[] = ['Super Admin', 'Admin', ...DESIGNATION_ROLES];

// Can register clients, create engagements and assign teams
export const MANAGEMENT_ROLES: UserRole[] = ['Super Admin', 'Admin', 'Partner', 'Quality Partner', 'Manager'];

// Can write review comments in the Query Sheet
export const REVIEWER_ROLES: UserRole[] = ['Super Admin', 'Admin', 'Partner', 'Quality Partner', 'Manager', 'Senior'];

// Partner-only engagement information (Signing Date, Archival Date, UDIN sign-off)
export const PARTNER_ROLES: UserRole[] = ['Super Admin', 'Partner', 'Quality Partner'];

// Removing anything (checklists, sub checklist points, attachments, documents, staff) is reserved
// for partners and admins (client feedback, Dec 2026: "for admin and partner")
export const REMOVE_ROLES: UserRole[] = ['Super Admin', 'Admin', 'Partner', 'Quality Partner'];
export const canRemove = (role: string | undefined | null): boolean => hasRole(role, REMOVE_ROLES);

// Editing the predefined (master) checklist points and moving rows with cut / paste:
// Partner, Admin and Manager levels (client feedback, Dec 2026)
export const EDIT_PREDEFINED_ROLES: UserRole[] = ['Super Admin', 'Admin', 'Partner', 'Quality Partner', 'Manager'];
export const canEditPredefined = (role: string | undefined | null): boolean => hasRole(role, EDIT_PREDEFINED_ROLES);

// Uploading the statutory checklist library (BGJC folder) into the app
export const LIBRARY_ROLES: UserRole[] = ['Super Admin', 'Admin', 'Partner', 'Quality Partner'];

// Staff onboarding & user provisioning
export const STAFF_MANAGER_ROLES: UserRole[] = ['Super Admin', 'Admin', 'Partner', 'Manager'];

// Audit Trail visibility
export const AUDIT_TRAIL_ROLES: UserRole[] = ['Super Admin', 'Admin', 'Partner', 'Quality Partner'];

export const hasRole = (role: string | undefined | null, allowed: UserRole[]): boolean =>
  !!role && allowed.includes(role as UserRole);

// Legacy role names (pre Nov-2026) -> current designations
export const LEGACY_ROLE_MAP: Record<string, UserRole> = {
  'Engagement Partner': 'Partner',
  'Engagement Lead': 'Manager',
  'Reviewer': 'Senior',
  'Performer': 'Article Trainee',
};

export const ROLE_HIERARCHY: Record<UserRole, number> = {
  'Super Admin': 1,
  'Admin': 2,
  'Partner': 3,
  'Quality Partner': 3,
  'Manager': 4,
  'Senior': 5,
  'Article Trainee': 6,
};

// Returns roles visible to a given role strictly following downward hierarchy
export const getVisibleSubordinateRoles = (role: UserRole): UserRole[] => {
  if (role === 'Super Admin') return [...ALL_ROLES];
  if (role === 'Admin') return [...DESIGNATION_ROLES];
  if (role === 'Partner' || role === 'Quality Partner') return ['Manager', 'Senior', 'Article Trainee'];
  if (role === 'Manager') return ['Senior', 'Article Trainee'];
  return ['Article Trainee'];
};

/**
 * Stored status values. Display names differ for legacy values (see STATUS_LABELS):
 * 'Pending' is shown as "Reviewed". Sub checklist points no longer use "Started" (Dec 2026);
 * a parent checklist whose points are partly done shows "In Progress".
 * 'Modified Since Reviewed' can be picked by hand and is also set automatically when a reviewed point is changed.
 */
export type WorkingItemStatus =
  | 'Not Started'
  | 'Started'
  | 'In Progress'
  | 'Pending'
  | 'Completed'
  | 'Modified Since Reviewed';

export type ReviewDecision = 'Approved' | 'Returned' | 'Requires Clarification';

export type AdditionalActivityMode = 'task' | 'working_item' | 'optional';

export interface UserDTO {
  user_id: number;
  name: string;
  email: string;
  role: UserRole;
  auth_provider: string;
  login_id: string;
  google_id?: string | null;
  is_active?: boolean;
  /** Set for accounts given a default password: the user must set their own before using the app. */
  must_change_password?: boolean;
  created_at: string;
}

export interface ClientDTO {
  client_id: number;
  client_name: string;
  contact_person?: string | null;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  contact_details: string;
  is_active?: boolean;
  created_at: string;
  _count?: {
    engagements: number;
  };
}

export interface AuditTypeDTO {
  audit_type_id: number;
  audit_name: string;
  description: string;
  is_active: boolean;
  _count?: {
    checklist_items: number;
    engagements: number;
  };
}

export interface ChecklistItemDTO {
  checklist_item_id: number;
  audit_type_id: number;
  item_ref: string;
  phase_category: string;
  procedure: string;
  accounting_reference: string;
}

export interface EngagementTeamMemberDTO {
  engagement_team_id: number;
  engagement_id: number;
  user_id: number;
  assigned_role: string;
  assigned_at: string;
  user: UserDTO;
}

export interface AttachmentDTO {
  attachment_id: number;
  working_id: number;
  uploaded_by: number;
  file_name: string;
  file_url: string;
  storage_key: string;
  uploaded_at: string;
  uploader?: {
    user_id: number;
    name: string;
    role: string;
  };
}

export interface WorkingItemReviewDTO {
  review_id: number;
  working_id: number;
  reviewer_id: number;
  decision: ReviewDecision;
  review_comments: string;
  reviewed_at: string;
  reviewer?: UserDTO;
}

export interface WorkingItemSubmissionDTO {
  submission_id: number;
  working_id: number;
  submitted_by: number;
  submitted_at: string;
  submission_notes: string | null;
  submitter?: UserDTO;
}

export interface WorkingItemDTO {
  working_id: number;
  engagement_id: number;
  checklist_item_id: number;
  performed_by: number;
  reviewed_by: number | null;
  accounting_reference_snapshot: string;
  status: WorkingItemStatus;
  observations_remarks: string | null;
  working_paper_ref?: string | null;
  submitted_at: string | null;
  checklist_item: ChecklistItemDTO;
  performer?: UserDTO;
  reviewer?: UserDTO | null;
  attachments?: AttachmentDTO[];
  submissions?: WorkingItemSubmissionDTO[];
  reviews?: WorkingItemReviewDTO[];
}

export interface AuditEngagementDTO {
  engagement_id: number;
  client_id: number;
  audit_type_id: number;
  created_by: number;
  start_date: string;
  end_date: string;
  status: string;
  durationDays?: number;
  udin?: string | null;
  udin_signoff_date?: string | null;
  udin_partner_notes?: string | null;
  client: ClientDTO;
  audit_type: AuditTypeDTO;
  creator?: UserDTO;
  team_members?: EngagementTeamMemberDTO[];
  working_items?: WorkingItemDTO[];
  stats?: {
    total: number;
    completedOrPending: number;
    inProgress: number;
    started: number;
    notStarted: number;
    percent: number;
  };
}

export interface AdditionalActivityDTO {
  activity_id: number;
  engagement_id?: number | null;
  activity_name: string;
  description: string;
  mode: AdditionalActivityMode;
  status: string;
  assigned_to?: number | null;
  completed_at?: string | null;
}

export interface AuditActivityLogDTO {
  log_id: number;
  actor_id: number;
  action: string;
  entity_type: string;
  entity_id: number;
  details?: string | null;
  timestamp: string;
  actor?: UserDTO;
}

// 7 Original Excel Categories
export const ORIGINAL_EXCEL_CATEGORIES = [
  'Pre-Engagement & Planning',
  'Inquiries & General Procedures',
  'Analytical Procedures',
  'Statement of Profit & Loss (P&L) Procedures',
  'Balance Sheet (Statement of Assets & Liabilities) Procedures',
  'SEBI LODR Regulatory & Specific Disclosures',
  'Completion & Reporting',
] as const;

// 5 High-Level Blueprint Phases
export const BLUEPRINT_PHASES = [
  'Phase 1: Planning',
  'Phase 2: Inquiries & Analytics',
  'Phase 3: Financial Statements',
  'Phase 4: SEBI LODR Disclosures',
  'Phase 5: Completion & Reporting',
] as const;

// Strict category-to-phase mapping
export const CATEGORY_TO_PHASE_MAP: Record<string, string> = {
  'Pre-Engagement & Planning': 'Phase 1: Planning',
  'Inquiries & General Procedures': 'Phase 2: Inquiries & Analytics',
  'Analytical Procedures': 'Phase 2: Inquiries & Analytics',
  'Statement of Profit & Loss (P&L) Procedures': 'Phase 3: Financial Statements',
  'Balance Sheet (Statement of Assets & Liabilities) Procedures': 'Phase 3: Financial Statements',
  'SEBI LODR Regulatory & Specific Disclosures': 'Phase 4: SEBI LODR Disclosures',
  'Completion & Reporting': 'Phase 5: Completion & Reporting',
};

// Strict Execution Statuses
export const STRICT_STATUSES: WorkingItemStatus[] = [
  'Not Started',
  'Started',
  'In Progress',
  'Pending',
  'Completed',
  'Modified Since Reviewed',
];

// Stored value of the "Reviewed" status (kept as 'Pending' so existing data and reports keep working)
export const REVIEWED_STATUS: WorkingItemStatus = 'Pending';
export const DRAFT_STATUS: WorkingItemStatus = 'In Progress';
export const MODIFIED_SINCE_REVIEWED: WorkingItemStatus = 'Modified Since Reviewed';

export const STATUS_LABELS: Record<string, string> = {
  'Not Started': 'Not Started',
  Started: 'In Progress',
  'In Progress': 'In Progress',
  Pending: 'Reviewed',
  Completed: 'Completed',
  'Modified Since Reviewed': 'Modified Since Reviewed',
};
export const statusDisplay = (s: string): string => STATUS_LABELS[s] || s;

// Statuses a sub checklist point can hold (no "Started" since Dec 2026)
export const SUB_ITEM_STATUSES: WorkingItemStatus[] = ['Not Started', 'Completed', 'Pending', 'Modified Since Reviewed'];

// Work on the point is finished (counts towards progress)
export const DONE_STATUSES: string[] = ['Pending', 'Completed', 'Modified Since Reviewed'];
export const isDoneStatus = (s: string): boolean => DONE_STATUSES.includes(s);

// Standard financial statement assertions (SA 315) offered in the sub checklist Assertion column
export const AUDIT_ASSERTIONS = [
  'Existence',
  'Occurrence',
  'Completeness',
  'Accuracy',
  'Cut-off',
  'Classification',
  'Valuation & Allocation',
  'Rights & Obligations',
  'Presentation & Disclosure',
] as const;

export const MAX_WORKING_DAYS = 45;

// ---------------------------------------------------------------------------
// File-based checklists (Statutory Audit, BGJC library): a checklist row holds folders and
// Excel workbooks instead of text points; Word files are its Guided Audit Procedures.
// ---------------------------------------------------------------------------
export type SubItemKind = 'point' | 'excel' | 'folder';
export const STATUTORY_CATEGORY = 'Statutory Audit Checklist';

/**
 * Master checklist rows: 'item' (copied into every new engagement of the type), 'section' (a statutory
 * section holder: carries the section's Guided Audit Procedures, never becomes a row) and 'custom'
 * (a checklist a user created inside one engagement).
 */
export type ChecklistItemKind = 'item' | 'section' | 'custom';

/** Heading shown for a statutory section, e.g. "Section A — Acceptance of Audit". */
export const sectionCategory = (ref: string, title: string) => `Section ${ref} — ${title}`;

/** Nature of incorporation of a client (Client Addition, Section 1). */
export const INCORPORATION_TYPES = [
  'Public Limited Company',
  'Private Limited Company',
  'One Person Company (OPC)',
  'Section 8 Company',
  'Limited Liability Partnership (LLP)',
  'Partnership Firm',
  'Sole Proprietorship',
  'Hindu Undivided Family (HUF)',
  'Trust',
  'Society',
  'Association of Persons (AOP) / BOI',
  'Co-operative Society',
  'Government / PSU',
  'Foreign Company / Branch',
  'Individual',
  'Others',
] as const;

/**
 * Key persons of each nature of incorporation (stored in client_constitution_members.member_role):
 * directors of a company, the proprietor, partners of a firm, the karta of an HUF, and so on.
 * `single` types have exactly one such person.
 */
export const CONSTITUTION_ROLES: Record<string, { role: string; plural: string; single?: boolean }> = {
  'Public Limited Company': { role: 'Director', plural: 'Directors' },
  'Private Limited Company': { role: 'Director', plural: 'Directors' },
  'One Person Company (OPC)': { role: 'Proprietor', plural: 'Proprietor', single: true },
  'Section 8 Company': { role: 'Director', plural: 'Directors' },
  'Limited Liability Partnership (LLP)': { role: 'Designated Partner', plural: 'Designated Partners' },
  'Partnership Firm': { role: 'Partner', plural: 'Partners' },
  'Sole Proprietorship': { role: 'Proprietor', plural: 'Proprietor', single: true },
  'Hindu Undivided Family (HUF)': { role: 'Karta', plural: 'Karta', single: true },
  Trust: { role: 'Trustee', plural: 'Trustees' },
  Society: { role: 'Office Bearer', plural: 'Office Bearers' },
  'Association of Persons (AOP) / BOI': { role: 'Member', plural: 'Members' },
  'Co-operative Society': { role: 'Office Bearer', plural: 'Office Bearers' },
  'Government / PSU': { role: 'Director', plural: 'Directors' },
  'Foreign Company / Branch': { role: 'Authorised Representative', plural: 'Authorised Representatives' },
  Individual: { role: 'Individual', plural: 'Individual', single: true },
  Others: { role: 'Key Person', plural: 'Key Persons' },
};
export const constitutionRole = (type?: string | null) => (type ? CONSTITUTION_ROLES[type] || CONSTITUTION_ROLES.Others : null);

/** Per-engagement layout of the checklist headings (rename / hide / add / order). */
export type ChecklistHeading = { name: string; hidden?: boolean; order?: number; added?: boolean };

/** Natural order for refs/names like "C2" < "C10", "4.9" < "4.10". */
export const naturalCompare = (a: string, b: string): number =>
  String(a || '').localeCompare(String(b || ''), 'en', { numeric: true, sensitivity: 'base' });

/** Category order of the parent checklist: the original Excel order first, then first appearance. */
export const categoryRank = (name: string): number => {
  const i = (ORIGINAL_EXCEL_CATEGORIES as readonly string[]).indexOf(name);
  return i === -1 ? ORIGINAL_EXCEL_CATEGORIES.length : i;
};

/**
 * Display order of an engagement's checklist rows. Rows carry an explicit sort_index once anything
 * has been pasted or moved; before that the order is category, then item ref.
 */
export const categoryOfRow = (wi: any): string => wi.display_category || wi.checklist_item?.phase_category || 'Other Procedures';

/** Display ref and title of a checklist row (a renamed row keeps its own). */
export const rowRef = (wi: any): string => wi.custom_ref || wi.checklist_item?.item_ref || '';

export const compareWorkingItems = (a: any, b: any): number => {
  const ca = a.display_category || a.checklist_item?.phase_category || '';
  const cb = b.display_category || b.checklist_item?.phase_category || '';
  if (ca !== cb) {
    return categoryRank(ca) - categoryRank(cb) || naturalCompare(ca, cb);
  }
  if (a.sort_index != null && b.sort_index != null && a.sort_index !== b.sort_index) return a.sort_index - b.sort_index;
  const byRef = naturalCompare(a.checklist_item?.item_ref || '', b.checklist_item?.item_ref || '');
  return byRef || a.working_id - b.working_id;
};
