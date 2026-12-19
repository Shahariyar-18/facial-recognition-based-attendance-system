import type {
  AttendanceLogRecord,
  AttendanceStatus,
  EmployeeRecord,
  MonthlyEmployeeSummary,
  MonthlyReportSummary,
} from '../types/attendance';

export function getTodayKey(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getMonthKey(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export function formatTimeHMS(date = new Date()): string {
  const h = String(date.getHours()).padStart(2, '0');
  const m = String(date.getMinutes()).padStart(2, '0');
  const s = String(date.getSeconds()).padStart(2, '0');
  return `${h}:${m}:${s}`;
}

export function parseTimeToMinutes(timeStr: string): number {
  if (!timeStr) return 0;
  const parts = timeStr.split(':').map(Number);
  if (parts.length < 2 || Number.isNaN(parts[0]) || Number.isNaN(parts[1])) {
    return 0;
  }
  return parts[0] * 60 + parts[1];
}

export function computeWorkMinutes(checkInTime: string, checkOutTime: string): number {
  if (!checkInTime || !checkOutTime) return 0;
  const start = parseTimeToMinutes(checkInTime);
  const end = parseTimeToMinutes(checkOutTime);
  if (end <= start) return 0;
  return Math.min(1440, end - start);
}

export function formatDuration(minutes: number): string {
  if (!minutes || minutes <= 0) return '0h 00m';
  const hrs = Math.floor(minutes / 60);
  const mins = Math.round(minutes % 60);
  return `${hrs}h ${String(mins).padStart(2, '0')}m`;
}

export function formatHoursDecimal(minutes: number): string {
  return (minutes / 60).toFixed(1);
}

export function computeCheckInStatus(
  checkInTime: string,
  shiftStart: string,
  graceMinutes: number
): AttendanceStatus {
  const checkInMins = parseTimeToMinutes(checkInTime);
  const shiftStartMins = parseTimeToMinutes(shiftStart);
  if (checkInMins > shiftStartMins + graceMinutes + 120) {
    return 'half_day';
  }
  if (checkInMins > shiftStartMins + graceMinutes) {
    return 'late';
  }
  return 'on_time';
}

export function getStatusLabel(status: AttendanceStatus): string {
  switch (status) {
    case 'on_time':
      return 'On Time';
    case 'late':
      return 'Late Arrival';
    case 'half_day':
      return 'Half Day';
    case 'absent':
      return 'Absent';
    case 'checked_out':
      return 'Checked Out';
    default:
      return status;
  }
}

export function getMethodLabel(method: string): string {
  switch (method) {
    case 'webcam_face':
      return 'Live Camera';
    case 'photo_face':
      return 'Photo Scan';
    case 'manual_admin':
      return 'Admin Entry';
    default:
      return method;
  }
}

export function formatMonthLabel(monthKey: string): string {
  const [y, m] = monthKey.split('-').map(Number);
  if (!y || !m) return monthKey;
  const d = new Date(y, m - 1, 1);
  return d.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
}

export function getDaysInMonth(monthKey: string): number {
  const [y, m] = monthKey.split('-').map(Number);
  return new Date(y, m, 0).getDate();
}

export function buildMonthlyReport(
  employees: EmployeeRecord[],
  logs: AttendanceLogRecord[],
  monthKey: string
): MonthlyReportSummary {
  const [year, month] = monthKey.split('-').map(Number);
  const daysInMonth = getDaysInMonth(monthKey);
  const today = new Date();
  const todayKey = getTodayKey(today);
  const currentMonthKey = getMonthKey(today);

  let maxDayToEvaluate = daysInMonth;
  if (monthKey === currentMonthKey) {
    maxDayToEvaluate = today.getDate();
  } else if (monthKey > currentMonthKey) {
    maxDayToEvaluate = 0;
  }

  let workingDaysElapsed = 0;
  const isWeekendMap: Record<number, boolean> = {};
  for (let d = 1; d <= daysInMonth; d++) {
    const dt = new Date(year, month - 1, d);
    const dow = dt.getDay();
    const isWeekend = dow === 0 || dow === 6;
    isWeekendMap[d] = isWeekend;
    if (!isWeekend && d <= maxDayToEvaluate) {
      workingDaysElapsed++;
    }
  }

  const monthLogs = logs.filter((l) => l.monthKey === monthKey);
  const activeEmployees = employees.filter((e) => e.status === 'active');

  const rows: MonthlyEmployeeSummary[] = activeEmployees.map((emp) => {
    const empLogs = monthLogs.filter((l) => l.employeeId === emp.id);
    const logsByDay = new Map<number, AttendanceLogRecord>();
    for (const log of empLogs) {
      const dayNum = Number(log.dateKey.split('-')[2]);
      if (!Number.isNaN(dayNum)) {
        logsByDay.set(dayNum, log);
      }
    }

    const scheduledMinutes = Math.max(
      60,
      parseTimeToMinutes(emp.shiftEnd) - parseTimeToMinutes(emp.shiftStart)
    );

    let presentDays = 0;
    let onTimeDays = 0;
    let lateDays = 0;
    let halfDays = 0;
    let absentDays = 0;
    let totalMinutes = 0;
    let overtimeMinutes = 0;
    let confidenceSum = 0;
    let biometricCount = 0;
    const dayStatuses: Record<number, 'P' | 'L' | 'H' | 'A' | 'WE' | '-'> = {};

    for (let d = 1; d <= daysInMonth; d++) {
      if (isWeekendMap[d]) {
        dayStatuses[d] = 'WE';
        continue;
      }
      if (d > maxDayToEvaluate) {
        dayStatuses[d] = '-';
        continue;
      }

      const log = logsByDay.get(d);
      if (!log || log.status === 'absent') {
        absentDays++;
        dayStatuses[d] = 'A';
        continue;
      }

      presentDays++;
      const mins =
        log.workMinutes > 0
          ? log.workMinutes
          : log.dateKey === todayKey && log.checkInTime && !log.checkOutTime
            ? Math.max(0, parseTimeToMinutes(formatTimeHMS(today)) - parseTimeToMinutes(log.checkInTime))
            : 0;

      totalMinutes += mins;
      if (mins > scheduledMinutes) {
        overtimeMinutes += mins - scheduledMinutes;
      }

      if (log.confidenceScore > 0) {
        confidenceSum += log.confidenceScore;
        biometricCount++;
      }

      // Check arrival punctuality using checkInTime vs shiftStart
      const checkInMins = parseTimeToMinutes(log.checkInTime);
      const shiftStartMins = parseTimeToMinutes(emp.shiftStart);

      if (log.status === 'half_day') {
        halfDays++;
        dayStatuses[d] = 'H';
      } else if (log.status === 'late' || (log.status === 'checked_out' && checkInMins > shiftStartMins + 15)) {
        lateDays++;
        dayStatuses[d] = 'L';
      } else {
        onTimeDays++;
        dayStatuses[d] = 'P';
      }
    }

    const attendanceRate =
      workingDaysElapsed > 0 ? Math.round((presentDays / workingDaysElapsed) * 1000) / 10 : 0;
    const punctualityRate =
      presentDays > 0 ? Math.round((onTimeDays / presentDays) * 1000) / 10 : 0;
    const avgDailyMinutes = presentDays > 0 ? Math.round(totalMinutes / presentDays) : 0;
    const avgConfidence =
      biometricCount > 0 ? Math.round((confidenceSum / biometricCount) * 10) / 10 : 0;

    return {
      employee: emp,
      workingDaysElapsed,
      presentDays,
      onTimeDays,
      lateDays,
      halfDays,
      absentDays,
      totalMinutes,
      overtimeMinutes,
      avgDailyMinutes,
      attendanceRate,
      punctualityRate,
      avgConfidence,
      dayStatuses,
    };
  });

  const totalEmployees = rows.length;
  const totalPossibleDays = totalEmployees * workingDaysElapsed;
  const totalPresent = rows.reduce((s, r) => s + r.presentDays, 0);
  const totalOnTime = rows.reduce((s, r) => s + r.onTimeDays, 0);
  const totalMinutesAll = rows.reduce((s, r) => s + r.totalMinutes, 0);
  const totalOvertimeAll = rows.reduce((s, r) => s + r.overtimeMinutes, 0);
  const lateCheckInsCount = rows.reduce((s, r) => s + r.lateDays, 0);

  return {
    monthKey,
    monthLabel: formatMonthLabel(monthKey),
    daysInMonth,
    workingDaysElapsed,
    totalEmployees,
    overallAttendanceRate:
      totalPossibleDays > 0 ? Math.round((totalPresent / totalPossibleDays) * 1000) / 10 : 0,
    overallPunctualityRate:
      totalPresent > 0 ? Math.round((totalOnTime / totalPresent) * 1000) / 10 : 0,
    totalHoursWorked: Math.round((totalMinutesAll / 60) * 10) / 10,
    totalOvertimeHours: Math.round((totalOvertimeAll / 60) * 10) / 10,
    lateCheckInsCount,
    rows,
  };
}
