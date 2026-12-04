/**
 * One-time data migration (29 Nov 2026 client feedback round)
 *  1. Roles -> firm designations: Engagement Partner->Partner, Engagement Lead->Manager,
 *     Reviewer->Senior, Performer->Article Trainee (Quality Partner is new).
 *  2. Engagement team labels follow the same mapping.
 *  3. Fix checklist refs 4.10 / 5.10 that were imported from Excel as "4.1" / "5.1".
 *  4. Import firm staff from "Name_Designation_with_SNo (AS).xlsx" as user accounts.
 *
 * Run:  cd server && npx tsx -r dotenv/config ../prisma/migrate-designations.ts dotenv_config_path=../.env
 * Safe to re-run (idempotent).
 */
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

const ROLE_MAP: Record<string, string> = {
  'Engagement Partner': 'Partner',
  'Engagement Lead': 'Manager',
  Reviewer: 'Senior',
  Performer: 'Article Trainee',
};

const TEAM_LABEL_MAP: Record<string, string> = {
  Lead: 'Manager',
  'Engagement Lead': 'Manager',
  Performer: 'Article Trainee',
  Reviewer: 'Senior',
  'Engagement Partner': 'Partner',
};

// Excel designation -> system role
const EXCEL_DESIGNATION_MAP: Record<string, string> = {
  Partner: 'Partner',
  CA: 'Manager',
  'Paid Assistant': 'Senior',
  Article: 'Article Trainee',
};

const FIRM_STAFF: { sno: number; name: string; designation: string }[] = [
  { sno: 1, name: 'Darshan Chhajer', designation: 'Partner' },
  { sno: 2, name: 'Achal Jain', designation: 'Partner' },
  { sno: 3, name: 'Subhash Sharma', designation: 'Paid Assistant' },
  { sno: 4, name: 'Siddhant Sharma', designation: 'Paid Assistant' },
  { sno: 5, name: 'Rahul Kumar', designation: 'Paid Assistant' },
  { sno: 6, name: 'Amit Gupta', designation: 'Partner' },
  { sno: 7, name: 'Sachin Yadav', designation: 'Partner' },
  { sno: 8, name: 'Shivang Asati', designation: 'CA' },
  { sno: 9, name: 'Jai Prakash', designation: 'CA' },
  { sno: 10, name: 'Piyush Jha', designation: 'Article' },
  { sno: 11, name: 'Tanishka Yadav', designation: 'Article' },
  { sno: 12, name: 'Chitrakshi Garg', designation: 'Article' },
  { sno: 13, name: 'Hritik', designation: 'Article' },
  { sno: 14, name: 'Rahul Goyal', designation: 'Article' },
  { sno: 15, name: 'Prashant Badal', designation: 'Article' },
  { sno: 16, name: 'Lakshya Aggarwal', designation: 'Article' },
  { sno: 17, name: 'Sachin Sah', designation: 'Article' },
  { sno: 18, name: 'Raghav', designation: 'Article' },
  { sno: 19, name: 'Rohit Chaudhary', designation: 'Article' },
  { sno: 20, name: 'Mohd Ali Faiz Mansoori', designation: 'Article' },
  { sno: 21, name: 'Aman Gupta', designation: 'Article' },
];

const DEFAULT_STAFF_PASSWORD = process.env.STAFF_DEFAULT_PASSWORD;
if (!DEFAULT_STAFF_PASSWORD) {
  throw new Error('Set STAFF_DEFAULT_PASSWORD before running this script.');
}

const emailFor = (name: string) => {
  const parts = name.toLowerCase().replace(/[^a-z\s]/g, '').trim().split(/\s+/);
  const local = parts.length === 1 ? parts[0] : `${parts[0]}.${parts[parts.length - 1]}`;
  return `${local}@agarwal.com`;
};

async function main() {
  // 1. Roles
  for (const [from, to] of Object.entries(ROLE_MAP)) {
    const r = await prisma.user.updateMany({ where: { role: from }, data: { role: to } });
    if (r.count) console.log(`Role ${from} -> ${to}: ${r.count} user(s)`);
    // Generic demo accounts named after their old role get the new designation as name
    await prisma.user.updateMany({ where: { name: from }, data: { name: to } });
  }

  // 2. Engagement team labels
  for (const [from, to] of Object.entries(TEAM_LABEL_MAP)) {
    const r = await prisma.engagementTeam.updateMany({ where: { assigned_role: from }, data: { assigned_role: to } });
    if (r.count) console.log(`Team label ${from} -> ${to}: ${r.count}`);
  }

  // Staff profile designations follow the new list
  const staffDesig: Record<string, string> = {
    Executive: 'Article Trainee',
    'Account Trainee': 'Article Trainee',
    'Associated Partner': 'Partner',
  };
  for (const [from, to] of Object.entries(staffDesig)) {
    await prisma.staffProfile.updateMany({ where: { designation: from }, data: { designation: to } });
  }

  // 3. Fix 4.10 / 5.10 refs
  const refFixes: { startsWith: string; wrong: string; right: string }[] = [
    { startsWith: 'Segment Reporting', wrong: '4.1', right: '4.10' },
    { startsWith: 'Provisions & Other Liabilities', wrong: '5.1', right: '5.10' },
  ];
  for (const f of refFixes) {
    const r = await prisma.checklistItem.updateMany({
      where: { item_ref: f.wrong, procedure: { startsWith: f.startsWith } },
      data: { item_ref: f.right },
    });
    if (r.count) console.log(`Checklist ref "${f.startsWith}" ${f.wrong} -> ${f.right}: ${r.count}`);
  }

  // 4. Firm staff accounts
  const hash = await bcrypt.hash(DEFAULT_STAFF_PASSWORD, 10);
  let created = 0;
  for (const s of FIRM_STAFF) {
    const email = emailFor(s.name);
    const role = EXCEL_DESIGNATION_MAP[s.designation] || 'Article Trainee';
    const loginId = `AS-${String(s.sno).padStart(3, '0')}`;
    const existing = await prisma.user.findFirst({ where: { OR: [{ email }, { login_id: loginId }] } });
    if (existing) {
      if (existing.role !== role) await prisma.user.update({ where: { user_id: existing.user_id }, data: { role } });
      continue;
    }
    await prisma.user.create({
      data: { name: s.name, email, password_hash: hash, role, auth_provider: 'local', login_id: loginId },
    });
    created++;
  }
  console.log(`Firm staff accounts created: ${created} (existing skipped: ${FIRM_STAFF.length - created})`);

  const summary = await prisma.user.groupBy({ by: ['role'], _count: { _all: true } });
  console.log('Users by role:', summary.map((r) => `${r.role}=${r._count._all}`).join(', '));
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
