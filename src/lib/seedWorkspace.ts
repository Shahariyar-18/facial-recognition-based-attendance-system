import { doc, serverTimestamp, writeBatch } from 'firebase/firestore';
import type { Department } from '../types/attendance';
import { computeWorkMinutes, getMonthKey, getTodayKey } from './attendanceUtils';
import { extractDescriptorFromImageUrl } from './faceEngine';
import { db, handleFirestoreError, OperationType } from './firebase';

interface SampleEmployeeDef {
  id: string;
  employeeCode: string;
  fullName: string;
  email: string;
  department: Department;
  jobTitle: string;
  shiftStart: string;
  shiftEnd: string;
  avatarUrl: string;
}

export const SAMPLE_EMPLOYEES: SampleEmployeeDef[] = [
  {
    id: 'emp_elena_rostova',
    employeeCode: 'EMP-1001',
    fullName: 'Elena Rostova',
    email: 'elena.rostova@meridian.corp',
    department: 'Engineering',
    jobTitle: 'Principal Systems Architect',
    shiftStart: '09:00',
    shiftEnd: '17:30',
    avatarUrl: '/src/assets/images/employee_elena_rostova_1797335802744.jpg',
  },
  {
    id: 'emp_marcus_chen',
    employeeCode: 'EMP-1002',
    fullName: 'Marcus Chen',
    email: 'marcus.chen@meridian.corp',
    department: 'Product',
    jobTitle: 'Senior Product Manager',
    shiftStart: '09:00',
    shiftEnd: '17:30',
    avatarUrl: '/src/assets/images/employee_marcus_chen_1797335803648.jpg',
  },
  {
    id: 'emp_priya_nair',
    employeeCode: 'EMP-1003',
    fullName: 'Priya Nair',
    email: 'priya.nair@meridian.corp',
    department: 'Design',
    jobTitle: 'Staff Product Designer',
    shiftStart: '09:30',
    shiftEnd: '18:00',
    avatarUrl: '/src/assets/images/employee_priya_nair_1797335802154.jpg',
  },
  {
    id: 'emp_david_okafor',
    employeeCode: 'EMP-1004',
    fullName: 'David Okafor',
    email: 'david.okafor@meridian.corp',
    department: 'Operations',
    jobTitle: 'Director of Operations',
    shiftStart: '08:30',
    shiftEnd: '17:00',
    avatarUrl: '/src/assets/images/employee_david_okafor_1797335803544.jpg',
  },
  {
    id: 'emp_sofia_alvarez',
    employeeCode: 'EMP-1005',
    fullName: 'Sofia Alvarez',
    email: 'sofia.alvarez@meridian.corp',
    department: 'People & HR',
    jobTitle: 'Head of People Operations',
    shiftStart: '09:00',
    shiftEnd: '17:30',
    avatarUrl: '/src/assets/images/employee_sofia_alvarez_1797335803876.jpg',
  },
];

function deterministicFallbackDescriptor(seedIdx: number): number[] {
  const vec: number[] = [];
  for (let i = 0; i < 128; i++) {
    vec.push(Number((Math.sin((seedIdx + 1) * (i + 3.17)) * 0.14).toFixed(6)));
  }
  return vec;
}

export async function seedSampleWorkforceAndHistory(
  ownerId: string,
  onProgress?: (msg: string) => void
): Promise<void> {
  onProgress?.('Extracting 128-D facial biometric vectors from studio portraits...');

  const descriptors = await Promise.all(
    SAMPLE_EMPLOYEES.map(async (emp, idx) => {
      try {
        const extracted = await extractDescriptorFromImageUrl(emp.avatarUrl);
        return extracted && extracted.length === 128
          ? extracted
          : deterministicFallbackDescriptor(idx);
      } catch {
        return deterministicFallbackDescriptor(idx);
      }
    })
  );

  onProgress?.('Saving enrolled employee directory to Firestore...');

  // Commit 1: Employees + WorkspaceMeta (must exist before attendance_logs exist() rule check)
  try {
    const batch1 = writeBatch(db);
    SAMPLE_EMPLOYEES.forEach((emp, idx) => {
      const docId = `${ownerId.slice(0, 8)}_${emp.id}`;
      batch1.set(doc(db, 'employees', docId), {
        ownerId,
        employeeCode: emp.employeeCode,
        fullName: emp.fullName,
        email: emp.email,
        department: emp.department,
        jobTitle: emp.jobTitle,
        shiftStart: emp.shiftStart,
        shiftEnd: emp.shiftEnd,
        avatarUrl: emp.avatarUrl,
        faceDescriptor: descriptors[idx],
        status: 'active',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });

    batch1.set(doc(db, 'workspace_meta', ownerId), {
      ownerId,
      companyName: 'Meridian Technologies',
      standardShiftStart: '09:00',
      standardShiftEnd: '17:30',
      lateGraceMinutes: 10,
      confidenceThreshold: 62,
      demoSeeded: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await batch1.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'employees');
  }

  onProgress?.('Generating month-to-date biometric attendance history...');

  // Commit 2: Attendance logs for working days of current month up to today
  const today = new Date();
  const year = today.getFullYear();
  const month = today.getMonth();
  const todayDate = today.getDate();
  const todayKey = getTodayKey(today);
  const monthKey = getMonthKey(today);

  const workdays: string[] = [];
  for (let d = 1; d <= todayDate; d++) {
    const dt = new Date(year, month, d);
    const dow = dt.getDay();
    if (dow !== 0 && dow !== 6) {
      workdays.push(getTodayKey(dt));
    }
  }

  // Keep up to last 9 working days so seed stays crisp and under quota
  const targetDays = workdays.slice(-9);

  try {
    const batch2 = writeBatch(db);

    targetDays.forEach((dateKey, dayIdx) => {
      SAMPLE_EMPLOYEES.forEach((emp, empIdx) => {
        const empDocId = `${ownerId.slice(0, 8)}_${emp.id}`;
        const logDocId = `${ownerId.slice(0, 8)}_${emp.id}_${dateKey}`;
        const isToday = dateKey === todayKey;

        // Realistic variation: occasional late arrival or absence
        if (!isToday && (dayIdx + empIdx) % 13 === 7) {
          return; // absent on this day
        }

        // On today, leave Priya Nair not yet checked in so user can test live kiosk check-in with her!
        if (isToday && emp.id === 'emp_priya_nair') {
          return;
        }

        const isLate = (dayIdx * 3 + empIdx) % 7 === 2;
        const [sh, sm] = emp.shiftStart.split(':').map(Number);
        const offsetMins = isLate ? 18 + ((dayIdx + empIdx) % 24) : -((empIdx * 3 + dayIdx) % 11);
        const totalInMins = sh * 60 + sm + offsetMins;
        const inH = String(Math.floor(totalInMins / 60)).padStart(2, '0');
        const inM = String(totalInMins % 60).padStart(2, '0');
        const inS = String((dayIdx * 17 + empIdx * 11) % 59).padStart(2, '0');
        const checkInTime = `${inH}:${inM}:${inS}`;

        let checkOutTime = '';
        let workMinutes = 0;
        let status: 'on_time' | 'late' | 'checked_out' = isLate ? 'late' : 'on_time';

        if (!isToday) {
          const [eh, em] = emp.shiftEnd.split(':').map(Number);
          const outOffset = (dayIdx + empIdx * 2) % 28;
          const totalOutMins = eh * 60 + em + outOffset;
          const outH = String(Math.floor(totalOutMins / 60)).padStart(2, '0');
          const outM = String(totalOutMins % 60).padStart(2, '0');
          const outS = String((dayIdx * 13 + empIdx * 7) % 59).padStart(2, '0');
          checkOutTime = `${outH}:${outM}:${outS}`;
          workMinutes = computeWorkMinutes(checkInTime, checkOutTime);
          status = 'checked_out';
        } else if (emp.id === 'emp_david_okafor') {
          // One employee already checked out early/completed today for variety
          checkOutTime = '16:45:10';
          workMinutes = computeWorkMinutes(checkInTime, checkOutTime);
          status = 'checked_out';
        }

        const confidenceScore = Number((92.4 + ((empIdx * 1.3 + dayIdx * 0.4) % 6.2)).toFixed(1));

        batch2.set(doc(db, 'attendance_logs', logDocId), {
          ownerId,
          employeeId: empDocId,
          employeeCode: emp.employeeCode,
          employeeName: emp.fullName,
          department: emp.department,
          dateKey,
          monthKey,
          checkInTime,
          checkOutTime,
          workMinutes,
          status,
          verificationMethod: (dayIdx + empIdx) % 5 === 0 ? 'photo_face' : 'webcam_face',
          confidenceScore,
          notes: isLate ? 'Traffic delay noted at kiosk' : '',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      });
    });

    await batch2.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'attendance_logs');
  }
}
