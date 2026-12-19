export const DEPARTMENTS = [
  'Engineering',
  'Product',
  'Operations',
  'Design',
  'People & HR',
  'Finance',
] as const;

export type Department = (typeof DEPARTMENTS)[number];

export type EmployeeStatus = 'active' | 'inactive';

export type AttendanceStatus =
  | 'on_time'
  | 'late'
  | 'half_day'
  | 'absent'
  | 'checked_out';

export type VerificationMethod =
  | 'webcam_face'
  | 'photo_face'
  | 'manual_admin';

export interface EmployeeRecord {
  id: string;
  ownerId: string;
  employeeCode: string;
  fullName: string;
  email: string;
  department: Department;
  jobTitle: string;
  shiftStart: string; // HH:MM
  shiftEnd: string;   // HH:MM
  avatarUrl: string;
  faceDescriptor: number[]; // 128-D vector
  status: EmployeeStatus;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AttendanceLogRecord {
  id: string;
  ownerId: string;
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  department: Department;
  dateKey: string;      // YYYY-MM-DD
  monthKey: string;     // YYYY-MM
  checkInTime: string;  // HH:MM:SS
  checkOutTime: string; // HH:MM:SS or ''
  workMinutes: number;
  status: AttendanceStatus;
  verificationMethod: VerificationMethod;
  confidenceScore: number;
  notes: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface WorkspaceMeta {
  ownerId: string;
  companyName: string;
  standardShiftStart: string;
  standardShiftEnd: string;
  lateGraceMinutes: number;
  confidenceThreshold: number;
  demoSeeded: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface MonthlyEmployeeSummary {
  employee: EmployeeRecord;
  workingDaysElapsed: number;
  presentDays: number;
  onTimeDays: number;
  lateDays: number;
  halfDays: number;
  absentDays: number;
  totalMinutes: number;
  overtimeMinutes: number;
  avgDailyMinutes: number;
  attendanceRate: number;
  punctualityRate: number;
  avgConfidence: number;
  dayStatuses: Record<number, 'P' | 'L' | 'H' | 'A' | 'WE' | '-'>;
}

export interface MonthlyReportSummary {
  monthKey: string;
  monthLabel: string;
  daysInMonth: number;
  workingDaysElapsed: number;
  totalEmployees: number;
  overallAttendanceRate: number;
  overallPunctualityRate: number;
  totalHoursWorked: number;
  totalOvertimeHours: number;
  lateCheckInsCount: number;
  rows: MonthlyEmployeeSummary[];
}

export interface KioskLinkRecord {
  id: string; // 24+ char capability linkToken
  ownerId: string;
  label: string;
  companyName: string;
  active: boolean;
  shared?: boolean;
  allowCheckIn: boolean;
  allowCheckOut: boolean;
  allowEnroll?: boolean;
  confidenceThreshold: number;
  lateGraceMinutes: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface KioskProfileRecord {
  id: string;
  employeeId: string;
  employeeCode: string;
  fullName: string;
  department: Department;
  shiftStart: string;
  shiftEnd: string;
  faceDescriptor: number[];
  status: EmployeeStatus;
  updatedAt?: unknown;
}

export interface KioskPunchRecord {
  id: string;
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  department: Department;
  dateKey: string;
  monthKey: string;
  action: 'check_in' | 'check_out';
  punchTime: string;
  confidenceScore: number;
  verificationMethod: 'webcam_face' | 'photo_face';
  deviceLabel: string;
  notes: string;
  synced: boolean;
  createdAt?: unknown;
}

export interface KioskEnrollmentRecord {
  id: string;
  employeeId: string;
  employeeCode: string;
  fullName: string;
  email: string;
  department: Department;
  jobTitle: string;
  shiftStart: string;
  shiftEnd: string;
  avatarUrl: string;
  faceDescriptor: number[];
  deviceLabel: string;
  synced: boolean;
  createdAt?: unknown;
}

export interface RemotePunchItem extends KioskPunchRecord {
  linkId: string;
  linkLabel: string;
}

export const BLUEPRINT_LIMITS = {
  EMPLOYEE_CODE_REGEX: /^[A-Z0-9-]+$/,
  TIME_HHMM_REGEX: /^([01]\d|2[0-3]):[0-5]\d$/,
  ID_REGEX: /^[a-zA-Z0-9_-]+$/,
  MAX_NAME_LEN: 80,
  MAX_EMAIL_LEN: 120,
  MAX_JOB_LEN: 80,
  MAX_CODE_LEN: 32,
  MAX_NOTES_LEN: 200,
  MAX_AVATAR_LEN: 24000,
} as const;
