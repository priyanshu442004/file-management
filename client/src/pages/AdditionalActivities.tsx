import React from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../services/api';
import { AdditionalActivityDTO } from '@shared/types';
import {
  ClipboardList,
  CheckCircle2,
  Clock,
  UserCheck,
  AlertCircle,
  HelpCircle,
} from 'lucide-react';

export const AdditionalActivities: React.FC = () => {
  const queryClient = useQueryClient();

  const { data: activities, isLoading } = useQuery<AdditionalActivityDTO[]>({
    queryKey: ['additionalActivities'],
    queryFn: async () => {
      const res = await api.get('/additional-activities');
      return res.data.data;
    },
  });

  const updateMutation = useMutation({
    mutationFn: async ({ id, status, mode }: { id: number; status?: string; mode?: string }) => {
      const res = await api.put(`/additional-activities/${id}`, { status, mode });
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['additionalActivities'] });
    },
  });

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-200">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Governance Activities (TCWG)
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Governance procedures, fraud risk, and internal controls.
          </p>
        </div>
      </div>

      {/* Info Card */}
      <div className="bg-gradient-to-r from-slate-900 to-indigo-950 p-5 rounded-xl text-white shadow-sm flex items-start space-x-3 text-xs">
        <HelpCircle className="w-5 h-5 text-teal-300 shrink-0 mt-0.5" />
        <div className="space-y-1">
          <p className="font-semibold text-teal-200">
            Flexible Governance Integration: Task vs Working Item vs Optional
          </p>
          <p className="text-slate-300 leading-relaxed">
            Per the architecture requirements, these 4 high-level governance procedures from Sheet 2 can be configured as a standalone project management task, converted into a formalized working item with evidence attachment, or marked optional based on engagement scope.
          </p>
        </div>
      </div>

      {/* Activities Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {isLoading ? (
          <div className="col-span-full py-8 text-center text-slate-500 text-xs">
            Loading governance activities...
          </div>
        ) : (activities || []).length === 0 ? (
          <div className="col-span-full py-8 text-center text-slate-500 text-xs">
            No governance activities registered.
          </div>
        ) : (
          (activities || []).map((act) => (
            <div
              key={act.activity_id}
              className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-4 hover:border-blue-400 transition"
            >
              <div className="flex items-start justify-between">
                <div className="flex items-center space-x-2.5">
                  <div className="w-8 h-8 rounded-lg bg-purple-50 text-purple-700 flex items-center justify-center shrink-0">
                    <ClipboardList className="w-4 h-4" />
                  </div>
                  <h3 className="font-semibold text-slate-900 text-sm">{act.activity_name}</h3>
                </div>

                <span
                  className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                    act.status === 'Completed'
                      ? 'bg-emerald-100 text-emerald-800'
                      : act.status === 'In Progress'
                      ? 'bg-amber-100 text-amber-800'
                      : 'bg-slate-100 text-slate-700'
                  }`}
                >
                  {act.status}
                </span>
              </div>

              <p className="text-xs text-slate-600 leading-relaxed">{act.description}</p>

              {/* Mode & Status Controls */}
              <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex items-center space-x-2">
                  <span className="text-slate-500 text-[11px]">Workflow Mode:</span>
                  <select
                    value={act.mode}
                    onChange={(e) =>
                      updateMutation.mutate({ id: act.activity_id, mode: e.target.value })
                    }
                    className="px-2 py-1 border border-slate-300 rounded text-xs bg-white text-slate-700"
                  >
                    <option value="task">Standalone Task</option>
                    <option value="working_item">Formalized Working Item</option>
                    <option value="optional">Optional Procedure</option>
                  </select>
                </div>

                <div className="flex items-center space-x-1">
                  {act.status !== 'Completed' ? (
                    <button
                      onClick={() =>
                        updateMutation.mutate({ id: act.activity_id, status: 'Completed' })
                      }
                      className="inline-flex items-center space-x-1 px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-medium text-[11px] transition"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Mark Complete</span>
                    </button>
                  ) : (
                    <button
                      onClick={() =>
                        updateMutation.mutate({ id: act.activity_id, status: 'In Progress' })
                      }
                      className="px-2 py-1 rounded border border-slate-300 text-slate-600 hover:bg-slate-50 text-[11px]"
                    >
                      Reopen
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
