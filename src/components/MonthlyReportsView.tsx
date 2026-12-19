import {
  Calendar,
  Download,
  FileSpreadsheet,
  Search,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  buildMonthlyReport,
  formatDuration,
  formatHoursDecimal,
  getMethodLabel,
  getMonthKey,
  getStatusLabel,
} from '../lib/attendanceUtils';
import { exportMonthlyCSV, exportMonthlyExcel } from '../lib/exportReports';
import {
  DEPARTMENTS,
  type AttendanceLogRecord,
  type EmployeeRecord,
  type WorkspaceMeta,
} from '../types/attendance';
import { EmployeeAvatar } from './EmployeeAvatar';

interface MonthlyReportsViewProps {
  employees: EmployeeRecord[];
  logs: AttendanceLogRecord[];
  meta: WorkspaceMeta;
}

export function MonthlyReportsView({
  employees,
  logs,
  meta,
}: MonthlyReportsViewProps) {
  const [selectedMonth, setSelectedMonth] = useState(getMonthKey());
  const [departmentFilter, setDepartmentFilter] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [activeTab, setActiveTab] = useState<'summary' | 'matrix' | 'logs'>('summary');

  const filteredEmployees = useMemo(() => {
    return employees.filter((emp) => {
      if (departmentFilter !== 'ALL' && emp.department !== departmentFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          emp.fullName.toLowerCase().includes(q) ||
          emp.employeeCode.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [employees, departmentFilter, searchQuery]);

  const monthLogs = useMemo(() => {
    const empIds = new Set(filteredEmployees.map((e) => e.id));
    return logs.filter(
      (l) => l.monthKey === selectedMonth && empIds.has(l.employeeId)
    );
  }, [logs, selectedMonth, filteredEmployees]);

  const report = useMemo(
    () => buildMonthlyReport(filteredEmployees, logs, selectedMonth),
    [filteredEmployees, logs, selectedMonth]
  );

  const dayNumbers = useMemo(
    () => Array.from({ length: report.daysInMonth }, (_, i) => i + 1),
    [report.daysInMonth]
  );

  return (
    <div className="space-y-6">
      {/* Report Controls & Export Toolbar */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2 border border-slate-200 rounded-lg px-3 py-1.5 bg-slate-50">
            <Calendar className="w-4 h-4 text-slate-500" />
            <input
              type="month"
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              className="text-xs font-semibold font-mono text-slate-900 bg-transparent focus:outline-none"
            />
          </div>

          <select
            value={departmentFilter}
            onChange={(e) => setDepartmentFilter(e.target.value)}
            className="px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white text-slate-700 focus:outline-none focus:border-blue-600"
          >
            <option value="ALL">All Departments</option>
            {DEPARTMENTS.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter employee..."
              className="pl-8 pr-3 py-2 text-xs border border-slate-200 rounded-lg bg-slate-50 focus:bg-white focus:outline-none focus:border-blue-600 w-44"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={report.rows.length === 0}
            onClick={() => exportMonthlyCSV(report, meta.companyName)}
            className="flex items-center gap-2 px-4 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-40 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>

          <button
            type="button"
            disabled={report.rows.length === 0}
            onClick={() => exportMonthlyExcel(report, monthLogs, meta.companyName)}
            className="flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-40 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Export Excel (.xlsx)
          </button>
        </div>
      </div>

      {/* Monthly Rollup KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-5">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">
            {report.monthLabel} Attendance
          </p>
          <p className="text-3xl font-bold font-mono tabular-nums text-slate-900 mt-2">
            {report.overallAttendanceRate.toFixed(1)}%
          </p>
          <p className="text-xs text-slate-500 mt-2">
            Across {report.workingDaysElapsed} elapsed working days
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Monthly Punctuality</p>
          <p className="text-3xl font-bold font-mono tabular-nums text-slate-900 mt-2">
            {report.overallPunctualityRate.toFixed(1)}%
          </p>
          <p className="text-xs text-slate-500 mt-2">
            {report.lateCheckInsCount} late arrivals logged
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Total Worked Hours</p>
          <p className="text-3xl font-bold font-mono tabular-nums text-slate-900 mt-2">
            {report.totalHoursWorked.toFixed(1)}h
          </p>
          <p className="text-xs text-slate-500 mt-2">
            {report.totalEmployees} active employees included
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Accumulated Overtime</p>
          <p className="text-3xl font-bold font-mono tabular-nums text-slate-900 mt-2">
            {report.totalOvertimeHours.toFixed(1)}h
          </p>
          <p className="text-xs text-slate-500 mt-2">
            Hours beyond scheduled shift end
          </p>
        </div>
      </div>

      {/* Report Tabs + Content */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {(
              [
                ['summary', 'Monthly Summary'],
                ['matrix', 'Daily Attendance Matrix'],
                ['logs', 'Month Punch Logs'],
              ] as const
            ).map(([tabKey, label]) => (
              <button
                key={tabKey}
                type="button"
                onClick={() => setActiveTab(tabKey)}
                className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  activeTab === tabKey
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <span className="text-xs text-slate-500">
            Excel workbook includes all 3 views as separate worksheets
          </span>
        </div>

        {activeTab === 'summary' && (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-6">Employee</th>
                  <th className="py-3 px-4">Department</th>
                  <th className="py-3 px-3 text-right">Present</th>
                  <th className="py-3 px-3 text-right">On Time</th>
                  <th className="py-3 px-3 text-right">Late</th>
                  <th className="py-3 px-3 text-right">Absent</th>
                  <th className="py-3 px-4 text-right">Total Hours</th>
                  <th className="py-3 px-4 text-right">Overtime</th>
                  <th className="py-3 px-4 text-right">Attendance %</th>
                  <th className="py-3 px-6 text-right">Face Match %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {report.rows.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="py-12 text-center text-slate-500">
                      No active employees match the current filter.
                    </td>
                  </tr>
                ) : (
                  report.rows.map((row) => (
                    <tr key={row.employee.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3.5 px-6">
                        <div className="flex items-center gap-3">
                          <EmployeeAvatar
                            src={row.employee.avatarUrl}
                            name={row.employee.fullName}
                            size="sm"
                          />
                          <div>
                            <p className="font-semibold text-slate-900">
                              {row.employee.fullName}
                            </p>
                            <p className="text-[11px] font-mono text-slate-500">
                              {row.employee.employeeCode}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-slate-600 whitespace-nowrap">
                        {row.employee.department}
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                        {row.presentDays}/{row.workingDaysElapsed}
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono tabular-nums text-emerald-700 font-medium">
                        {row.onTimeDays}
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono tabular-nums text-amber-700 font-medium">
                        {row.lateDays}
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono tabular-nums text-red-700 font-medium">
                        {row.absentDays}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-900">
                        {formatHoursDecimal(row.totalMinutes)}h
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-600">
                        {formatHoursDecimal(row.overtimeMinutes)}h
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                        {row.attendanceRate.toFixed(1)}%
                      </td>
                      <td className="py-3.5 px-6 text-right font-mono tabular-nums text-slate-600">
                        {row.avgConfidence > 0 ? `${row.avgConfidence.toFixed(1)}%` : '—'}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {activeTab === 'matrix' && (
          <div className="p-5 space-y-4">
            <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600">
              <span>
                <strong className="font-mono text-emerald-700">P</strong> = On Time
              </span>
              <span>
                <strong className="font-mono text-amber-700">L</strong> = Late
              </span>
              <span>
                <strong className="font-mono text-amber-700">H</strong> = Half Day
              </span>
              <span>
                <strong className="font-mono text-red-700">A</strong> = Absent
              </span>
              <span>
                <strong className="font-mono text-slate-400">WE</strong> = Weekend
              </span>
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-left border-collapse text-[11px]">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-semibold">
                    <th className="py-2.5 px-3 sticky left-0 bg-slate-50 min-w-[160px] border-r border-slate-200">
                      Employee
                    </th>
                    {dayNumbers.map((d) => (
                      <th
                        key={d}
                        className="py-2.5 px-1.5 text-center font-mono tabular-nums min-w-[28px]"
                      >
                        {d}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {report.rows.map((row) => (
                    <tr key={row.employee.id} className="hover:bg-slate-50/70">
                      <td className="py-2 px-3 sticky left-0 bg-white border-r border-slate-200 font-medium text-slate-900 whitespace-nowrap">
                        {row.employee.fullName}
                      </td>
                      {dayNumbers.map((d) => {
                        const code = row.dayStatuses[d] || '-';
                        const cls =
                          code === 'P'
                            ? 'text-emerald-700 font-semibold bg-emerald-50/60'
                            : code === 'L' || code === 'H'
                              ? 'text-amber-700 font-semibold bg-amber-50/60'
                              : code === 'A'
                                ? 'text-red-700 font-semibold bg-red-50/60'
                                : code === 'WE'
                                  ? 'text-slate-400 bg-slate-50'
                                  : 'text-slate-300';
                        return (
                          <td
                            key={d}
                            className={`py-2 px-1.5 text-center font-mono ${cls}`}
                          >
                            {code}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {activeTab === 'logs' && (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-6">Date</th>
                  <th className="py-3 px-4">Employee</th>
                  <th className="py-3 px-4">Check-In</th>
                  <th className="py-3 px-4">Check-Out</th>
                  <th className="py-3 px-4 text-right">Worked</th>
                  <th className="py-3 px-4">Verification</th>
                  <th className="py-3 px-6">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {monthLogs.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-12 text-center text-slate-500">
                      No attendance logs recorded for {report.monthLabel}.
                    </td>
                  </tr>
                ) : (
                  monthLogs.map((l) => (
                    <tr key={l.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-6 font-mono tabular-nums text-slate-600">
                        {l.dateKey}
                      </td>
                      <td className="py-3 px-4 font-semibold text-slate-900">
                        {l.employeeName}{' '}
                        <span className="font-mono font-normal text-slate-500">
                          · {l.employeeCode}
                        </span>
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums text-slate-900">
                        {l.checkInTime || '—'}
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums text-slate-700">
                        {l.checkOutTime || '—'}
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums text-right text-slate-700">
                        {l.workMinutes > 0 ? formatDuration(l.workMinutes) : 'Active'}
                      </td>
                      <td className="py-3 px-4 text-slate-600">
                        {getMethodLabel(l.verificationMethod)} ·{' '}
                        <span className="font-mono tabular-nums">
                          {l.confidenceScore.toFixed(1)}%
                        </span>
                      </td>
                      <td className="py-3 px-6 font-semibold">
                        <span
                          className={
                            l.status === 'late' || l.status === 'half_day'
                              ? 'text-amber-700'
                              : l.status === 'absent'
                                ? 'text-red-700'
                                : l.status === 'checked_out'
                                  ? 'text-slate-700'
                                  : 'text-emerald-700'
                          }
                        >
                          {getStatusLabel(l.status)}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
