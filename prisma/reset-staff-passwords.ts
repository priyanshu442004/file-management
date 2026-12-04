/**
 * Give firm staff accounts (login IDs AS-###) a common default password and make each person
 * set their own password at their next login (must_change_password).
 *
 * The password is read from the environment and never stored in the repo:
 *   cd server && STAFF_DEFAULT_PASSWORD='...' npx tsx -r dotenv/config ../prisma/reset-staff-passwords.ts dotenv_config_path=.env [--apply] [--only=AS-003,AS-022]
 * Without --apply it only lists the accounts it would change.
 */
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();
const APPLY = process.argv.includes('--apply');
const only = (process.argv.find((a) => a.startsWith('--only=')) || '').slice(7).split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);

async function main() {
  const pw = process.env.STAFF_DEFAULT_PASSWORD;
  if (!pw || pw.length < 8 || !/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) {
    throw new Error('Set STAFF_DEFAULT_PASSWORD (8+ characters, with a letter and a number).');
  }
  // Make sure the column exists (also added at runtime by server/src/lib/schema-guard.ts)
  await prisma.$executeRawUnsafe(`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "must_change_password" BOOLEAN NOT NULL DEFAULT false`);

  const users = await prisma.user.findMany({
    where: only.length ? { login_id: { in: only } } : { login_id: { startsWith: 'AS-' } },
    orderBy: { login_id: 'asc' },
    select: { user_id: true, login_id: true, name: true, email: true, is_active: true },
  });
  for (const u of users) console.log(`  ${u.login_id}  ${u.name}  <${u.email}>${u.is_active ? '' : '  (inactive)'}`);
  console.log(`${users.length} account(s) ${APPLY ? 'updated' : 'would be updated (dry run, pass --apply)'}.`);
  if (!APPLY || !users.length) return;

  const hash = await bcrypt.hash(pw, 10);
  await prisma.user.updateMany({
    where: { user_id: { in: users.map((u) => u.user_id) } },
    data: { password_hash: hash, must_change_password: true },
  });
}

main()
  .catch((e) => {
    console.error(e.message || e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
