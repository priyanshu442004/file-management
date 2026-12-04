/**
 * One-time data update (4 Dec 2026): real staff Mail IDs from
 * "Agarwal_Saxena_Name_Designation_Email.xlsx" replace the placeholder @agarwal.com emails,
 * and staff missing from the system are added.
 *
 * Staff accounts are matched by login ID (AS-### = S.No in the sheet) and the name is checked.
 * A new account gets the same default password as the existing staff accounts (its hash is copied),
 * unless STAFF_DEFAULT_PASSWORD is set.
 *
 * Dry run (default):  cd server && npx tsx -r dotenv/config ../prisma/sync-staff-emails.ts dotenv_config_path=.env
 * Apply:              ...same... --apply
 * Safe to re-run (idempotent).
 */
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();
const APPLY = process.argv.includes('--apply');

// Excel designation -> system role (same mapping as migrate-designations.ts)
const ROLE_FOR: Record<string, string> = {
  Partner: 'Partner',
  CA: 'Manager',
  'Paid Assistant': 'Senior',
  Article: 'Article Trainee',
};

const STAFF: { sno: number; name: string; designation: string; email: string }[] = [
  { sno: 1, name: 'Darshan Chhajer', designation: 'Partner', email: 'dc@agasax.com' },
  { sno: 2, name: 'Achal Jain', designation: 'Partner', email: 'aj@agasax.com' },
  { sno: 3, name: 'Subhash Sharma', designation: 'Paid Assistant', email: 'subhash.sharma@agasax.org.com' },
  { sno: 4, name: 'Siddhant Sharma', designation: 'Paid Assistant', email: 'siddhant.s@agasax.org' },
  { sno: 5, name: 'Rahul Kumar', designation: 'Paid Assistant', email: 'rahul.kumar@agasax.org' },
  { sno: 6, name: 'Amit Gupta', designation: 'Partner', email: 'amit.g@agasax.org' },
  { sno: 7, name: 'Sachin Yadav', designation: 'Partner', email: 'sachin.yadav@agasax.com' },
  { sno: 8, name: 'Shivang Asati', designation: 'CA', email: 'shivang.a@agasax.org' },
  { sno: 9, name: 'Jai Prakash', designation: 'CA', email: 'jai.p@agasax.org' },
  { sno: 10, name: 'Piyush Jha', designation: 'Article', email: 'piyush.j@agasax.org' },
  { sno: 11, name: 'Tanishka Yadav', designation: 'Article', email: 'tanishka.y@agasax.org' },
  { sno: 12, name: 'Chitrakshi Garg', designation: 'Article', email: 'chitrakshi.g@agasax.org' },
  { sno: 13, name: 'Hritik', designation: 'Article', email: 'hritik@agasax.org' },
  { sno: 14, name: 'Rahul Goyal', designation: 'Article', email: 'rahul.g@agasax.org' },
  { sno: 15, name: 'Prashant Badal', designation: 'Article', email: 'prashant.b@agasax.org' },
  { sno: 16, name: 'Lakshya Aggarwal', designation: 'Article', email: 'lakshya.aggarwal@agasax.org' },
  { sno: 17, name: 'Sachin Sah', designation: 'Article', email: 'sachin.sah@agasax.org' },
  { sno: 18, name: 'Raghav', designation: 'Article', email: 'raghav@agasax.org' },
  { sno: 19, name: 'Rohit Chaudhary', designation: 'Article', email: 'rohit.chaudhari@agasax.org' },
  { sno: 20, name: 'Mohd Ali Faiz Mansoori', designation: 'Article', email: 'mohd.faiz@agasax.org' },
  { sno: 21, name: 'Aman Gupta', designation: 'Article', email: 'aman.g@agasax.org' },
  { sno: 22, name: 'Sujeet Kumar', designation: 'Article', email: 'sujeet.k@agasax.org' },
];

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

async function main() {
  console.log(APPLY ? 'APPLYING changes' : 'DRY RUN (pass --apply to write)');

  // Sanity: no duplicate emails in the sheet, and none already used by another account
  const emails = STAFF.map((s) => s.email.toLowerCase());
  if (new Set(emails).size !== emails.length) throw new Error('Duplicate email in the staff list.');

  const loginIds = STAFF.map((s) => `AS-${String(s.sno).padStart(3, '0')}`);
  const users = await prisma.user.findMany({ where: { login_id: { in: loginIds } } });
  const byLogin = new Map(users.map((u) => [u.login_id, u]));

  const clash = await prisma.user.findMany({ where: { email: { in: emails }, NOT: { login_id: { in: loginIds } } } });
  if (clash.length) throw new Error(`Email already used by another account: ${clash.map((c) => `${c.email} (${c.login_id})`).join(', ')}`);

  let passwordHash: string | null = null;
  const getHash = async () => {
    if (passwordHash) return passwordHash;
    if (process.env.STAFF_DEFAULT_PASSWORD) passwordHash = await bcrypt.hash(process.env.STAFF_DEFAULT_PASSWORD, 10);
    else {
      const ref = users.find((u) => u.auth_provider === 'local' && u.password_hash);
      if (!ref) throw new Error('No existing staff account to copy the default password from; set STAFF_DEFAULT_PASSWORD.');
      passwordHash = ref.password_hash!;
    }
    return passwordHash;
  };

  let updated = 0, created = 0, unchanged = 0;
  for (let i = 0; i < STAFF.length; i++) {
    const s = STAFF[i];
    const loginId = loginIds[i];
    const email = s.email.toLowerCase();
    const u = byLogin.get(loginId);
    if (u) {
      if (norm(u.name) !== norm(s.name)) throw new Error(`${loginId} is "${u.name}" in the system but "${s.name}" in the sheet; stopping.`);
      if (u.email === email) { unchanged++; continue; }
      console.log(`  update ${loginId} ${s.name}: ${u.email} -> ${email}`);
      if (APPLY) await prisma.user.update({ where: { user_id: u.user_id }, data: { email } });
      updated++;
    } else {
      const role = ROLE_FOR[s.designation] || 'Article Trainee';
      console.log(`  create ${loginId} ${s.name} (${role}) <${email}>`);
      if (APPLY) {
        await prisma.user.create({
          data: { name: s.name, email, role, login_id: loginId, auth_provider: 'local', password_hash: await getHash(), is_active: true },
        });
      }
      created++;
    }
  }
  console.log(`Updated ${updated}, created ${created}, already correct ${unchanged}.`);
}

main()
  .catch((e) => {
    console.error(e.message || e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
