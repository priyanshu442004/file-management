import React from 'react';
import { StaffOnboardingManager } from '../components/StaffOnboardingManager';

/** Single staff view: login accounts and onboarding records in one list, scoped by role hierarchy. */
export const Staff: React.FC = () => (
  <div className="space-y-6">
      <h1 className="text-[22px] font-semibold tracking-tight text-slate-900">Staff</h1>
    <StaffOnboardingManager />
  </div>
);
