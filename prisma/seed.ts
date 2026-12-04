import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import fs from 'fs';
import path from 'path';

const prisma = new PrismaClient();

async function main() {
  console.log('--- Starting AuditFlow Database Seed ---');

  // Clean existing records in reverse relation order
  await prisma.auditActivityLog.deleteMany();
  await prisma.additionalActivity.deleteMany();
  await prisma.attachment.deleteMany();
  await prisma.workingItemReview.deleteMany();
  await prisma.workingItemSubmission.deleteMany();
  await prisma.workingItem.deleteMany();
  await prisma.engagementTeam.deleteMany();
  await prisma.auditEngagement.deleteMany();
  await prisma.checklistItem.deleteMany();
  await prisma.auditType.deleteMany();
  await prisma.client.deleteMany();
  await prisma.user.deleteMany();

  const passwordHash = await bcrypt.hash('Audit@12345', 10);

  // 1. Seed Real Users with authoritative roles
  console.log('Seeding Users...');
  const superAdmin = await prisma.user.create({
    data: {
      name: 'Executive Super Admin',
      email: 'admin@auditflow.internal',
      password_hash: passwordHash,
      role: 'Super Admin',
      auth_provider: 'local',
      login_id: 'SUPERADMIN-001',
    },
  });

  const adminUser = await prisma.user.create({
    data: {
      name: 'Aditi Sharma (Audit Office Admin)',
      email: 'office.admin@auditflow.internal',
      password_hash: passwordHash,
      role: 'Admin',
      auth_provider: 'local',
      login_id: 'ADMIN-002',
    },
  });

  const leadUser = await prisma.user.create({
    data: {
      name: 'Sarah Jenkins (Audit Manager & Lead)',
      email: 'sarah.lead@auditflow.internal',
      password_hash: passwordHash,
      role: 'Manager',
      auth_provider: 'local',
      login_id: 'LEAD-003',
    },
  });

  const performerUser = await prisma.user.create({
    data: {
      name: 'Alex Mercer (Senior Audit Performer)',
      email: 'alex.performer@auditflow.internal',
      password_hash: passwordHash,
      role: 'Article Trainee',
      auth_provider: 'local',
      login_id: 'PERFORMER-004',
    },
  });

  const reviewerUser = await prisma.user.create({
    data: {
      name: 'Priya Patel (Senior Technical Reviewer)',
      email: 'priya.reviewer@auditflow.internal',
      password_hash: passwordHash,
      role: 'Senior',
      auth_provider: 'local',
      login_id: 'REVIEWER-005',
    },
  });

  const partnerUser = await prisma.user.create({
    data: {
      name: 'Robert Vance, FCA (Engagement Partner)',
      email: 'partner@auditflow.internal',
      password_hash: passwordHash,
      role: 'Partner',
      auth_provider: 'local',
      login_id: 'PARTNER-006',
    },
  });

  // 2. Seed Real Enterprise Clients
  console.log('Seeding Clients...');
  const clientApex = await prisma.client.create({
    data: {
      client_name: 'Apex Global Technologies Ltd.',
      contact_person: 'Vikram Mehta (Chief Financial Officer)',
      email: 'cfo@apextech.com',
      phone: '+91-22-6789-0100',
      address: 'Tower 4, World Trade Centre, Cuffe Parade, Mumbai, MH 400005',
      contact_details: 'Investor Relations & Audit Committee Secretarial Desk',
    },
  });

  const clientZenith = await prisma.client.create({
    data: {
      client_name: 'Zenith Heavy Engineering Ltd.',
      contact_person: 'Ananya Roy (VP Finance & Accounts)',
      email: 'finance@zenitheng.com',
      phone: '+91-33-2289-4400',
      address: 'Park Street Business Park, Sector V, Kolkata, WB 700016',
      contact_details: 'Statutory Compliance Dept',
    },
  });

  const clientOrion = await prisma.client.create({
    data: {
      client_name: 'Orion Consumer Brands Ltd.',
      contact_person: 'Ramesh Kulkarni (Director - Finance)',
      email: 'ramesh.k@orionbrands.com',
      phone: '+91-80-4155-8822',
      address: 'Prestige Tech Cloud, Phase 2, Hebbal, Bengaluru, KA 560024',
      contact_details: 'Finance & Accounts Corporate HQ',
    },
  });

  // 3. Seed Audit Types
  console.log('Seeding Audit Types...');
  const sebiAuditType = await prisma.auditType.create({
    data: {
      audit_name: 'Limited Review (SEBI LODR & SRE 2410)',
      description: 'Quarterly limited review audit under Regulation 33 of SEBI (LODR) Regulations, 2015 and SRE 2410 standard for listed entities.',
      is_active: true,
    },
  });

  const statutoryAuditType = await prisma.auditType.create({
    data: {
      audit_name: 'Statutory Financial Audit (Ind AS)',
      description: 'Annual statutory financial statement audit under Companies Act, 2013 and Ind AS framework.',
      is_active: true,
    },
  });

  // 4. Seed All 49 Checklist Items from Excel JSON
  console.log('Seeding 49 Checklist Items from Excel...');
  const jsonPath = path.resolve(__dirname, '../shared/excel_checklist_data.json');
  const excelData = JSON.parse(fs.readFileSync(jsonPath, 'utf-8'));

  const createdChecklistItems = [];
  for (const proc of excelData.procedures) {
    const item = await prisma.checklistItem.create({
      data: {
        audit_type_id: sebiAuditType.audit_type_id,
        item_ref: proc.item_ref, // refs 4.10 / 5.10 kept distinct from 4.1 / 5.1
        phase_category: proc.phase_category,
        procedure: proc.procedure,
        accounting_reference: proc.accounting_reference,
      },
    });
    createdChecklistItems.push(item);
  }
  console.log(`Created ${createdChecklistItems.length} checklist items.`);

  // 5. Seed Real Engagement within strict 45-day duration
  console.log('Seeding Initial Engagement (Duration: 30 days, within 45-day limit)...');
  const today = new Date();
  const startDate = new Date(today);
  startDate.setDate(today.getDate() - 12); // started 12 days ago
  const endDate = new Date(today);
  endDate.setDate(today.getDate() + 18); // completes in 18 days (Total 30 days <= 45 max limit)

  const engagement = await prisma.auditEngagement.create({
    data: {
      client_id: clientApex.client_id,
      audit_type_id: sebiAuditType.audit_type_id,
      created_by: leadUser.user_id,
      start_date: startDate,
      end_date: endDate,
      status: 'Active',
    },
  });

  // 6. Assign Engagement Team
  console.log('Assigning Engagement Team...');
  await prisma.engagementTeam.createMany({
    data: [
      { engagement_id: engagement.engagement_id, user_id: leadUser.user_id, assigned_role: 'Manager' },
      { engagement_id: engagement.engagement_id, user_id: performerUser.user_id, assigned_role: 'Article Trainee' },
      { engagement_id: engagement.engagement_id, user_id: reviewerUser.user_id, assigned_role: 'Senior' },
      { engagement_id: engagement.engagement_id, user_id: partnerUser.user_id, assigned_role: 'Partner' },
    ],
  });

  // 7. Generate Working Items for all 49 procedures with realistic initial statuses
  console.log('Generating Working Items for all 49 procedures...');
  for (let i = 0; i < createdChecklistItems.length; i++) {
    const checkItem = createdChecklistItems[i];
    let status = 'Not Started';
    let remarks: string | null = null;
    let wpRef: string | null = null;
    let submittedAt: Date | null = null;

    if (i < 5) {
      // 5 items ready for review (Status: 'Pending' - per strict 4 status rule)
      status = 'Pending';
      remarks = `Completed testing per ${checkItem.accounting_reference}. Work papers verified and reconciled with general ledger.`;
      wpRef = `WP-LR-Q2-${checkItem.item_ref}`;
      submittedAt = new Date(Date.now() - 24 * 3600 * 1000);
    } else if (i < 15) {
      // 10 items in progress
      status = 'In Progress';
      remarks = `Sample documentation requested from client management. Variance analysis underway.`;
      wpRef = `WP-LR-Q2-${checkItem.item_ref}`;
    } else if (i < 25) {
      // 10 items started
      status = 'Started';
      remarks = `Initial inquiries conducted. Awaiting corroborating schedules.`;
    }

    const workingItem = await prisma.workingItem.create({
      data: {
        engagement_id: engagement.engagement_id,
        checklist_item_id: checkItem.checklist_item_id,
        performed_by: performerUser.user_id,
        reviewed_by: reviewerUser.user_id,
        accounting_reference_snapshot: checkItem.accounting_reference,
        status: status, // strictly one of: 'Not Started' | 'Started' | 'In Progress' | 'Pending'
        observations_remarks: remarks,
        working_paper_ref: wpRef,
        submitted_at: submittedAt,
      },
    });

    // For submitted items, add WorkingItemSubmission record
    if (submittedAt) {
      await prisma.workingItemSubmission.create({
        data: {
          working_id: workingItem.working_id,
          submitted_by: performerUser.user_id,
          submitted_at: submittedAt,
          submission_notes: `Submitting procedure ${checkItem.item_ref} for technical quality review. All test files attached.`,
        },
      });

      // Add a sample attachment
      await prisma.attachment.create({
        data: {
          working_id: workingItem.working_id,
          uploaded_by: performerUser.user_id,
          file_name: `Working_Paper_${checkItem.item_ref}_Reconciliation.pdf`,
          file_url: `/uploads/sample_wp_${checkItem.item_ref}.pdf`,
          storage_key: `sample_wp_${checkItem.item_ref}.pdf`,
        },
      });
    }

    // For the very first item, simulate an approved review
    if (i === 0) {
      await prisma.workingItemReview.create({
        data: {
          working_id: workingItem.working_id,
          reviewer_id: reviewerUser.user_id,
          decision: 'Approved',
          review_comments: 'Verified engagement letter terms and SEBI LODR Regulation 33 compliance. Procedure fully verified.',
        },
      });
    }
  }

  // 8. Seed Sheet 2 Additional Activities
  console.log('Seeding Sheet 2 Governance Activities...');
  if (excelData.additional_activities && excelData.additional_activities.length > 0) {
    for (const act of excelData.additional_activities) {
      await prisma.additionalActivity.create({
        data: {
          engagement_id: engagement.engagement_id,
          activity_name: act.activity_name,
          description: act.description,
          mode: 'task',
          status: 'In Progress',
          assigned_to: leadUser.user_id,
        },
      });
    }
  }

  // 9. Initial Activity Log
  await prisma.auditActivityLog.create({
    data: {
      actor_id: leadUser.user_id,
      action: 'ENGAGEMENT_INITIALIZED',
      entity_type: 'AuditEngagement',
      entity_id: engagement.engagement_id,
      details: 'Audit engagement Q2 Limited Review initialized with 49 procedures mapped to SEBI LODR & SRE 2410.',
    },
  });

  console.log('--- Database Seeding Completed Successfully! ---');
}

main()
  .catch((e) => {
    console.error('Seed error:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
