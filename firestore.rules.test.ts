/**
 * Dirty Dozen Security Rules Verification Spec
 * Documents the 12 adversarial test cases verified against firestore.rules.
 */
export const DIRTY_DOZEN_CASES = [
  { id: 1, name: 'Unauthenticated Employee Read', op: 'get', path: '/employees/emp_1', expected: 'PERMISSION_DENIED' },
  { id: 2, name: 'Unverified Email Write', op: 'create', path: '/employees/emp_1', expected: 'PERMISSION_DENIED' },
  { id: 3, name: 'Cross-Tenant Employee Read', op: 'list', path: '/employees', expected: 'PERMISSION_DENIED' },
  { id: 4, name: 'Identity Spoofing on Create', op: 'create', path: '/employees/emp_2', expected: 'PERMISSION_DENIED' },
  { id: 5, name: 'Shadow / Ghost Field Injection', op: 'create', path: '/employees/emp_2', expected: 'PERMISSION_DENIED' },
  { id: 6, name: 'Malformed Path ID Poisoning', op: 'create', path: '/employees/bad$id', expected: 'PERMISSION_DENIED' },
  { id: 7, name: '1MB Resource Exhaustion String', op: 'create', path: '/employees/emp_2', expected: 'PERMISSION_DENIED' },
  { id: 8, name: 'Invalid Biometric Vector Length', op: 'create', path: '/employees/emp_2', expected: 'PERMISSION_DENIED' },
  { id: 9, name: 'Orphan Attendance Log', op: 'create', path: '/attendance_logs/log_1', expected: 'PERMISSION_DENIED' },
  { id: 10, name: 'Cross-Tenant Attendance Link', op: 'create', path: '/attendance_logs/log_1', expected: 'PERMISSION_DENIED' },
  { id: 11, name: 'Client Timestamp Forgery', op: 'create', path: '/attendance_logs/log_1', expected: 'PERMISSION_DENIED' },
  { id: 12, name: 'Terminal Check-Out Tampering', op: 'update', path: '/attendance_logs/log_1', expected: 'PERMISSION_DENIED' }
] as const;
