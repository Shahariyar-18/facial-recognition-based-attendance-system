import { CheckCircle2, Sparkles } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import type { WorkspaceMeta } from '../types/attendance';

interface PolicySettingsViewProps {
  meta: WorkspaceMeta;
  seeding: boolean;
  seedProgress: string;
  onSaveMeta: (
    updates: Partial<
      Pick<
        WorkspaceMeta,
        | 'companyName'
        | 'standardShiftStart'
        | 'standardShiftEnd'
        | 'lateGraceMinutes'
        | 'confidenceThreshold'
      >
    >
  ) => Promise<void>;
  onSeedWorkspace: () => Promise<void>;
}

export function PolicySettingsView({
  meta,
  seeding,
  seedProgress,
  onSaveMeta,
  onSeedWorkspace,
}: PolicySettingsViewProps) {
  const [companyName, setCompanyName] = useState(meta.companyName);
  const [shiftStart, setShiftStart] = useState(meta.standardShiftStart);
  const [shiftEnd, setShiftEnd] = useState(meta.standardShiftEnd);
  const [graceMinutes, setGraceMinutes] = useState(meta.lateGraceMinutes);
  const [confidenceThreshold, setConfidenceThreshold] = useState(meta.confidenceThreshold);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    setCompanyName(meta.companyName);
    setShiftStart(meta.standardShiftStart);
    setShiftEnd(meta.standardShiftEnd);
    setGraceMinutes(meta.lateGraceMinutes);
    setConfidenceThreshold(meta.confidenceThreshold);
  }, [meta]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedNotice(false);
    try {
      await onSaveMeta({
        companyName: companyName.trim().slice(0, 80) || 'Meridian Technologies',
        standardShiftStart: shiftStart,
        standardShiftEnd: shiftEnd,
        lateGraceMinutes: Math.max(0, Math.min(120, Number(graceMinutes) || 0)),
        confidenceThreshold: Math.max(40, Math.min(99, Number(confidenceThreshold) || 62)),
      });
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 3000);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-3xl space-y-6">
      <form
        onSubmit={handleSubmit}
        className="bg-white border border-slate-200 rounded-xl p-6 space-y-6"
      >
        <div className="border-b border-slate-100 pb-4">
          <h2 className="text-base font-semibold text-slate-900">
            Attendance & Biometric Policy
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Configure organization details, default shift windows, and facial matching sensitivity.
          </p>
        </div>

        <div className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Organization Name (included on Excel & CSV reports)
            </label>
            <input
              type="text"
              required
              maxLength={80}
              value={companyName}
              onChange={(e) => setCompanyName(e.target.value)}
              className="w-full px-3.5 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-blue-600"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Standard Shift Start
              </label>
              <input
                type="time"
                required
                value={shiftStart}
                onChange={(e) => setShiftStart(e.target.value)}
                className="w-full px-3.5 py-2 text-sm font-mono border border-slate-200 rounded-lg focus:outline-none focus:border-blue-600"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Standard Shift End
              </label>
              <input
                type="time"
                required
                value={shiftEnd}
                onChange={(e) => setShiftEnd(e.target.value)}
                className="w-full px-3.5 py-2 text-sm font-mono border border-slate-200 rounded-lg focus:outline-none focus:border-blue-600"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Late Grace Window (mins)
              </label>
              <input
                type="number"
                min={0}
                max={120}
                value={graceMinutes}
                onChange={(e) => setGraceMinutes(Number(e.target.value))}
                className="w-full px-3.5 py-2 text-sm font-mono tabular-nums border border-slate-200 rounded-lg focus:outline-none focus:border-blue-600"
              />
            </div>
          </div>

          <div className="pt-2">
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-medium text-slate-700">
                Biometric Match Confidence Threshold
              </label>
              <span className="text-xs font-mono tabular-nums font-semibold text-blue-700">
                {confidenceThreshold}%
              </span>
            </div>
            <input
              type="range"
              min={45}
              max={90}
              value={confidenceThreshold}
              onChange={(e) => setConfidenceThreshold(Number(e.target.value))}
              className="w-full accent-blue-700"
            />
            <p className="text-[11px] text-slate-500 mt-1">
              Recommended: 60%–68% for balanced lighting flexibility and strict identity isolation.
            </p>
          </div>
        </div>

        <div className="pt-4 border-t border-slate-100 flex items-center justify-between gap-4">
          <div className="text-xs text-emerald-700 font-medium flex items-center gap-1.5">
            {savedNotice && (
              <>
                <CheckCircle2 className="w-4 h-4" />
                <span>Policy saved to Firestore</span>
              </>
            )}
          </div>
          <button
            type="submit"
            disabled={saving}
            className="px-5 py-2 bg-blue-700 hover:bg-blue-800 disabled:opacity-50 text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer"
          >
            {saving ? 'Saving...' : 'Save Policy Settings'}
          </button>
        </div>
      </form>

      {!meta.demoSeeded && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Sample Workforce Dataset
            </h3>
            <p className="text-xs text-slate-500 mt-1">
              Populate 5 studio-portrait employees and month-to-date biometric check-in logs.
            </p>
            {seeding && seedProgress && (
              <p className="text-xs text-blue-700 mt-1.5 font-medium">{seedProgress}</p>
            )}
          </div>
          <button
            type="button"
            disabled={seeding}
            onClick={() => void onSeedWorkspace()}
            className="flex items-center gap-2 px-4 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" />
            {seeding ? 'Seeding...' : 'Load Sample Workforce'}
          </button>
        </div>
      )}
    </div>
  );
}
