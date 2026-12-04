process.env.NODE_ENV = 'test';
import request from 'supertest';
import app from './server';

async function runHierarchyVerification() {
  console.log('===============================================================');
  console.log('   STARTING AUDITOR HIERARCHICAL VISIBILITY VERIFICATION   ');
  console.log('===============================================================\n');

  try {
    // 1. TEST SUPER ADMIN
    console.log('1. Testing Super Admin (admin@auditflow.internal)...');
    const saLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: 'admin@auditflow.internal', password: 'Audit@12345' });
    const saToken = saLogin.body.token;

    const saUsersRes = await request(app)
      .get('/api/users')
      .set('Authorization', `Bearer ${saToken}`);

    const saRoles = [...new Set(saUsersRes.body.data.map((u: any) => u.role))];
    console.log('   Super Admin returned visible roles:', saRoles);
    console.log('   Total users visible to Super Admin:', saUsersRes.body.data.length);

    if (!saRoles.includes('Super Admin') || !saRoles.includes('Admin') || !saRoles.includes('Engagement Lead')) {
      throw new Error('Super Admin must see all roles including Super Admin, Admin, and Lead!');
    }

    const saDashboard = await request(app)
      .get('/api/dashboard/metrics')
      .set('Authorization', `Bearer ${saToken}`);

    console.log('   Super Admin dashboard usersCount:', saDashboard.body.data.summary.usersCount);
    console.log('   Super Admin breakdown:', saDashboard.body.data.subordinate_breakdown);
    console.log('   -> Super Admin Check PASSED!\n');

    // 2. TEST ADMIN
    console.log('2. Testing Admin (office.admin@auditflow.internal)...');
    const adminLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: 'office.admin@auditflow.internal', password: 'Audit@12345' });
    const adminToken = adminLogin.body.token;

    const adminUsersRes = await request(app)
      .get('/api/users')
      .set('Authorization', `Bearer ${adminToken}`);

    const adminVisibleRoles = [...new Set(adminUsersRes.body.data.map((u: any) => u.role))];
    console.log('   Admin returned visible roles:', adminVisibleRoles);
    console.log('   Total users visible to Admin:', adminUsersRes.body.data.length);

    // Verify Admin does NOT see Super Admin or Admin
    if (adminVisibleRoles.includes('Super Admin')) {
      throw new Error('SECURITY VIOLATION: Admin can see Super Admin!');
    }
    if (adminVisibleRoles.includes('Admin')) {
      throw new Error('SECURITY VIOLATION: Admin can see Admin!');
    }

    const adminDashboard = await request(app)
      .get('/api/dashboard/metrics')
      .set('Authorization', `Bearer ${adminToken}`);

    console.log('   Admin dashboard usersCount:', adminDashboard.body.data.summary.usersCount);
    console.log('   Admin breakdown:', adminDashboard.body.data.subordinate_breakdown);
    console.log('   -> Admin Check PASSED! (Super Admin & Admin are completely hidden)\n');

    // 3. TEST ENGAGEMENT LEAD (AUDIT MANAGER)
    console.log('3. Testing Engagement Lead / Audit Manager (sarah.lead@auditflow.internal)...');
    const leadLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: 'sarah.lead@auditflow.internal', password: 'Audit@12345' });
    const leadToken = leadLogin.body.token;

    const leadUsersRes = await request(app)
      .get('/api/users')
      .set('Authorization', `Bearer ${leadToken}`);

    const leadVisibleRoles = [...new Set(leadUsersRes.body.data.map((u: any) => u.role))];
    console.log('   Engagement Lead returned visible roles:', leadVisibleRoles);
    console.log('   Total users visible to Engagement Lead:', leadUsersRes.body.data.length);

    // Verify Lead does NOT see Super Admin, Admin, or Engagement Lead
    if (leadVisibleRoles.includes('Super Admin')) {
      throw new Error('SECURITY VIOLATION: Engagement Lead can see Super Admin!');
    }
    if (leadVisibleRoles.includes('Admin')) {
      throw new Error('SECURITY VIOLATION: Engagement Lead can see Admin!');
    }
    if (leadVisibleRoles.includes('Engagement Lead')) {
      throw new Error('SECURITY VIOLATION: Engagement Lead can see Engagement Lead!');
    }

    const leadDashboard = await request(app)
      .get('/api/dashboard/metrics')
      .set('Authorization', `Bearer ${leadToken}`);

    console.log('   Engagement Lead dashboard usersCount:', leadDashboard.body.data.summary.usersCount);
    console.log('   Engagement Lead breakdown:', leadDashboard.body.data.subordinate_breakdown);
    console.log('   -> Engagement Lead Check PASSED! (Super Admin, Admin, and Leads are completely hidden)\n');

    // 4. TEST REVIEWER
    console.log('4. Testing Reviewer (priya.reviewer@auditflow.internal)...');
    const revLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: 'priya.reviewer@auditflow.internal', password: 'Audit@12345' });
    const revToken = revLogin.body.token;

    const revUsersRes = await request(app)
      .get('/api/users')
      .set('Authorization', `Bearer ${revToken}`);

    const revVisibleRoles = [...new Set(revUsersRes.body.data.map((u: any) => u.role))];
    console.log('   Reviewer returned visible roles:', revVisibleRoles);
    if (revVisibleRoles.some((r: any) => r !== 'Performer')) {
      throw new Error('Reviewer should only see Performer!');
    }
    console.log('   -> Reviewer Check PASSED! (Only Performers visible)\n');

    console.log('================================================================');
    console.log('✓ ALL DOWNWARD HIERARCHY VERIFICATIONS PASSED WITH 100% SUCCESS!');
    console.log('================================================================');
    process.exit(0);
  } catch (err: any) {
    console.error('ERROR:', err.message);
    process.exit(1);
  }
}

runHierarchyVerification();
