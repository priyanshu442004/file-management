# AuditFlow: Audit Financial File Management System
## Production-Grade Architecture & Implementation Blueprint
### Standards Adherence: SEBI (LODR) Regulation 33 & ICAI SRE 2410

---

## 1. System Overview & Authoritative Reference Sources

This system is an enterprise-grade, full-stack Audit Financial File Management System engineered strictly against three authoritative sources of truth:
1. **`ER.pdf`**: Authoritative Database Entity-Relationship architecture.
2. **`Audit_Financial_File_Management_System_Blueprint.pdf`**: Product workflows, the 6 core modules, the 45-day maximum regulatory window, 4 strict execution statuses, and linear review sequence.
3. **`Limited Review Audit Checklist - SEBI LODR & SRE 2410.xlsx`**: Detailed audit procedures source:
   - **Sheet 1 (Checklist)**: Exactly 49 procedures spanning 7 categories, mapped cleanly into the 5 Blueprint Phases. Original item references (including duplicates `4.1` and `5.1`) are preserved.
   - **Sheet 2 (Additional Activities)**: 4 key governance activities (Fraud risk, ICQ, TCWG Kick-off, TCWG Final communication) implemented as a configurable governance module.

---

## 2. Core Modules Architecture

### Module 1: Users & Access Control (RBAC)
- **Entities**: `User`, `AuditActivityLog`.
- **Roles**: `Super Admin`, `Admin`, `Engagement Lead`, `Performer`, `Reviewer`, `Engagement Partner`.
- **Capabilities**:
  - JWT authentication with secure bcrypt password hashing.
  - Active/Inactive account states.
  - Granular server-enforced route permissions via `requireRole(...)`.
  - Immutable audit logs capturing every user login, creation, and workflow state change.
  - Quick persona switcher for testing and demonstration.

### Module 2: Client Management
- **Entities**: `Client`, `AuditEngagement`.
- **Capabilities**:
  - 1:N relational linkage between Client and Audit Engagements.
  - Corporate client directory with key finance contacts (CFO, IR desk, compliance team).
  - Client detail drawer displaying audit portfolio history.

### Module 3: Audit Types & Checklists
- **Entities**: `AuditType`, `ChecklistItem`.
- **Predefined Frameworks**:
  1. *Limited Review (SEBI LODR & SRE 2410)*: Pre-loaded with all 49 procedures.
  2. *Statutory Financial Audit (Ind AS)*: Pre-configured framework.
- **Hierarchical Grouping**:
  - **5 Blueprint Phases**: Phase 1: Planning, Phase 2: Inquiries & Analytics, Phase 3: Financial Statements, Phase 4: SEBI LODR Disclosures, Phase 5: Completion & Reporting.
  - **7 Original Excel Categories**: Pre-Engagement & Planning, Inquiries & General Procedures, Analytical Procedures, P&L Procedures, Balance Sheet Procedures, SEBI LODR Regulatory & Specific Disclosures, Completion & Reporting.

### Module 4: Audit Engagements (Strict 45-Day Duration Enforced)
- **Entities**: `AuditEngagement`, `EngagementTeam`.
- **Regulatory Non-Negotiables**:
  - **Strict 45-Day Working Period**: Mandated by SEBI regulations for quarterly reviews. Both frontend form and backend API reject any engagement schedule exceeding 45 days with HTTP 400 Bad Request.
  - **Atomic Working Paper Generation**: Initializing an engagement automatically runs a database transaction creating all 49 working items mapped to the engagement and assigned team.

### Module 5: Working Papers Execution
- **Entities**: `WorkingItem`, `WorkingItemSubmission`, `Attachment`.
- **Strict 4 Execution Statuses**:
  - `Not Started`
  - `Started`
  - `In Progress`
  - `Pending` (Performer submitted, waiting technical quality review)
  *(Any unauthorized status like 'Done' or 'Approved' is strictly blocked on backend with HTTP 400)*.
- **Execution Features**:
  - Performer observation recording and work paper referencing (`WP-LR-Q2-X.X`).
  - Evidence attachment upload (PDF, Excel, Memo).
  - Formal submission workflow: stamps `submitted_at`, captures submitter notes, and notifies the assigned reviewer.

### Module 6: Evidence & Technical Review
- **Entities**: `Attachment`, `WorkingItemReview`, `AuditEngagement`.
- **Review Workflow**:
  - Dedicated Technical Reviewer Queue filtering all items in `Pending` state.
  - Review decisions: `Approved`, `Returned`, `Requires Clarification`.
  - Returning an item transitions status back to `In Progress` with detailed comments.
  - Centralized, tamper-evident Evidence Repository with secure download endpoints.
  - **Statutory Partner UDIN Sign-Off**:
    - Restricted to `Engagement Partner` and `Super Admin`.
    - Requires 18-character ICAI Unique Document Identification Number (UDIN).
    - Issues formal completion certificate and archives engagement.

---

## 3. Database Schema Mapping (ER.pdf Compliant)

```mermaid
erDiagram
    USERS ||--o{ AUDIT_ENGAGEMENTS : creates
    USERS ||--o{ ENGAGEMENT_TEAM : assigned
    USERS ||--o{ WORKING_ITEMS : performs
    USERS ||--o{ WORKING_ITEMS : reviews
    USERS ||--o{ ATTACHMENTS : uploads
    USERS ||--o{ AUDIT_ACTIVITY_LOGS : acts

    CLIENTS ||--o{ AUDIT_ENGAGEMENTS : owns
    AUDIT_TYPES ||--o{ CHECKLIST_ITEMS : contains
    AUDIT_TYPES ||--o{ AUDIT_ENGAGEMENTS : defines

    AUDIT_ENGAGEMENTS ||--o{ ENGAGEMENT_TEAM : has
    AUDIT_ENGAGEMENTS ||--o{ WORKING_ITEMS : contains
    AUDIT_ENGAGEMENTS ||--o{ ADDITIONAL_ACTIVITIES : includes

    CHECKLIST_ITEMS ||--o{ WORKING_ITEMS : generates
    WORKING_ITEMS ||--o{ ATTACHMENTS : supports
    WORKING_ITEMS ||--o{ WORKING_ITEM_SUBMISSIONS : logs
    WORKING_ITEMS ||--o{ WORKING_ITEM_REVIEWS : records
```

---

## 4. Default Seeded Auditor Accounts (Quick Switch Available in UI)

| Role | Email | Password | Primary Permissions |
| :--- | :--- | :--- | :--- |
| **Super Admin** | `admin@auditflow.internal` | `Audit@12345` | Full administrative control, system config |
| **Admin** | `office.admin@auditflow.internal` | `Audit@12345` | User & client management, engagement setup |
| **Engagement Lead** | `sarah.lead@auditflow.internal` | `Audit@12345` | Engagement assembly, team allocation, monitoring |
| **Performer** | `alex.performer@auditflow.internal` | `Audit@12345` | Execute 49 procedures, attach evidence, submit |
| **Reviewer** | `priya.reviewer@auditflow.internal` | `Audit@12345` | Quality assurance, return for correction, approve |
| **Engagement Partner** | `partner@auditflow.internal` | `Audit@12345` | Final statutory review, UDIN sign-off |

---

## 5. Verification & Testing Summary

The system includes an automated integration test suite (`server/src/test-all-apis.ts`):
- **Test 1**: Health check endpoint returns 200 OK.
- **Test 2**: Authentication for all seeded roles with JWT tokens.
- **Test 3**: Module 1 user directory and role queries.
- **Test 4**: Module 2 client portfolio queries.
- **Test 5**: Module 3 verified exactly 49 SRE 2410 procedures mapped across all 5 Blueprint Phases.
- **Test 6**: Module 4 strict 45-day validation: 63-day schedule blocked with HTTP 400; 27-day schedule accepted with HTTP 201.
- **Test 7**: Module 4 verified atomic generation of 49 working items upon engagement creation.
- **Test 8**: Module 5 verified strict 4 status enforcement: invalid status 'Approved' blocked with HTTP 400; 'In Progress' accepted.
- **Test 9**: Module 5 performer submission workflow: stamps `submitted_at` and creates submission log.
- **Test 10**: Module 6 technical reviewer evaluation and decision recording.
- **Test 11**: Module 6 engagement partner UDIN sign-off and completion.
- **Test 12**: Dashboard metrics aggregation across all 5 Blueprint phases.

**Test Outcome**: **18 Passed | 0 Failed (100% Success Rate)**.
