import {
  Camera,
  CheckCircle2,
  Clock,
  Download,
  FileSpreadsheet,
  Link2,
  Radio,
  Search,
  Sparkles,
  UserPlus,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  formatDuration,
  getMethodLabel,
  getStatusLabel,
  getTodayKey,
  parseTimeToMinutes,
} from '../lib/attendanceUtils';
import { exportDailyLogsCSV, exportDailyLogsExcel } from '../lib/exportReports';
import {
  DEPARTMENTS,
  type AttendanceLogRecord,
  type EmployeeRecord,
  type KioskLinkRecord,
  type RemotePunchItem,
  type VerificationMethod,
  type WorkspaceMeta,
} from '../types/attendance';
import { EmployeeAvatar } from './EmployeeAvatar';

interface DashboardViewProps {
  employees: EmployeeRecord[];
  logs: AttendanceLogRecord[];
  kioskLinks: KioskLinkRecord[];
  remotePunches: RemotePunchItem[];
  meta: WorkspaceMeta;
  loading: boolean;
  seeding: boolean;
  seedProgress: string;
  onSeedWorkspace: () => Promise<void>;
  onNavigateKiosk: () => void;
  onNavigateEnroll: () => void;
  onNavigateSharedAttendance: () => void;
  onNavigateLinks: () => void;
  onManualScan: (params: {
    employee: EmployeeRecord;
    method: VerificationMethod;
    confidenceScore: number;
    mode?: 'auto' | 'check_in' | 'check_out';
    notes?: string;
  }) => Promise<unknown>;
}

export function DashboardView({
  employees,
  logs,
  kioskLinks,
  remotePunches,
  meta,
  loading,
  seeding,
  seedProgress,
  onSeedWorkspace,
  onNavigateKiosk,
  onNavigateEnroll,
  onNavigateSharedAttendance,
  onNavigateLinks,
  onManualScan,
}: DashboardViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [departmentFilter, setDepartmentFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [busyEmpId, setBusyEmpId] = useState<string | null>(null);

  const todayKey = getTodayKey();
  const activeEmployees = useMemo(
    () => employees.filter((e) => e.status === 'active'),
    [employees]
  );

  const liveSharedLinks = useMemo(
    () => kioskLinks.filter((l) => l.active && Boolean(l.shared)),
    [kioskLinks]
  );

  const todaySharedPunches = useMemo(
    () => remotePunches.filter((p) => p.dateKey === todayKey),
    [remotePunches, todayKey]
  );

  const todayLogs = useMemo(
    () => logs.filter((l) => l.dateKey === todayKey),
    [logs, todayKey]
  );

  const todayLogByEmp = useMemo(() => {
    const map = new Map<string, AttendanceLogRecord>();
    for (const log of todayLogs) {
      map.set(log.employeeId, log);
    }
    return map;
  }, [todayLogs]);

  // Real-time KPI calculations
  const kpis = useMemo(() => {
    const totalActive = activeEmployees.length;
    const presentLogs = todayLogs.filter((l) => l.status !== 'absent');
    const presentCount = presentLogs.length;
    const attendancePct =
      totalActive > 0 ? Math.round((presentCount / totalActive) * 1000) / 10 : 0;

    const onTimeCount = presentLogs.filter((l) => {
      if (l.status === 'on_time') return true;
      if (l.status === 'checked_out') {
        const emp = activeEmployees.find((e) => e.id === l.employeeId);
        const shiftMins = parseTimeToMinutes(emp?.shiftStart || meta.standardShiftStart);
        return parseTimeToMinutes(l.checkInTime) <= shiftMins + meta.lateGraceMinutes;
      }
      return false;
    }).length;

    const lateCount = presentLogs.filter((l) => {
      if (l.status === 'late' || l.status === 'half_day') return true;
      if (l.status === 'checked_out') {
        const emp = activeEmployees.find((e) => e.id === l.employeeId);
        const shiftMins = parseTimeToMinutes(emp?.shiftStart || meta.standardShiftStart);
        return parseTimeToMinutes(l.checkInTime) > shiftMins + meta.lateGraceMinutes;
      }
      return false;
    }).length;

    const biometricLogs = presentLogs.filter((l) => l.confidenceScore > 0);
    const avgConfidence =
      biometricLogs.length > 0
        ? Math.round(
            (biometricLogs.reduce((sum, l) => sum + l.confidenceScore, 0) /
              biometricLogs.length) *
              10
          ) / 10
        : 0;

    const punctualityPct =
      presentCount > 0 ? Math.round((onTimeCount / presentCount) * 1000) / 10 : 0;

    return {
      totalActive,
      presentCount,
      attendancePct,
      onTimeCount,
      punctualityPct,
      lateCount,
      pendingCount: Math.max(0, totalActive - presentCount),
      avgConfidence,
      biometricScansCount: biometricLogs.length,
    };
  }, [activeEmployees, todayLogs, meta]);

  // Department analytics
  const deptBreakdown = useMemo(() => {
    return DEPARTMENTS.map((dept) => {
      const deptEmps = activeEmployees.filter((e) => e.department === dept);
      const present = deptEmps.filter((e) => todayLogByEmp.has(e.id)).length;
      return {
        department: dept,
        total: deptEmps.length,
        present,
        rate: deptEmps.length > 0 ? Math.round((present / deptEmps.length) * 100) : 0,
      };
    }).filter((d) => d.total > 0);
  }, [activeEmployees, todayLogByEmp]);

  // Arrival hour distribution across all logs (or today + recent)
  const hourlyBuckets = useMemo(() => {
    const hours = [7, 8, 9, 10, 11, 12];
    const source = todayLogs.length > 0 ? todayLogs : logs;
    const counts = hours.map((hr) => {
      const count = source.filter((l) => {
        if (!l.checkInTime) return false;
        const h = Number(l.checkInTime.split(':')[0]);
        return h === hr;
      }).length;
      return {
        label: `${String(hr).padStart(2, '0')}:00`,
        count,
      };
    });
    const maxCount = Math.max(1, ...counts.map((c) => c.count));
    return { counts, maxCount };
  }, [todayLogs, logs]);

  const filteredLogs = useMemo(() => {
    return logs.filter((log) => {
      if (departmentFilter !== 'ALL' && log.department !== departmentFilter) {
        return false;
      }
      if (statusFilter !== 'ALL' && log.status !== statusFilter) {
        return false;
      }
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          log.employeeName.toLowerCase().includes(q) ||
          log.employeeCode.toLowerCase().includes(q) ||
          log.department.toLowerCase().includes(q) ||
          log.dateKey.includes(q)
        );
      }
      return true;
    });
  }, [logs, departmentFilter, statusFilter, searchQuery]);

  const handleQuickPunch = async (emp: EmployeeRecord) => {
    setBusyEmpId(emp.id);
    try {
      await onManualScan({
        employee: emp,
        method: 'manual_admin',
        confidenceScore: 100,
        mode: 'auto',
        notes: 'Recorded from dashboard roster',
      });
    } finally {
      setBusyEmpId(null);
    }
  };

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-5">
          {[0, 1, 2, 3].map((i) => (
            <div
              key={i}
              className="h-28 bg-white border border-slate-200 rounded-xl p-5 animate-pulse"
            />
          ))}
        </div>
        <div className="h-72 bg-white border border-slate-200 rounded-xl animate-pulse" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Empty / Initial Setup Banner */}
      {employees.length === 0 && (
        <div className="bg-white border border-slate-200 rounded-xl p-7 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-2 max-w-2xl">
            <h2 className="text-lg font-bold text-slate-900">
              Initialize Your Biometric Attendance Workspace
            </h2>
            <p className="text-sm text-slate-600 leading-relaxed">
              Enroll employees with their webcam or photo portraits, or load our
              sample 5-person engineering and operations team with month-to-date
              attendance history to explore real-time analytics and monthly Excel/CSV
              exports immediately.
            </p>
            {seeding && seedProgress && (
              <p className="text-xs font-medium text-blue-700 pt-1">
                {seedProgress}
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <button
              type="button"
              disabled={seeding}
              onClick={() => void onSeedWorkspace()}
              className="flex items-center gap-2 px-4 py-2.5 bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Sparkles className="w-4 h-4" />
              {seeding ? 'Loading Sample Data...' : 'Load Sample Workforce & History'}
            </button>
            <button
              type="button"
              onClick={onNavigateEnroll}
              className="flex items-center gap-2 px-4 py-2.5 bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <UserPlus className="w-4 h-4" />
              Enroll Employee
            </button>
          </div>
        </div>
      )}

      {/* Top 4-Column KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-5">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Present Today</p>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span className="text-3xl font-bold font-mono tabular-nums text-slate-900">
              {kpis.presentCount}
              <span className="text-lg font-normal text-slate-400">
                /{kpis.totalActive}
              </span>
            </span>
            <span className="text-xs font-semibold font-mono tabular-nums text-emerald-700">
              {kpis.attendancePct.toFixed(1)}% rate
            </span>
          </div>
          <p className="mt-2 text-xs text-slate-500">
            {kpis.pendingCount} employees pending arrival
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">On-Time Arrivals</p>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span className="text-3xl font-bold font-mono tabular-nums text-slate-900">
              {kpis.onTimeCount}
            </span>
            <span className="text-xs font-semibold font-mono tabular-nums text-blue-700">
              {kpis.punctualityPct.toFixed(1)}% punctual
            </span>
          </div>
          <p className="mt-2 text-xs text-slate-500">
            Within {meta.lateGraceMinutes}m shift grace window
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Late & Half-Day</p>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span className="text-3xl font-bold font-mono tabular-nums text-slate-900">
              {kpis.lateCount}
            </span>
            <span
              className={`text-xs font-semibold ${
                kpis.lateCount > 0 ? 'text-amber-700' : 'text-emerald-700'
              }`}
            >
              {kpis.lateCount > 0 ? 'Requires review' : 'All nominal'}
            </span>
          </div>
          <p className="mt-2 text-xs text-slate-500">
            Shift baseline {meta.standardShiftStart}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Avg Face Confidence</p>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span className="text-3xl font-bold font-mono tabular-nums text-slate-900">
              {kpis.avgConfidence > 0 ? `${kpis.avgConfidence.toFixed(1)}%` : '—'}
            </span>
            <span className="text-xs font-mono tabular-nums text-slate-600">
              {kpis.biometricScansCount} scans today
            </span>
          </div>
          <p className="mt-2 text-xs text-slate-500">
            Minimum threshold {meta.confidenceThreshold}%
          </p>
        </div>
      </div>

      {/* Shared Attendance Connection Strip */}
      <div className="bg-white border border-slate-200 rounded-xl px-6 py-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-start sm:items-center gap-3.5 min-w-0">
          <div
            className={`w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 ${
              liveSharedLinks.length > 0
                ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                : 'bg-slate-50 border-slate-200 text-slate-500'
            }`}
          >
            <Radio className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="font-semibold text-slate-900">
                Shared Attendance Page
              </span>
              <span
                className={`text-xs font-semibold ${
                  liveSharedLinks.length > 0 ? 'text-emerald-700' : 'text-slate-500'
                }`}
              >
                · {liveSharedLinks.length > 0 ? 'Active' : 'Inactive'}
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5 truncate">
              {liveSharedLinks.length > 0
                ? `${liveSharedLinks.length} shared active link${liveSharedLinks.length > 1 ? 's' : ''} · ${todaySharedPunches.length} remote punch${todaySharedPunches.length === 1 ? '' : 'es'} synced today`
                : 'Activates automatically when at least one attendance link is shared and active.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onNavigateLinks}
            className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Link2 className="w-3.5 h-3.5" />
            Manage Links
          </button>
          <button
            type="button"
            onClick={onNavigateSharedAttendance}
            className={`flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              liveSharedLinks.length > 0
                ? 'bg-slate-900 hover:bg-slate-800 text-white'
                : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
            }`}
          >
            <Radio className="w-3.5 h-3.5" />
            View Shared Attendance
          </button>
        </div>
      </div>

      {/* Real-Time Analytics Split */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Department Breakdown & Hourly Arrival Curve */}
        <div className="xl:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-6">
          <div className="flex items-center justify-between border-b border-slate-100 pb-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Real-Time Department Coverage
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Live presence across enrolled teams for {todayKey}
              </p>
            </div>
            <button
              type="button"
              onClick={onNavigateKiosk}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Camera className="w-3.5 h-3.5" />
              Open Face Kiosk
            </button>
          </div>

          {deptBreakdown.length === 0 ? (
            <p className="text-xs text-slate-500 py-4">
              No department roster available yet.
            </p>
          ) : (
            <div className="space-y-4">
              {deptBreakdown.map((item) => (
                <div key={item.department} className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-800">
                      {item.department}
                    </span>
                    <span className="font-mono tabular-nums text-slate-600">
                      {item.present}/{item.total} present · {item.rate}%
                    </span>
                  </div>
                  <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-blue-700 rounded-full transition-all duration-300"
                      style={{ width: `${item.rate}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Arrival Distribution Chart */}
          <div className="pt-5 border-t border-slate-100 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                Arrival Window Distribution
              </h3>
              <span className="text-xs text-slate-500">
                {todayLogs.length > 0 ? 'Today check-in hours' : 'Historical check-in hours'}
              </span>
            </div>

            <div className="grid grid-cols-6 gap-3 items-end h-32 pt-2">
              {hourlyBuckets.counts.map((b) => {
                const heightPct = Math.max(8, Math.round((b.count / hourlyBuckets.maxCount) * 100));
                return (
                  <div key={b.label} className="flex flex-col items-center gap-2 h-full justify-end">
                    <span className="text-xs font-mono tabular-nums text-slate-600">
                      {b.count}
                    </span>
                    <div className="w-full max-w-[44px] flex-1 flex items-end">
                      <div
                        className="w-full bg-slate-800 rounded-t-md transition-all duration-300"
                        style={{ height: `${heightPct}%` }}
                      />
                    </div>
                    <span className="text-[11px] font-mono tabular-nums text-slate-500">
                      {b.label}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Right: Today's Live Employee Roster */}
        <div className="xl:col-span-5 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Today&apos;s Workforce Roster
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Live check-in status per enrolled employee
              </p>
            </div>
            <span className="text-xs font-mono tabular-nums text-slate-500">
              {activeEmployees.length} active
            </span>
          </div>

          {activeEmployees.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              Enroll employees to track daily check-ins.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 max-h-[420px] overflow-y-auto">
              {activeEmployees.map((emp) => {
                const log = todayLogByEmp.get(emp.id);
                const isCheckedOut = Boolean(log?.checkOutTime);
                const isPresent = Boolean(log);

                return (
                  <div
                    key={emp.id}
                    className="px-6 py-3.5 flex items-center justify-between gap-3 hover:bg-slate-50/80 transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <EmployeeAvatar src={emp.avatarUrl} name={emp.fullName} size="md" />
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900 truncate">
                          {emp.fullName}
                        </p>
                        <p className="text-xs text-slate-500 truncate">
                          {emp.department} · Shift {emp.shiftStart}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      <div className="text-right">
                        {isPresent && log ? (
                          <>
                            <p className="text-xs font-mono tabular-nums font-semibold text-slate-900">
                              {isCheckedOut ? `${log.checkInTime} – ${log.checkOutTime}` : `In ${log.checkInTime}`}
                            </p>
                            <p
                              className={`text-xs font-medium flex items-center justify-end gap-1 mt-0.5 ${
                                isCheckedOut
                                  ? 'text-slate-600'
                                  : log.status === 'late'
                                    ? 'text-amber-700'
                                    : 'text-emerald-700'
                              }`}
                            >
                              {log.status === 'late' ? (
                                <Clock className="w-3 h-3" />
                              ) : (
                                <CheckCircle2 className="w-3 h-3" />
                              )}
                              <span>{getStatusLabel(log.status)}</span>
                            </p>
                          </>
                        ) : (
                          <span className="text-xs text-slate-400 font-medium">
                            Pending
                          </span>
                        )}
                      </div>

                      {!isCheckedOut && (
                        <button
                          type="button"
                          disabled={busyEmpId === emp.id}
                          onClick={() => void handleQuickPunch(emp)}
                          className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
                        >
                          {busyEmpId === emp.id
                            ? '...'
                            : isPresent
                              ? 'Clock Out'
                              : 'Clock In'}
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

      {/* Live Attendance Log Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Recent Attendance Audit Log
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Real-time biometric check-ins and shift durations
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search employee or date..."
                className="pl-8 pr-3 py-1.5 text-xs border border-slate-200 rounded-lg bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 w-48"
              />
            </div>

            <select
              value={departmentFilter}
              onChange={(e) => setDepartmentFilter(e.target.value)}
              className="px-3 py-1.5 text-xs border border-slate-200 rounded-lg bg-white text-slate-700 focus:outline-none focus:border-blue-600"
            >
              <option value="ALL">All Departments</option>
              {DEPARTMENTS.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-3 py-1.5 text-xs border border-slate-200 rounded-lg bg-white text-slate-700 focus:outline-none focus:border-blue-600"
            >
              <option value="ALL">All Statuses</option>
              <option value="on_time">On Time</option>
              <option value="late">Late Arrival</option>
              <option value="checked_out">Checked Out</option>
              <option value="half_day">Half Day</option>
            </select>

            <button
              type="button"
              disabled={filteredLogs.length === 0}
              onClick={() => exportDailyLogsCSV(filteredLogs, todayKey)}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-40 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              CSV
            </button>

            <button
              type="button"
              disabled={filteredLogs.length === 0}
              onClick={() => exportDailyLogsExcel(filteredLogs, todayKey)}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-40 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Excel
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                <th className="py-3 px-6">Date</th>
                <th className="py-3 px-4">Employee</th>
                <th className="py-3 px-4">Department</th>
                <th className="py-3 px-4">Check-In</th>
                <th className="py-3 px-4">Check-Out</th>
                <th className="py-3 px-4 text-right">Duration</th>
                <th className="py-3 px-4">Method & Match</th>
                <th className="py-3 px-6">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {filteredLogs.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-slate-500">
                    No attendance logs match the selected filters.
                  </td>
                </tr>
              ) : (
                filteredLogs.slice(0, 25).map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-3 px-6 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {log.dateKey}
                    </td>
                    <td className="py-3 px-4">
                      <p className="font-semibold text-slate-900">{log.employeeName}</p>
                      <p className="text-[11px] font-mono text-slate-500">{log.employeeCode}</p>
                    </td>
                    <td className="py-3 px-4 text-slate-600 whitespace-nowrap">
                      {log.department}
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-slate-900 whitespace-nowrap">
                      {log.checkInTime || '—'}
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                      {log.checkOutTime || '—'}
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-slate-700 text-right whitespace-nowrap">
                      {log.workMinutes > 0 ? formatDuration(log.workMinutes) : 'Active'}
                    </td>
                    <td className="py-3 px-4 text-slate-600 whitespace-nowrap">
                      {getMethodLabel(log.verificationMethod)} ·{' '}
                      <span className="font-mono tabular-nums">
                        {log.confidenceScore.toFixed(1)}%
                      </span>
                    </td>
                    <td className="py-3 px-6 whitespace-nowrap">
                      <span
                        className={`font-semibold ${
                          log.status === 'late' || log.status === 'half_day'
                            ? 'text-amber-700'
                            : log.status === 'absent'
                              ? 'text-red-700'
                              : log.status === 'checked_out'
                                ? 'text-slate-700'
                                : 'text-emerald-700'
                        }`}
                      >
                        {getStatusLabel(log.status)}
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
