import {
  Check,
  Copy,
  ExternalLink,
  Globe,
  Link2,
  PauseCircle,
  PlayCircle,
  Radio,
  RefreshCw,
  Share2,
  ShieldCheck,
  Smartphone,
  Trash2,
  UserPlus,
} from 'lucide-react';
import React, { useState } from 'react';
import {
  buildSharedAttendanceUrl,
  getDefaultPublicOrigin,
  getStoredPublicOrigin,
  isPrivateStudioDevHost,
  saveStoredPublicOrigin,
} from '../lib/shareUrl';
import type { KioskLinkRecord } from '../types/attendance';

interface AttendanceLinksViewProps {
  kioskLinks: KioskLinkRecord[];
  activeEmployeeCount: number;
  onCreateLink: (params: {
    label: string;
    allowCheckIn: boolean;
    allowCheckOut: boolean;
    allowEnroll?: boolean;
    shareImmediately?: boolean;
  }) => Promise<string>;
  onToggleLinkActive: (linkId: string, active: boolean) => Promise<void>;
  onToggleLinkShared: (linkId: string, shared: boolean) => Promise<void>;
  onToggleLinkEnroll: (linkId: string, allowEnroll: boolean) => Promise<void>;
  onSyncProfiles: (linkId: string) => Promise<number>;
  onDeleteLink: (linkId: string) => Promise<void>;
  onOpenSharedAttendancePage: () => void;
}

export function AttendanceLinksView({
  kioskLinks,
  activeEmployeeCount,
  onCreateLink,
  onToggleLinkActive,
  onToggleLinkShared,
  onToggleLinkEnroll,
  onSyncProfiles,
  onDeleteLink,
  onOpenSharedAttendancePage,
}: AttendanceLinksViewProps) {
  const [label, setLabel] = useState('');
  const [allowCheckIn, setAllowCheckIn] = useState(true);
  const [allowCheckOut, setAllowCheckOut] = useState(true);
  const [allowEnroll, setAllowEnroll] = useState(true);
  const [shareImmediately, setShareImmediately] = useState(false);
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const [publicOrigin, setPublicOrigin] = useState(() => getStoredPublicOrigin());
  const [originSaved, setOriginSaved] = useState(false);

  const isRunningOnStudioDev =
    typeof window !== 'undefined' && isPrivateStudioDevHost(window.location.hostname);

  const activeSharedCount = kioskLinks.filter((l) => l.active && Boolean(l.shared)).length;

  const handleSaveOrigin = (e: React.FormEvent) => {
    e.preventDefault();
    if (isPrivateStudioDevHost(publicOrigin)) {
      setFormError(
        'Cannot use a private ais-dev Google AI Studio URL. Use the public Shared App URL (ais-pre-...) or your custom domain.'
      );
      return;
    }
    setFormError(null);
    const saved = saveStoredPublicOrigin(publicOrigin);
    setPublicOrigin(saved);
    setOriginSaved(true);
    setTimeout(() => setOriginSaved(false), 2500);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const clean = label.trim();
    if (clean.length < 2) {
      setFormError('Enter a device or location label (e.g. Lobby Tablet or Field Phone).');
      return;
    }
    if (!allowCheckIn && !allowCheckOut && !allowEnroll) {
      setFormError('Select at least one permission (Check In, Check Out, or Add Employee).');
      return;
    }
    setCreating(true);
    try {
      await onCreateLink({
        label: clean,
        allowCheckIn,
        allowCheckOut,
        allowEnroll,
        shareImmediately,
      });
      setLabel('');
      setSyncNotice(
        shareImmediately
          ? `Link "${clean}" created, shared, and synced with ${activeEmployeeCount} active face profiles.`
          : `Link "${clean}" created as private draft. Click "Share & Copy" when ready to activate the shared attendance page.`
      );
      setTimeout(() => setSyncNotice(null), 5000);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to create attendance link.');
    } finally {
      setCreating(false);
    }
  };

  const handleShareAndCopy = async (link: KioskLinkRecord) => {
    setFormError(null);
    try {
      if (!link.shared) {
        await onToggleLinkShared(link.id, true);
      }
      const url = buildSharedAttendanceUrl(link.id, publicOrigin);
      await navigator.clipboard.writeText(url);
      setCopiedId(link.id);
      setSyncNotice(
        `Public attendance link shared & copied (${link.active ? 'Live now' : 'Activate link to go live'}).`
      );
      setTimeout(() => setCopiedId(null), 2400);
      setTimeout(() => setSyncNotice(null), 4000);
    } catch {
      setFormError('Clipboard copy failed. Copy the URL directly from the link box.');
    }
  };

  const handleSync = async (linkId: string) => {
    setSyncingId(linkId);
    try {
      const count = await onSyncProfiles(linkId);
      setSyncNotice(`Synced ${count} active employee facial profiles to terminal link.`);
      setTimeout(() => setSyncNotice(null), 3500);
    } finally {
      setSyncingId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Info Banner */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
        <div className="space-y-1.5 max-w-2xl">
          <div className="flex items-center gap-2 text-xs font-semibold text-blue-700">
            <ShieldCheck className="w-4 h-4" />
            <span>Isolated Public Attendance Links · No Google Account Shared</span>
          </div>
          <h2 className="text-base font-bold text-slate-900">
            Shareable Phone & Laptop Attendance Links
          </h2>
          <p className="text-xs text-slate-600 leading-relaxed">
            Links always point to the isolated public Shared Attendance page (never your
            Google AI Studio workspace URL or account). The shared attendance page only
            activates when a link is both <strong>Shared</strong> and <strong>Active</strong>.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <div className="flex items-center gap-3 px-4 py-3 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700">
            <Smartphone className="w-4 h-4 text-slate-500" />
            <div>
              <p className="font-semibold text-slate-900 font-mono tabular-nums">
                {activeEmployeeCount} Profiles · {activeSharedCount} Live
              </p>
              <p className="text-slate-500">Non-PII face vectors only</p>
            </div>
          </div>

          <button
            type="button"
            onClick={onOpenSharedAttendancePage}
            className="flex items-center gap-2 px-4 py-3 text-xs font-semibold text-slate-900 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Radio className={`w-4 h-4 ${activeSharedCount > 0 ? 'text-emerald-600' : 'text-slate-400'}`} />
            Shared Attendance Page
          </button>
        </div>
      </div>

      {/* Public Base URL Guard */}
      <form
        onSubmit={handleSaveOrigin}
        className="bg-white border border-slate-200 rounded-xl p-5 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
            <Globe className="w-4 h-4 text-slate-500" />
            <span>Public Shared App Base URL</span>
          </div>
          {isRunningOnStudioDev && (
            <span className="text-[11px] font-medium text-emerald-700">
              Studio dev host stripped automatically
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <input
            type="url"
            value={publicOrigin}
            onChange={(e) => setPublicOrigin(e.target.value)}
            placeholder={getDefaultPublicOrigin()}
            className="flex-1 min-w-[260px] px-3.5 py-2 text-xs font-mono text-slate-700 bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:border-blue-600"
          />
          <button
            type="submit"
            className="px-3.5 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer whitespace-nowrap shrink-0"
          >
            {originSaved ? 'Saved' : 'Update URL'}
          </button>
          <button
            type="button"
            onClick={() => {
              const def = getDefaultPublicOrigin();
              setPublicOrigin(def);
              saveStoredPublicOrigin(def);
            }}
            className="px-3 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer whitespace-nowrap shrink-0"
          >
            Reset Default
          </button>
        </div>
        <p className="text-[11px] text-slate-500 leading-relaxed">
          External phones and laptops open this public URL without signing into your Google
          AI Studio account. Make sure your app is published once in AI Studio so the public
          domain serves the latest terminal page.
        </p>
      </form>

      {/* Create Link Form */}
      <form
        onSubmit={handleCreate}
        className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
      >
        <h3 className="text-sm font-semibold text-slate-900">
          Create New Attendance Link
        </h3>

        {formError && (
          <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
            {formError}
          </div>
        )}

        {syncNotice && (
          <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-800 font-medium">
            {syncNotice}
          </div>
        )}

        <div className="flex flex-wrap items-end gap-4">
          <div className="flex-1 min-w-[220px]">
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Device or Location Label
            </label>
            <input
              type="text"
              required
              maxLength={80}
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="e.g. Front Reception Tablet or Remote Staff Phone"
              className="w-full px-3.5 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-blue-600"
            />
          </div>

          <label className="flex items-center gap-2 text-xs font-medium text-slate-700 px-3 py-2 border border-slate-200 rounded-lg cursor-pointer select-none">
            <input
              type="checkbox"
              checked={allowCheckIn}
              onChange={(e) => setAllowCheckIn(e.target.checked)}
              className="rounded border-slate-300 text-blue-700"
            />
            Allow Check-In
          </label>

          <label className="flex items-center gap-2 text-xs font-medium text-slate-700 px-3 py-2 border border-slate-200 rounded-lg cursor-pointer select-none">
            <input
              type="checkbox"
              checked={allowCheckOut}
              onChange={(e) => setAllowCheckOut(e.target.checked)}
              className="rounded border-slate-300 text-blue-700"
            />
            Allow Check-Out
          </label>

          <label className="flex items-center gap-2 text-xs font-medium text-slate-700 px-3 py-2 border border-slate-200 rounded-lg cursor-pointer select-none">
            <input
              type="checkbox"
              checked={allowEnroll}
              onChange={(e) => setAllowEnroll(e.target.checked)}
              className="rounded border-slate-300 text-blue-700"
            />
            Allow Add Employee
          </label>

          <label className="flex items-center gap-2 text-xs font-medium text-slate-700 px-3 py-2 border border-slate-200 rounded-lg cursor-pointer select-none">
            <input
              type="checkbox"
              checked={shareImmediately}
              onChange={(e) => setShareImmediately(e.target.checked)}
              className="rounded border-slate-300 text-blue-700"
            />
            Share Immediately
          </label>

          <button
            type="submit"
            disabled={creating || (!allowEnroll && activeEmployeeCount === 0)}
            className="flex items-center gap-2 px-4 py-2 bg-blue-700 hover:bg-blue-800 disabled:opacity-50 text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Link2 className="w-3.5 h-3.5" />
            {creating ? 'Generating...' : 'Generate Attendance Link'}
          </button>
        </div>

        {activeEmployeeCount === 0 && !allowEnroll && (
          <p className="text-xs text-amber-700">
            Enroll at least one active employee or enable &quot;Allow Add Employee&quot; before generating a link.
          </p>
        )}
      </form>

      {/* Links List */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900">
            Attendance Links & Sharing Controls
          </h3>
          <span className="text-xs font-mono tabular-nums text-slate-500">
            {activeSharedCount} shared & active / {kioskLinks.length} total
          </span>
        </div>

        {kioskLinks.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500">
            No attendance links generated yet. Create one above to verify attendance from phones or other laptops.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {kioskLinks.map((link) => {
              const isShared = Boolean(link.shared);
              const isLive = link.active && isShared;
              const url = buildSharedAttendanceUrl(link.id, publicOrigin);
              const isCopied = copiedId === link.id;

              return (
                <div
                  key={link.id}
                  className="p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                >
                  <div className="space-y-1.5 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="text-sm font-bold text-slate-900">
                        {link.label}
                      </span>
                      <span aria-hidden="true" className="text-slate-300">
                        ·
                      </span>
                      <span
                        className={`text-xs font-semibold ${
                          isLive
                            ? 'text-emerald-700'
                            : isShared
                              ? 'text-amber-700'
                              : 'text-slate-500'
                        }`}
                      >
                        {isLive
                          ? 'Shared & Active'
                          : isShared
                            ? 'Shared (Paused)'
                            : 'Not Shared'}
                      </span>
                      <span aria-hidden="true" className="text-slate-300">
                        ·
                      </span>
                      <span className="text-xs text-slate-500">
                        {[
                          link.allowCheckIn ? 'Check-In' : null,
                          link.allowCheckOut ? 'Check-Out' : null,
                          link.allowEnroll ? 'Add Employee' : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 max-w-xl">
                      <input
                        type="text"
                        readOnly
                        value={url}
                        onClick={(e) => (e.target as HTMLInputElement).select()}
                        className="w-full px-3 py-1.5 text-[11px] font-mono text-slate-600 bg-slate-50 border border-slate-200 rounded-md focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleShareAndCopy(link)}
                      className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      {isCopied ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                          Copied
                        </>
                      ) : (
                        <>
                          {isShared ? (
                            <Copy className="w-3.5 h-3.5" />
                          ) : (
                            <Share2 className="w-3.5 h-3.5" />
                          )}
                          {isShared ? 'Copy Public Link' : 'Share & Copy'}
                        </>
                      )}
                    </button>

                    {isLive ? (
                      <a
                        href={`/?shared-attendance=${encodeURIComponent(link.id)}`}
                        className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg transition-colors whitespace-nowrap shrink-0"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        Open Shared Page
                      </a>
                    ) : (
                      <span className="px-3 py-1.5 text-xs font-medium text-slate-400 bg-slate-50 border border-slate-200 rounded-lg whitespace-nowrap shrink-0">
                        Page Inactive
                      </span>
                    )}

                    <button
                      type="button"
                      onClick={() => void onToggleLinkShared(link.id, !isShared)}
                      className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <Share2
                        className={`w-3.5 h-3.5 ${
                          isShared ? 'text-blue-600' : 'text-slate-400'
                        }`}
                      />
                      {isShared ? 'Unshare' : 'Share'}
                    </button>

                    <button
                      type="button"
                      onClick={() => void onToggleLinkEnroll(link.id, !link.allowEnroll)}
                      title="Allow or block privacy-safe employee enrollment via this link"
                      className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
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
                      onClick={() => void onToggleLinkActive(link.id, !link.active)}
                      className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      {link.active ? (
                        <>
                          <PauseCircle className="w-3.5 h-3.5 text-amber-600" />
                          Pause
                        </>
                      ) : (
                        <>
                          <PlayCircle className="w-3.5 h-3.5 text-emerald-600" />
                          Activate
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      disabled={syncingId === link.id}
                      onClick={() => void handleSync(link.id)}
                      title="Sync latest enrolled employees to this link"
                      className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${
                          syncingId === link.id ? 'animate-spin' : ''
                        }`}
                      />
                      Sync
                    </button>

                    {confirmDeleteId === link.id ? (
                      <button
                        type="button"
                        onClick={() => {
                          void onDeleteLink(link.id);
                          setConfirmDeleteId(null);
                        }}
                        className="px-3 py-1.5 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg cursor-pointer"
                      >
                        Confirm Revoke
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(link.id)}
                        title="Revoke and delete link"
                        className="p-1.5 text-slate-500 hover:text-red-700 hover:bg-red-50 rounded-lg transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
