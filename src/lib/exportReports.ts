import * as XLSX from 'xlsx';
import type {
  AttendanceLogRecord,
  MonthlyReportSummary,
} from '../types/attendance';
import {
  formatDuration,
  formatHoursDecimal,
  getMethodLabel,
  getStatusLabel,
} from './attendanceUtils';

function escapeCsvCell(value: string | number): string {
  const str = String(value ?? '');
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportMonthlyCSV(report: MonthlyReportSummary, companyName: string) {
  const headers = [
    'Company',
    'Report Month',
    'Employee Code',
    'Full Name',
    'Department',
    'Role',
    'Shift Schedule',
    'Working Days Elapsed',
    'Present Days',
    'On-Time Days',
    'Late Days',
    'Half Days',
    'Absent Days',
    'Total Hours',
    'Overtime Hours',
    'Avg Daily Hours',
    'Attendance Rate (%)',
    'Punctuality Rate (%)',
    'Avg Face Match (%)',
  ];

  const rows = report.rows.map((r) => [
    companyName,
    report.monthLabel,
    r.employee.employeeCode,
    r.employee.fullName,
    r.employee.department,
    r.employee.jobTitle,
    `${r.employee.shiftStart}-${r.employee.shiftEnd}`,
    r.workingDaysElapsed,
    r.presentDays,
    r.onTimeDays,
    r.lateDays,
    r.halfDays,
    r.absentDays,
    formatHoursDecimal(r.totalMinutes),
    formatHoursDecimal(r.overtimeMinutes),
    formatHoursDecimal(r.avgDailyMinutes),
    r.attendanceRate.toFixed(1),
    r.punctualityRate.toFixed(1),
    r.avgConfidence.toFixed(1),
  ]);

  const csvContent =
    '\uFEFF' +
    [headers, ...rows]
      .map((row) => row.map(escapeCsvCell).join(','))
      .join('\r\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  triggerDownload(blob, `meridian-monthly-report-${report.monthKey}.csv`);
}

export function exportDailyLogsCSV(logs: AttendanceLogRecord[], label: string) {
  const headers = [
    'Date',
    'Employee Code',
    'Employee Name',
    'Department',
    'Check-In Time',
    'Check-Out Time',
    'Duration',
    'Status',
    'Verification Method',
    'Confidence (%)',
    'Notes',
  ];

  const rows = logs.map((log) => [
    log.dateKey,
    log.employeeCode,
    log.employeeName,
    log.department,
    log.checkInTime || '-',
    log.checkOutTime || '-',
    formatDuration(log.workMinutes),
    getStatusLabel(log.status),
    getMethodLabel(log.verificationMethod),
    log.confidenceScore > 0 ? log.confidenceScore.toFixed(1) : '-',
    log.notes || '',
  ]);

  const csvContent =
    '\uFEFF' +
    [headers, ...rows]
      .map((row) => row.map(escapeCsvCell).join(','))
      .join('\r\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  triggerDownload(blob, `meridian-attendance-logs-${label}.csv`);
}

export function exportMonthlyExcel(
  report: MonthlyReportSummary,
  monthLogs: AttendanceLogRecord[],
  companyName: string
) {
  const wb = XLSX.utils.book_new();

  // Sheet 1: Monthly Summary
  const summaryRows: Array<Array<string | number>> = [
    [`${companyName} — Automated Monthly Attendance Report`],
    [`Period: ${report.monthLabel}`, `Generated: ${new Date().toLocaleString()}`],
    [
      `Overall Attendance: ${report.overallAttendanceRate}%`,
      `Punctuality: ${report.overallPunctualityRate}%`,
      `Total Hours: ${report.totalHoursWorked}h`,
      `Overtime: ${report.totalOvertimeHours}h`,
    ],
    [],
    [
      'Employee Code',
      'Full Name',
      'Department',
      'Job Title',
      'Shift',
      'Working Days',
      'Present',
      'On Time',
      'Late',
      'Half Day',
      'Absent',
      'Total Hours',
      'Overtime Hours',
      'Avg Daily Hours',
      'Attendance %',
      'Punctuality %',
      'Avg Biometric Match %',
    ],
    ...report.rows.map((r) => [
      r.employee.employeeCode,
      r.employee.fullName,
      r.employee.department,
      r.employee.jobTitle,
      `${r.employee.shiftStart}-${r.employee.shiftEnd}`,
      r.workingDaysElapsed,
      r.presentDays,
      r.onTimeDays,
      r.lateDays,
      r.halfDays,
      r.absentDays,
      Number(formatHoursDecimal(r.totalMinutes)),
      Number(formatHoursDecimal(r.overtimeMinutes)),
      Number(formatHoursDecimal(r.avgDailyMinutes)),
      r.attendanceRate,
      r.punctualityRate,
      r.avgConfidence,
    ]),
  ];

  const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows);
  wsSummary['!cols'] = [
    { wch: 14 },
    { wch: 22 },
    { wch: 16 },
    { wch: 22 },
    { wch: 13 },
    { wch: 12 },
    { wch: 9 },
    { wch: 9 },
    { wch: 8 },
    { wch: 10 },
    { wch: 8 },
    { wch: 12 },
    { wch: 14 },
    { wch: 15 },
    { wch: 13 },
    { wch: 14 },
    { wch: 20 },
  ];
  XLSX.utils.book_append_sheet(wb, wsSummary, 'Monthly Summary');

  // Sheet 2: Daily Matrix (Days 1..daysInMonth)
  const dayNumbers = Array.from({ length: report.daysInMonth }, (_, i) => i + 1);
  const matrixRows: Array<Array<string | number>> = [
    [`Daily Attendance Matrix — ${report.monthLabel}`],
    ['Legend: P = On Time, L = Late, H = Half Day, A = Absent, WE = Weekend, - = Upcoming'],
    [],
    ['Code', 'Employee Name', 'Department', ...dayNumbers.map((d) => String(d))],
    ...report.rows.map((r) => [
      r.employee.employeeCode,
      r.employee.fullName,
      r.employee.department,
      ...dayNumbers.map((d) => r.dayStatuses[d] || '-'),
    ]),
  ];
  const wsMatrix = XLSX.utils.aoa_to_sheet(matrixRows);
  wsMatrix['!cols'] = [
    { wch: 12 },
    { wch: 22 },
    { wch: 15 },
    ...dayNumbers.map(() => ({ wch: 4 })),
  ];
  XLSX.utils.book_append_sheet(wb, wsMatrix, 'Daily Matrix');

  // Sheet 3: Biometric Punch Logs
  const logRows: Array<Array<string | number>> = [
    ['Date', 'Code', 'Employee Name', 'Department', 'Check-In', 'Check-Out', 'Worked Minutes', 'Status', 'Method', 'Confidence %', 'Notes'],
    ...monthLogs.map((l) => [
      l.dateKey,
      l.employeeCode,
      l.employeeName,
      l.department,
      l.checkInTime || '-',
      l.checkOutTime || '-',
      l.workMinutes,
      getStatusLabel(l.status),
      getMethodLabel(l.verificationMethod),
      l.confidenceScore,
      l.notes || '',
    ]),
  ];
  const wsLogs = XLSX.utils.aoa_to_sheet(logRows);
  wsLogs['!cols'] = [
    { wch: 12 },
    { wch: 12 },
    { wch: 22 },
    { wch: 15 },
    { wch: 11 },
    { wch: 11 },
    { wch: 15 },
    { wch: 14 },
    { wch: 14 },
    { wch: 13 },
    { wch: 28 },
  ];
  XLSX.utils.book_append_sheet(wb, wsLogs, 'Punch Audit Logs');

  XLSX.writeFile(wb, `meridian-monthly-report-${report.monthKey}.xlsx`);
}

export function exportDailyLogsExcel(logs: AttendanceLogRecord[], label: string) {
  const wb = XLSX.utils.book_new();
  const rows = logs.map((log) => ({
    Date: log.dateKey,
    'Employee Code': log.employeeCode,
    'Employee Name': log.employeeName,
    Department: log.department,
    'Check-In': log.checkInTime || '-',
    'Check-Out': log.checkOutTime || '-',
    'Worked Duration': formatDuration(log.workMinutes),
    'Worked Minutes': log.workMinutes,
    Status: getStatusLabel(log.status),
    Method: getMethodLabel(log.verificationMethod),
    'Confidence (%)': log.confidenceScore,
    Notes: log.notes || '',
  }));

  const ws = XLSX.utils.json_to_sheet(rows);
  ws['!cols'] = [
    { wch: 12 },
    { wch: 14 },
    { wch: 22 },
    { wch: 16 },
    { wch: 11 },
    { wch: 11 },
    { wch: 15 },
    { wch: 14 },
    { wch: 14 },
    { wch: 14 },
    { wch: 14 },
    { wch: 28 },
  ];
  XLSX.utils.book_append_sheet(wb, ws, 'Attendance Logs');
  XLSX.writeFile(wb, `meridian-attendance-logs-${label}.xlsx`);
}
