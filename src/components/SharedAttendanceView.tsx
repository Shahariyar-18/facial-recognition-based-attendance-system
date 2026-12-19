import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Link2,
  Lock,
  PauseCircle,
  PlayCircle,
  Radio,
  Share2,
  UserPlus,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { getTodayKey } from '../lib/attendanceUtils';
import { buildSharedAttendanceUrl, getStoredPublicOrigin } from '../lib/shareUrl';
import type { KioskLinkRecord, RemotePunchItem } from '../types/attendance';

interface SharedAttendanceViewProps {
  kioskLinks: KioskLinkRecord[];
  remotePunches: RemotePunchItem[];
  onToggleLinkActive: (linkId: string, active: boolean) => Promise<void>;
  onToggleLinkShared: (linkId: string, shared: boolean) => Promise<void>;
  onToggleLinkEnroll: (linkId: string, allowEnroll: boolean) => Promise<void>;
  onNavigateDashboard: () => void;
  onNavigateLinks: () => void;
}

export function SharedAttendanceView({
  kioskLinks,
  remotePunches,
  onToggleLinkActive,
  onToggleLinkShared,
  onToggleLinkEnroll,
  onNavigateDashboard,
  onNavigateLinks,
}: SharedAttendanceViewProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const todayKey = getTodayKey();
  const publicOrigin = getStoredPublicOrigin();

  const liveLinks = useMemo(
    () => kioskLinks.filter((l) => l.active && Boolean(l.shared)),
    [kioskLinks]
  );

  const todayRemotePunches = useMemo(
    () => remotePunches.filter((p) => p.dateKey === todayKey),
    [remotePunches, todayKey]
  );

  const handleCopy = async (token: string) => {
    const url = buildSharedAttendanceUrl(token, publicOrigin);
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(token);
      setTimeout(() => setCopiedId(null), 2200);
    } catch {
      // ignore
    }
  };

  const handleActivateAndShare = async (link: KioskLinkRecord) => {
    setBusyId(link.id);
    try {
      if (!link.shared) {
        await onToggleLinkShared(link.id, true);
      }
      if (!link.active) {
        await onToggleLinkActive(link.id, true);
      }
    } finally {
      setBusyId(null);
    }
  };

  // Strict inactive state when no link is BOTH shared and active
  if (liveLinks.length === 0) {
    return (
      <div className="space-y-6">
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center max-w-2xl mx-auto space-y-4">
          <div className="w-12 h-12 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center mx-auto text-slate-500">
            <Lock className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h2 className="text-lg font-bold text-slate-900">
              Shared Attendance Page Inactive
            </h2>
            <p className="text-xs text-slate-600 leading-relaxed max-w-lg mx-auto">
              This page is only active when an attendance link is both{' '}
              <strong>Shared</strong> and <strong>Active</strong>. Activate and share a link
              below to collect remote facial check-ins and sync them to the Main Dashboard.
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={onNavigateLinks}
              className="flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Link2 className="w-3.5 h-3.5" />
              Configure Attendance Links
            </button>
            <button
              type="button"
              onClick={onNavigateDashboard}
              className="flex items-center gap-2 px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to Main Dashboard
            </button>
          </div>
        </div>

        {kioskLinks.length > 0 && (
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden max-w-2xl mx-auto">
            <div className="px-6 py-4 border-b border-slate-200">
              <h3 className="text-sm font-semibold text-slate-900">
                Available Inactive or Unshared Links
              </h3>
            </div>
            <div className="divide-y divide-slate-100">
              {kioskLinks.map((link) => (
                <div
                  key={link.id}
                  className="px-6 py-4 flex items-center justify-between gap-4"
                >
                  <div>
                    <p className="text-sm font-semibold text-slate-900">{link.label}</p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {!link.shared ? 'Not shared yet' : 'Paused'} ·{' '}
                      {link.active ? 'Ready' : 'Inactive'}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busyId === link.id}
                    onClick={() => void handleActivateAndShare(link)}
                    className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <PlayCircle className="w-3.5 h-3.5" />
                    {busyId === link.id ? 'Activating...' : 'Activate & Share'}
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header & Dashboard Connection Summary */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-emerald-700">
            <Radio className="w-4 h-4" />
            <span>Shared Attendance Active · Connected to Main Dashboard</span>
          </div>
          <h2 className="text-base font-bold text-slate-900">
            Live Remote Link Attendance Stream
          </h2>
          <p className="text-xs text-slate-600">
            Every facial check-in and check-out verified through your shared public links
            syncs automatically into your Main Dashboard metrics and monthly reports.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={onNavigateDashboard}
            className="flex items-center gap-2 px-4 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Main Dashboard
          </button>
          <button
            type="button"
            onClick={onNavigateLinks}
            className="flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Link2 className="w-3.5 h-3.5" />
            Manage Links
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-5">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Active Shared Links</p>
          <p className="text-3xl font-bold font-mono tabular-nums text-slate-900 mt-2">
            {liveLinks.length}
          </p>
          <p className="text-xs text-emerald-700 font-medium mt-1.5">
            Accepting remote face verification
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Today&apos;s Shared Punches</p>
          <p className="text-3xl font-bold font-mono tabular-nums text-slate-900 mt-2">
            {todayRemotePunches.length}
          </p>
          <p className="text-xs text-slate-500 mt-1.5">
            Recorded on {todayKey}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Synced to Dashboard</p>
          <p className="text-3xl font-bold font-mono tabular-nums text-slate-900 mt-2">
            {remotePunches.filter((p) => p.synced).length}
            <span className="text-base font-normal text-slate-400">
              /{remotePunches.length}
            </span>
          </p>
          <p className="text-xs text-slate-500 mt-1.5">
            Auto-promoted to attendance logs
          </p>
        </div>
      </div>

      {/* Live Shared Terminal Links */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900">
            Active Shared Links
          </h3>
          <span className="text-xs text-slate-500">
            Turn off sharing or pause anytime to lock the remote page
          </span>
        </div>

        <div className="divide-y divide-slate-100">
          {liveLinks.map((link) => {
            const url = buildSharedAttendanceUrl(link.id, publicOrigin);
            const isCopied = copiedId === link.id;
            return (
              <div
                key={link.id}
                className="px-6 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
              >
                <div className="min-w-0 space-y-1 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-slate-900">
                      {link.label}
                    </span>
                    <span className="text-xs font-semibold text-emerald-700">
                      · Live
                    </span>
                    <span className="text-xs text-slate-500">
                      · {link.allowEnroll ? 'Add Employee On' : 'Verify Only'}
                    </span>
                  </div>
                  <p className="text-[11px] font-mono text-slate-500 truncate max-w-xl">
                    {url}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleCopy(link.id)}
                    className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer whitespace-nowrap shrink-0"
                  >
                    {isCopied ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        Copy Public Link
                      </>
                    )}
                  </button>

                  <a
                    href={`/?shared-attendance=${encodeURIComponent(link.id)}`}
                    className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg whitespace-nowrap shrink-0"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Open Shared Page
                  </a>

                  <button
                    type="button"
                    onClick={() => void onToggleLinkEnroll(link.id, !link.allowEnroll)}
                    className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <UserPlus
                      className={`w-3.5 h-3.5 ${
                        link.allowEnroll ? 'text-blue-600' : 'text-slate-400'
                      }`}
                    />
                    {link.allowEnroll ? 'Enroll On' : 'Enroll Off'}
                  </button>

                  <button
                    type="button"
                    onClick={() => void onToggleLinkShared(link.id, false)}
                    className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Share2 className="w-3.5 h-3.5 text-slate-500" />
                    Stop Sharing
                  </button>

                  <button
                    type="button"
                    onClick={() => void onToggleLinkActive(link.id, false)}
                    className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <PauseCircle className="w-3.5 h-3.5 text-amber-600" />
                    Pause
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Shared Attendance Feed Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Verified Shared-Link Attendance Punches
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Live check-ins and check-outs synced with the Main Dashboard
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-500">
            {remotePunches.length} records
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                <th className="py-3 px-6">Date & Time</th>
                <th className="py-3 px-4">Employee</th>
                <th className="py-3 px-4">Department</th>
                <th className="py-3 px-4">Action</th>
                <th className="py-3 px-4">Terminal Link</th>
                <th className="py-3 px-4 text-right">Match</th>
                <th className="py-3 px-6">Main Dashboard</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {remotePunches.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-500">
                    No attendance punches recorded yet from your active shared links.
                  </td>
                </tr>
              ) : (
                remotePunches.map((punch) => (
                  <tr
                    key={`${punch.linkId}_${punch.id}`}
                    className="hover:bg-slate-50/70 transition-colors"
                  >
                    <td className="py-3 px-6 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                      {punch.dateKey} · {punch.punchTime}
                    </td>
                    <td className="py-3 px-4">
                      <p className="font-semibold text-slate-900">{punch.employeeName}</p>
                      <p className="text-[11px] font-mono text-slate-500">
                        {punch.employeeCode}
                      </p>
                    </td>
                    <td className="py-3 px-4 text-slate-600 whitespace-nowrap">
                      {punch.department}
                    </td>
                    <td className="py-3 px-4 font-semibold whitespace-nowrap">
                      <span
                        className={
                          punch.action === 'check_in' ? 'text-blue-700' : 'text-slate-800'
                        }
                      >
                        {punch.action === 'check_in' ? 'Check-In' : 'Check-Out'}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-slate-700 whitespace-nowrap">
                      {punch.linkLabel}
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-slate-700 text-right whitespace-nowrap">
                      {punch.confidenceScore.toFixed(1)}%
                    </td>
                    <td className="py-3 px-6 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center gap-1 font-semibold ${
                          punch.synced ? 'text-emerald-700' : 'text-amber-700'
                        }`}
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        {punch.synced ? 'Synced' : 'Syncing...'}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
