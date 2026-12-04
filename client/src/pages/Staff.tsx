import React from 'react';
import { UsersRound } from 'lucide-react';
import { StaffOnboardingManager } from '../components/StaffOnboardingManager';

/** Single staff view: login accounts and onboarding records in one list, scoped by role hierarchy. */
export const Staff: React.FC = () => (
  <div className="space-y-6">
    <div className="pb-3 border-b border-slate-200">
      <h1 className="text-2xl font-bold tracking-tight text-slate-900 flex items-center gap-2">
        <UsersRound className="w-6 h-6 text-blue-700" />
        Staff
      </h1>
    </div>
    <StaffOnboardingManager />
  </div>
);
