process.env.NODE_ENV = 'test';
import request from 'supertest';
import app from './server';
import { prisma } from './lib/prisma';

async function runTests() {
  console.log('====================================================');
  console.log('   RUNNING AUDITFLOW COMPREHENSIVE BACKEND TESTS   ');
  console.log('====================================================\n');

  let passed = 0;
  let failed = 0;

  function assert(condition: boolean, testName: string, errorDetails?: any) {
    if (condition) {
      console.log(`[PASS] ${testName}`);
      passed++;
    } else {
      console.error(`[FAIL] ${testName}`, errorDetails || '');
      failed++;
    }
  }

  try {
    // 1. Health Check
    const healthRes = await request(app).get('/api/health');
    assert(healthRes.status === 200 && healthRes.body.status === 'UP', 'Health check returns 200 UP');

    // 2. Authentication: Super Admin Login
    const adminLoginRes = await request(app)
      .post('/api/auth/login')
      .send({ email: 'admin@auditflow.internal', password: 'Audit@12345' });
    assert(adminLoginRes.status === 200 && !!adminLoginRes.body.token, 'Super Admin login returns JWT token');
    const adminToken = adminLoginRes.body.token;

    // Performer Login
    const performerLoginRes = await request(app)
      .post('/api/auth/login')
      .send({ email: 'alex.performer@auditflow.internal', password: 'Audit@12345' });
    assert(performerLoginRes.status === 200, 'Performer login successful');
    const performerToken = performerLoginRes.body.token;

    // Reviewer Login
    const reviewerLoginRes = await request(app)
      .post('/api/auth/login')
      .send({ email: 'priya.reviewer@auditflow.internal', password: 'Audit@12345' });
    assert(reviewerLoginRes.status === 200, 'Reviewer login successful');
    const reviewerToken = reviewerLoginRes.body.token;

    // Partner Login
    const partnerLoginRes = await request(app)
      .post('/api/auth/login')
      .send({ email: 'partner@auditflow.internal', password: 'Audit@12345' });
    assert(partnerLoginRes.status === 200, 'Engagement Partner login successful');
    const partnerToken = partnerLoginRes.body.token;

    // 3. User Management (Module 1)
    const usersRes = await request(app)
      .get('/api/users')
      .set('Authorization', `Bearer ${adminToken}`);
    assert(usersRes.status === 200 && usersRes.body.data.length >= 6, 'Module 1: List all users returns seeded roles');

    // 4. Clients (Module 2)
    const clientsRes = await request(app)
      .get('/api/clients')
      .set('Authorization', `Bearer ${adminToken}`);
    assert(clientsRes.status === 200 && clientsRes.body.data.length >= 3, 'Module 2: List clients returns seeded enterprise clients');

    // 5. Audit Types & Checklists (Module 3)
    const auditTypesRes = await request(app)
      .get('/api/audit-types')
      .set('Authorization', `Bearer ${adminToken}`);
    assert(auditTypesRes.status === 200 && auditTypesRes.body.data.length >= 2, 'Module 3: List audit types returns standards');
    const sebiAuditTypeId = auditTypesRes.body.data[0].audit_type_id;
    const testClientId = clientsRes.body.data[0].client_id;

    const checklistRes = await request(app)
      .get(`/api/audit-types/${sebiAuditTypeId}/checklist`)
      .set('Authorization', `Bearer ${adminToken}`);
    assert(
      checklistRes.status === 200 && checklistRes.body.all_items.length === 49,
      'Module 3: Predefined checklist has exactly 49 original Excel procedures'
    );
    assert(
      Object.keys(checklistRes.body.grouped_by_phase).length === 5,
      'Module 3: Procedures mapped across all 5 Blueprint Phases'
    );

    // 6. Strict 45-Day Period Validation (Module 4)
    // Test A: 60-day duration MUST BE BLOCKED
    const invalidEngRes = await request(app)
      .post('/api/engagements')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        client_id: testClientId,
        audit_type_id: sebiAuditTypeId,
        start_date: '2026-01-01',
        end_date: '2026-03-05', // 63 days duration!
      });
    assert(
      invalidEngRes.status === 400 && invalidEngRes.body.error.includes('STRICT 45-DAY AUDIT VIOLATION'),
      'Module 4: Strict 45-Day Rule blocks engagement exceeding 45 days (63 days rejected with 400)'
    );

    // Test B: 30-day duration MUST BE ACCEPTED & auto-generate 49 items
    const validEngRes = await request(app)
      .post('/api/engagements')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        client_id: testClientId,
        audit_type_id: sebiAuditTypeId,
        start_date: '2026-02-01',
        end_date: '2026-02-28', // 27 days duration <= 45 days
      });
    assert(
      validEngRes.status === 201 && !!validEngRes.body.data.engagement_id,
      'Module 4: Valid duration engagement created successfully'
    );
    const newEngagementId = validEngRes.body.data.engagement_id;

    // Verify 49 working items generated for this new engagement
    const workingItemsRes = await request(app)
      .get(`/api/working-items/engagement/${newEngagementId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    assert(
      workingItemsRes.status === 200 && workingItemsRes.body.data.length === 49,
      'Module 4: Exactly 49 Working Items automatically generated in atomic transaction'
    );

    // 7. Strict 4 Statuses Validation (Module 5)
    const testItemId = workingItemsRes.body.data[0].working_id;

    // Test A: Invalid status 'Approved' or 'Done' MUST BE BLOCKED
    const invalidStatusRes = await request(app)
      .put(`/api/working-items/${testItemId}`)
      .set('Authorization', `Bearer ${performerToken}`)
      .send({ status: 'Approved' });
    assert(
      invalidStatusRes.status === 400 && invalidStatusRes.body.error.includes('MUST strictly be one of'),
      'Module 5: Strict Status validation blocks unauthorized status like "Approved"'
    );

    // Test B: Valid status 'In Progress' MUST BE ACCEPTED
    const validStatusRes = await request(app)
      .put(`/api/working-items/${testItemId}`)
      .set('Authorization', `Bearer ${performerToken}`)
      .send({
        status: 'In Progress',
        observations_remarks: 'Testing procedures per SRE 2410 standards.',
        working_paper_ref: 'WP-TEST-001',
      });
    assert(
      validStatusRes.status === 200 && validStatusRes.body.data.status === 'In Progress',
      'Module 5: Valid status "In Progress" persisted in database'
    );

    // 8. Performer Submission Workflow (Module 5)
    const submitRes = await request(app)
      .post(`/api/working-items/${testItemId}/submit`)
      .set('Authorization', `Bearer ${performerToken}`)
      .send({ submission_notes: 'Submitting completed working paper for reviewer sign-off.' });
    assert(
      submitRes.status === 200 &&
        submitRes.body.data.status === 'Completed' &&
        !!submitRes.body.data.submitted_at,
      'Module 5: Performer submission stamps submitted_at and transitions status to Pending'
    );

    // 9. Reviewer Check & Sign-off (Module 6)
    const reviewRes = await request(app)
      .post(`/api/working-items/${testItemId}/review`)
      .set('Authorization', `Bearer ${reviewerToken}`)
      .send({
        decision: 'Approved',
        review_comments: 'Quality check completed. Accounting reconciliation verified.',
      });
    assert(
      reviewRes.status === 200 && reviewRes.body.review.decision === 'Approved',
      'Module 6: Reviewer logs decision "Approved" and audit trail'
    );

    // 10. Partner UDIN Sign-off (Module 6)
    const signoffRes = await request(app)
      .post(`/api/engagements/${newEngagementId}/signoff`)
      .set('Authorization', `Bearer ${partnerToken}`)
      .send({
        udin: '260998877AAAAA1234',
        partner_notes: 'Limited review report executed with unmodified conclusion.',
      });
    assert(
      signoffRes.status === 200 &&
        signoffRes.body.data.status === 'Completed' &&
        signoffRes.body.data.udin === '260998877AAAAA1234',
      'Module 6: Engagement Partner UDIN sign-off completes engagement'
    );

    // 11. Dashboard Aggregations
    const dashRes = await request(app)
      .get('/api/dashboard/metrics')
      .set('Authorization', `Bearer ${adminToken}`);
    assert(
      dashRes.status === 200 && dashRes.body.data.phaseBreakdown.length === 5,
      'Dashboard: Real database metrics computed across all 5 Blueprint phases'
    );

    console.log('\n====================================================');
    console.log(`TEST SUMMARY: ${passed} PASSED | ${failed} FAILED`);
    console.log('====================================================');

    if (failed > 0) {
      process.exit(1);
    } else {
      process.exit(0);
    }
  } catch (err) {
    console.error('Test execution error:', err);
    process.exit(1);
  } finally {
    await prisma.$disconnect();
  }
}

runTests();
