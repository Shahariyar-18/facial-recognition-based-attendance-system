# Security Specification — Meridian Attend

## 1. Data Invariants
1. **Authentication & Email Verification**: All reads and writes require `request.auth != null` and `request.auth.token.email_verified == true`.
2. **Ownership & PII Isolation**: Employee records contain PII (`email`, `faceDescriptor`, `avatarUrl`). Only the workspace owner (`resource.data.ownerId == request.auth.uid`) or a verified admin (`isAdmin()`) may `get` or `list` employee or attendance records.
3. **Referential Integrity**: An `attendance_logs` document cannot be created without an existing parent `/employees/{employeeId}` document owned by the same `request.auth.uid` (or admin).
4. **Biometric Descriptor Integrity**: Every `faceDescriptor` must be a list of exactly 128 numeric values (`list.size() == 128`, first item `is number`).
5. **Immutable Audit Fields & Server Timestamps**: `ownerId` and `createdAt` are immutable after creation. `createdAt == request.time` on create; `updatedAt == request.time` on create and update.
6. **Terminal State Locking**: Once an attendance log reaches `status == 'checked_out'` with a non-empty `checkOutTime`, non-admin updates are blocked.
7. **Strict Schema Enforcement**: No shadow/ghost fields allowed (`keys().hasAll(...) && keys().hasOnly(...)` on create; `affectedKeys().hasOnly(...)` on update).

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unauthenticated Employee Read**: `GET /employees/emp_1` without auth -> `PERMISSION_DENIED`.
2. **Unverified Email Write**: `CREATE /employees/emp_1` with `email_verified: false` -> `PERMISSION_DENIED`.
3. **Cross-Tenant Employee Read**: User B attempts `LIST /employees` or `GET /employees/emp_userA` -> `PERMISSION_DENIED`.
4. **Identity Spoofing on Create**: User A attempts `CREATE /employees/emp_2` with `ownerId: "user_B"` -> `PERMISSION_DENIED`.
5. **Shadow / Ghost Field Injection**: User A creates `/employees/emp_2` with extra field `isAdmin: true` -> `PERMISSION_DENIED`.
6. **Malformed Path ID Poisoning**: User A attempts `CREATE /employees/bad$id..hack` -> `PERMISSION_DENIED`.
7. **1MB Resource Exhaustion String**: User A creates `/employees/emp_2` with `fullName` of 5000 chars -> `PERMISSION_DENIED`.
8. **Invalid Biometric Vector Length**: User A creates `/employees/emp_2` with `faceDescriptor: ["not_a_num"]` (size != 128) -> `PERMISSION_DENIED`.
9. **Orphan Attendance Log**: User A creates `/attendance_logs/log_1` referencing nonexistent `employeeId: "ghost_emp"` -> `PERMISSION_DENIED`.
10. **Cross-Tenant Attendance Link**: User B creates `/attendance_logs/log_1` referencing User A's `employeeId` -> `PERMISSION_DENIED`.
11. **Client Timestamp Forgery**: User A creates `/attendance_logs/log_1` with backdated `createdAt` (`createdAt != request.time`) -> `PERMISSION_DENIED`.
12. **Terminal Check-Out Tampering**: Non-admin attempts to alter `checkInTime` or `status` on a `checked_out` attendance log -> `PERMISSION_DENIED`.
