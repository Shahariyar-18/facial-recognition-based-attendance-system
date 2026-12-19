import { useCallback, useEffect, useRef, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { useAuth } from '../context/AuthContext';
import {
  computeCheckInStatus,
  computeWorkMinutes,
  formatTimeHMS,
  getMonthKey,
  getTodayKey,
} from '../lib/attendanceUtils';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { seedSampleWorkforceAndHistory } from '../lib/seedWorkspace';
import type {
  AttendanceLogRecord,
  AttendanceStatus,
  Department,
  EmployeeRecord,
  EmployeeStatus,
  KioskEnrollmentRecord,
  KioskLinkRecord,
  KioskPunchRecord,
  RemotePunchItem,
  VerificationMethod,
  WorkspaceMeta,
} from '../types/attendance';

const DEFAULT_META: Omit<WorkspaceMeta, 'ownerId'> = {
  companyName: 'Meridian Technologies',
  standardShiftStart: '09:00',
  standardShiftEnd: '17:30',
  lateGraceMinutes: 10,
  confidenceThreshold: 62,
  demoSeeded: false,
};

export interface EnrollEmployeeInput {
  employeeCode: string;
  fullName: string;
  email: string;
  department: Department;
  jobTitle: string;
  shiftStart: string;
  shiftEnd: string;
  avatarUrl: string;
  faceDescriptor: number[];
}

export interface ScanRecordResult {
  action: 'checked_in' | 'checked_out' | 'already_completed' | 'no_open_checkin';
  log: AttendanceLogRecord | null;
}

export function useAttendanceData() {
  const { authReady, user } = useAuth();
  const uid = user?.uid ?? null;

  const [employees, setEmployees] = useState<EmployeeRecord[]>([]);
  const [logs, setLogs] = useState<AttendanceLogRecord[]>([]);
  const [kioskLinks, setKioskLinks] = useState<KioskLinkRecord[]>([]);
  const [remotePunches, setRemotePunches] = useState<RemotePunchItem[]>([]);
  const [meta, setMeta] = useState<WorkspaceMeta | null>(null);
  const [loading, setLoading] = useState(true);
  const [seeding, setSeeding] = useState(false);
  const [seedProgress, setSeedProgress] = useState('');
  const [syncError, setSyncError] = useState<string | null>(null);
  const syncingPunchIdsRef = useRef<Set<string>>(new Set());
  const syncingEnrollmentIdsRef = useRef<Set<string>>(new Set());
  const punchesByLinkRef = useRef<Map<string, RemotePunchItem[]>>(new Map());
  const employeesRef = useRef<EmployeeRecord[]>([]);
  const kioskLinksRef = useRef<KioskLinkRecord[]>([]);

  useEffect(() => {
    employeesRef.current = employees;
  }, [employees]);

  useEffect(() => {
    kioskLinksRef.current = kioskLinks;
  }, [kioskLinks]);

  useEffect(() => {
    if (!authReady || !uid) {
      setEmployees([]);
      setLogs([]);
      setKioskLinks([]);
      setRemotePunches([]);
      punchesByLinkRef.current.clear();
      setMeta(null);
      setLoading(false);
      return;
    }

    setLoading(true);
    let empLoaded = false;
    let logsLoaded = false;

    const finishCheck = () => {
      if (empLoaded && logsLoaded) {
        setLoading(false);
      }
    };

    const empQuery = query(
      collection(db, 'employees'),
      where('ownerId', '==', uid),
      limit(150)
    );

    const unsubEmp = onSnapshot(
      empQuery,
      (snapshot) => {
        const list = snapshot.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<EmployeeRecord, 'id'>),
        }));
        list.sort((a, b) => a.employeeCode.localeCompare(b.employeeCode));
        setEmployees(list);
        empLoaded = true;
        finishCheck();
      },
      (err) => {
        setSyncError(err.message);
        empLoaded = true;
        finishCheck();
        handleFirestoreError(err, OperationType.LIST, 'employees');
      }
    );

    const logsQuery = query(
      collection(db, 'attendance_logs'),
      where('ownerId', '==', uid),
      limit(500)
    );

    const unsubLogs = onSnapshot(
      logsQuery,
      (snapshot) => {
        const list = snapshot.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<AttendanceLogRecord, 'id'>),
        }));
        list.sort((a, b) => {
          const dateCmp = b.dateKey.localeCompare(a.dateKey);
          if (dateCmp !== 0) return dateCmp;
          return b.checkInTime.localeCompare(a.checkInTime);
        });
        setLogs(list);
        logsLoaded = true;
        finishCheck();
      },
      (err) => {
        setSyncError(err.message);
        logsLoaded = true;
        finishCheck();
        handleFirestoreError(err, OperationType.LIST, 'attendance_logs');
      }
    );

    const linksQuery = query(
      collection(db, 'kiosk_links'),
      where('ownerId', '==', uid),
      limit(30)
    );

    const unsubLinks = onSnapshot(
      linksQuery,
      (snapshot) => {
        const list = snapshot.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<KioskLinkRecord, 'id'>),
        }));
        list.sort((a, b) => a.label.localeCompare(b.label));
        setKioskLinks(list);
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, 'kiosk_links');
      }
    );

    const metaRef = doc(db, 'workspace_meta', uid);
    void getDoc(metaRef)
      .then((snap) => {
        if (snap.exists()) {
          setMeta(snap.data() as WorkspaceMeta);
        } else {
          setMeta({ ownerId: uid, ...DEFAULT_META });
        }
      })
      .catch((err) => {
        handleFirestoreError(err, OperationType.GET, `workspace_meta/${uid}`);
      });

    return () => {
      unsubEmp();
      unsubLogs();
      unsubLinks();
    };
  }, [authReady, uid]);

  const effectiveMeta: WorkspaceMeta = meta ?? {
    ownerId: uid ?? '',
    ...DEFAULT_META,
  };

  // Listen to remote punches across active/shared links, keep feed fresh, and promote into attendance_logs
  useEffect(() => {
    if (!authReady || !uid || kioskLinks.length === 0) {
      setRemotePunches([]);
      punchesByLinkRef.current.clear();
      return;
    }

    const activeSharedLinks = kioskLinks.filter((l) => l.active && Boolean(l.shared));
    const activeIds = new Set(activeSharedLinks.map((l) => l.id));
    for (const key of Array.from(punchesByLinkRef.current.keys())) {
      if (!activeIds.has(key)) {
        punchesByLinkRef.current.delete(key);
      }
    }

    const rebuildRemotePunches = () => {
      const merged: RemotePunchItem[] = [];
      punchesByLinkRef.current.forEach((items) => {
        merged.push(...items);
      });
      merged.sort((a, b) => {
        const d = b.dateKey.localeCompare(a.dateKey);
        if (d !== 0) return d;
        return b.punchTime.localeCompare(a.punchTime);
      });
      setRemotePunches(merged);
    };

    const promotePunch = async (linkId: string, punch: KioskPunchRecord) => {
      const cacheKey = `${linkId}/${punch.id}`;
      if (syncingPunchIdsRef.current.has(cacheKey)) return;
      syncingPunchIdsRef.current.add(cacheKey);

      const logId = `${punch.employeeId}_${punch.dateKey}`
        .replace(/[^a-zA-Z0-9_-]/g, '_')
        .slice(0, 120);
      const logRef = doc(db, 'attendance_logs', logId);
      const punchRef = doc(db, 'kiosk_links', linkId, 'punches', punch.id);

      try {
        const existingLogSnap = await getDoc(logRef);
        const emp = employeesRef.current.find((e) => e.id === punch.employeeId);

        if (punch.action === 'check_in') {
          if (!existingLogSnap.exists()) {
            const shiftStart = emp?.shiftStart ?? effectiveMeta.standardShiftStart;
            const computedStatus = computeCheckInStatus(
              punch.punchTime,
              shiftStart,
              effectiveMeta.lateGraceMinutes
            );

            await setDoc(logRef, {
              ownerId: uid,
              employeeId: punch.employeeId,
              employeeCode: punch.employeeCode,
              employeeName: punch.employeeName,
              department: punch.department,
              dateKey: punch.dateKey,
              monthKey: punch.monthKey,
              checkInTime: punch.punchTime,
              checkOutTime: '',
              workMinutes: 0,
              status: computedStatus,
              verificationMethod: punch.verificationMethod,
              confidenceScore: punch.confidenceScore,
              notes: punch.notes.slice(0, 200),
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          await updateDoc(punchRef, { synced: true });
        } else if (punch.action === 'check_out') {
          if (existingLogSnap.exists()) {
            const logData = existingLogSnap.data() as AttendanceLogRecord;
            if (logData.status !== 'checked_out') {
              const workMinutes = computeWorkMinutes(logData.checkInTime, punch.punchTime);
              await updateDoc(logRef, {
                checkOutTime: punch.punchTime,
                workMinutes,
                status: 'checked_out' as AttendanceStatus,
                notes: (punch.notes || logData.notes).slice(0, 200),
                updatedAt: serverTimestamp(),
              });
            }
          }
          await updateDoc(punchRef, { synced: true });
        }
      } catch (err) {
        syncingPunchIdsRef.current.delete(cacheKey);
        handleFirestoreError(err, OperationType.WRITE, `kiosk_links/${linkId}/punches/${punch.id}`);
      }
    };

    const promoteEnrollment = async (
      linkId: string,
      enrollment: KioskEnrollmentRecord
    ) => {
      const cacheKey = `${linkId}/${enrollment.id}`;
      if (syncingEnrollmentIdsRef.current.has(cacheKey)) return;
      syncingEnrollmentIdsRef.current.add(cacheKey);

      const empRef = doc(db, 'employees', enrollment.employeeId);
      const enrollRef = doc(db, 'kiosk_links', linkId, 'enrollments', enrollment.id);

      const cleanCode = enrollment.employeeCode
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9-]/g, '')
        .slice(0, 32);
      const safeCode = cleanCode.length >= 2 ? cleanCode : `EMP-${enrollment.employeeId.slice(-4).toUpperCase()}`;
      const cleanName = enrollment.fullName.trim().slice(0, 80);
      const safeName = cleanName.length >= 2 ? cleanName : 'New Employee';
      const rawEmail = enrollment.email.trim();
      const safeEmail = (rawEmail.length >= 5 ? rawEmail : `${safeCode.toLowerCase()}@enrolled.local`).slice(0, 120);
      const rawJob = enrollment.jobTitle.trim();
      const safeJob = (rawJob.length >= 2 ? rawJob : 'Staff Member').slice(0, 80);
      const safeAvatar =
        typeof enrollment.avatarUrl === 'string' && enrollment.avatarUrl.length <= 24000
          ? enrollment.avatarUrl
          : '';
      const safeDescriptor = enrollment.faceDescriptor.slice(0, 128);

      try {
        const existingEmpSnap = await getDoc(empRef);
        if (!existingEmpSnap.exists()) {
          await setDoc(empRef, {
            ownerId: uid,
            employeeCode: safeCode,
            fullName: safeName,
            email: safeEmail,
            department: enrollment.department,
            jobTitle: safeJob,
            shiftStart: enrollment.shiftStart,
            shiftEnd: enrollment.shiftEnd,
            avatarUrl: safeAvatar,
            faceDescriptor: safeDescriptor,
            status: 'active' as EmployeeStatus,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }

        // Ensure non-PII facial profile exists on all owned links so employee can verify immediately
        const allLinks = kioskLinksRef.current;
        await Promise.all(
          allLinks.map(async (targetLink) => {
            const profRef = doc(db, 'kiosk_links', targetLink.id, 'profiles', enrollment.employeeId);
            const profSnap = await getDoc(profRef);
            if (!profSnap.exists()) {
              await setDoc(profRef, {
                employeeId: enrollment.employeeId,
                employeeCode: safeCode,
                fullName: safeName,
                department: enrollment.department,
                shiftStart: enrollment.shiftStart,
                shiftEnd: enrollment.shiftEnd,
                faceDescriptor: safeDescriptor,
                status: 'active' as EmployeeStatus,
                updatedAt: serverTimestamp(),
              });
            }
          })
        );

        await updateDoc(enrollRef, { synced: true });
      } catch (err) {
        syncingEnrollmentIdsRef.current.delete(cacheKey);
        handleFirestoreError(
          err,
          OperationType.WRITE,
          `kiosk_links/${linkId}/enrollments/${enrollment.id}`
        );
      }
    };

    const unsubs: Array<() => void> = [];

    // Always listen for unsynced remote enrollments across ALL owned links
    kioskLinks.forEach((link) => {
      const enrollQ = query(
        collection(db, 'kiosk_links', link.id, 'enrollments'),
        where('synced', '==', false),
        limit(30)
      );
      unsubs.push(
        onSnapshot(
          enrollQ,
          (snapshot) => {
            snapshot.docs.forEach((d) => {
              const enrollment = {
                id: d.id,
                ...(d.data() as Omit<KioskEnrollmentRecord, 'id'>),
              };
              void promoteEnrollment(link.id, enrollment);
            });
          },
          (err) => {
            handleFirestoreError(
              err,
              OperationType.LIST,
              `kiosk_links/${link.id}/enrollments`
            );
          }
        )
      );
    });

    if (activeSharedLinks.length === 0) {
      rebuildRemotePunches();
      return () => {
        unsubs.forEach((u) => u());
      };
    }

    activeSharedLinks.forEach((link) => {
      const punchQ = query(
        collection(db, 'kiosk_links', link.id, 'punches'),
        limit(50)
      );
      unsubs.push(
        onSnapshot(
          punchQ,
          (snapshot) => {
            const items: RemotePunchItem[] = snapshot.docs.map((d) => {
              const punch = {
                id: d.id,
                ...(d.data() as Omit<KioskPunchRecord, 'id'>),
              };
              if (!punch.synced) {
                void promotePunch(link.id, punch);
              }
              return {
                ...punch,
                linkId: link.id,
                linkLabel: link.label,
              };
            });
            punchesByLinkRef.current.set(link.id, items);
            rebuildRemotePunches();
          },
          (err) => {
            handleFirestoreError(err, OperationType.LIST, `kiosk_links/${link.id}/punches`);
          }
        )
      );
    });

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [
    authReady,
    uid,
    kioskLinks,
    effectiveMeta.standardShiftStart,
    effectiveMeta.lateGraceMinutes,
  ]);

  const runSeedWorkspace = useCallback(async () => {
    if (!uid) return;
    setSeeding(true);
    setSeedProgress('Preparing biometric models...');
    try {
      await seedSampleWorkforceAndHistory(uid, (msg) => setSeedProgress(msg));
      const snap = await getDoc(doc(db, 'workspace_meta', uid));
      if (snap.exists()) {
        setMeta(snap.data() as WorkspaceMeta);
      }
    } finally {
      setSeeding(false);
      setSeedProgress('');
    }
  }, [uid]);

  const enrollEmployee = useCallback(
    async (input: EnrollEmployeeInput): Promise<string> => {
      if (!uid) throw new Error('Authentication required');
      const cleanId = `emp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const payload = {
        ownerId: uid,
        employeeCode: input.employeeCode.trim().toUpperCase().slice(0, 32),
        fullName: input.fullName.trim().slice(0, 80),
        email: input.email.trim().slice(0, 120),
        department: input.department,
        jobTitle: input.jobTitle.trim().slice(0, 80),
        shiftStart: input.shiftStart,
        shiftEnd: input.shiftEnd,
        avatarUrl: input.avatarUrl.slice(0, 24000),
        faceDescriptor: input.faceDescriptor.slice(0, 128),
        status: 'active' as EmployeeStatus,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      try {
        await setDoc(doc(db, 'employees', cleanId), payload);
        return cleanId;
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `employees/${cleanId}`);
      }
    },
    [uid]
  );

  const updateEmployee = useCallback(
    async (
      employeeId: string,
      updates: Partial<
        Pick<
          EmployeeRecord,
          | 'employeeCode'
          | 'fullName'
          | 'email'
          | 'department'
          | 'jobTitle'
          | 'shiftStart'
          | 'shiftEnd'
          | 'avatarUrl'
          | 'faceDescriptor'
          | 'status'
        >
      >
    ) => {
      if (!uid) throw new Error('Authentication required');
      try {
        await updateDoc(doc(db, 'employees', employeeId), {
          ...updates,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `employees/${employeeId}`);
      }
    },
    [uid]
  );

  const removeEmployee = useCallback(
    async (employeeId: string) => {
      if (!uid) throw new Error('Authentication required');
      try {
        await deleteDoc(doc(db, 'employees', employeeId));
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `employees/${employeeId}`);
      }
    },
    [uid]
  );

  const recordAttendanceScan = useCallback(
    async ({
      employee,
      method,
      confidenceScore,
      mode = 'auto',
      notes = '',
    }: {
      employee: EmployeeRecord;
      method: VerificationMethod;
      confidenceScore: number;
      mode?: 'auto' | 'check_in' | 'check_out';
      notes?: string;
    }): Promise<ScanRecordResult> => {
      if (!uid) throw new Error('Authentication required');

      const now = new Date();
      const dateKey = getTodayKey(now);
      const monthKey = getMonthKey(now);
      const timeNow = formatTimeHMS(now);

      const existingToday = logs.find(
        (l) => l.employeeId === employee.id && l.dateKey === dateKey
      );

      // Check-out path
      if (existingToday) {
        if (existingToday.checkOutTime || existingToday.status === 'checked_out') {
          return { action: 'already_completed', log: existingToday };
        }
        if (mode === 'check_in') {
          return { action: 'already_completed', log: existingToday };
        }

        const workMinutes = computeWorkMinutes(existingToday.checkInTime, timeNow);
        const optimisticLog: AttendanceLogRecord = {
          ...existingToday,
          checkOutTime: timeNow,
          workMinutes,
          status: 'checked_out',
          notes: notes ? notes.slice(0, 200) : existingToday.notes,
        };

        // Optimistic instant UI update
        const previousLogs = logs;
        setLogs((prev) =>
          prev.map((item) => (item.id === existingToday.id ? optimisticLog : item))
        );

        void updateDoc(doc(db, 'attendance_logs', existingToday.id), {
          checkOutTime: timeNow,
          workMinutes,
          status: 'checked_out' as AttendanceStatus,
          notes: optimisticLog.notes,
          updatedAt: serverTimestamp(),
        }).catch((err) => {
          setLogs(previousLogs);
          handleFirestoreError(
            err,
            OperationType.UPDATE,
            `attendance_logs/${existingToday.id}`
          );
        });

        return {
          action: 'checked_out',
          log: optimisticLog,
        };
      }

      if (mode === 'check_out') {
        return { action: 'no_open_checkin', log: null };
      }

      // Check-in path
      const logId = `${employee.id}_${dateKey}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
      const computedStatus = computeCheckInStatus(
        timeNow,
        employee.shiftStart,
        effectiveMeta.lateGraceMinutes
      );

      const newLog: AttendanceLogRecord = {
        id: logId,
        ownerId: uid,
        employeeId: employee.id,
        employeeCode: employee.employeeCode,
        employeeName: employee.fullName,
        department: employee.department,
        dateKey,
        monthKey,
        checkInTime: timeNow,
        checkOutTime: '',
        workMinutes: 0,
        status: computedStatus,
        verificationMethod: method,
        confidenceScore: Math.round(confidenceScore * 10) / 10,
        notes: notes.slice(0, 200),
      };

      const previousLogs = logs;
      setLogs((prev) => [newLog, ...prev]);

      const { id: _ignoreId, ...firestorePayload } = newLog;
      void setDoc(doc(db, 'attendance_logs', logId), {
        ...firestorePayload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }).catch((err) => {
        setLogs(previousLogs);
        handleFirestoreError(err, OperationType.CREATE, `attendance_logs/${logId}`);
      });

      return {
        action: 'checked_in',
        log: newLog,
      };
    },
    [uid, logs, effectiveMeta.lateGraceMinutes]
  );

  const saveWorkspaceMeta = useCallback(
    async (
      updates: Partial<
        Pick<
          WorkspaceMeta,
          | 'companyName'
          | 'standardShiftStart'
          | 'standardShiftEnd'
          | 'lateGraceMinutes'
          | 'confidenceThreshold'
        >
      >
    ) => {
      if (!uid) throw new Error('Authentication required');
      const next: WorkspaceMeta = {
        ...effectiveMeta,
        ...updates,
        ownerId: uid,
      };
      const metaRef = doc(db, 'workspace_meta', uid);
      try {
        const snap = await getDoc(metaRef);
        if (snap.exists()) {
          await updateDoc(metaRef, {
            ...updates,
            updatedAt: serverTimestamp(),
          });
        } else {
          await setDoc(metaRef, {
            ownerId: uid,
            companyName: next.companyName,
            standardShiftStart: next.standardShiftStart,
            standardShiftEnd: next.standardShiftEnd,
            lateGraceMinutes: next.lateGraceMinutes,
            confidenceThreshold: next.confidenceThreshold,
            demoSeeded: next.demoSeeded,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        setMeta(next);
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `workspace_meta/${uid}`);
      }
    },
    [uid, effectiveMeta]
  );

  const syncKioskLinkProfiles = useCallback(
    async (linkId: string): Promise<number> => {
      if (!uid) throw new Error('Authentication required');
      const activeEmployees = employees.filter(
        (e) => e.status === 'active' && e.faceDescriptor.length === 128
      );
      const activeIds = new Set(activeEmployees.map((e) => e.id));

      try {
        const existingProfilesSnap = await getDocs(
          collection(db, 'kiosk_links', linkId, 'profiles')
        );

        const linkRef = doc(db, 'kiosk_links', linkId);
        const existingLink = kioskLinks.find((l) => l.id === linkId);
        await updateDoc(linkRef, {
          companyName: effectiveMeta.companyName.slice(0, 80),
          confidenceThreshold: effectiveMeta.confidenceThreshold,
          lateGraceMinutes: effectiveMeta.lateGraceMinutes,
          shared: Boolean(existingLink?.shared),
          allowEnroll: Boolean(existingLink?.allowEnroll),
          updatedAt: serverTimestamp(),
        });

        const operations: Array<{
          type: 'set' | 'delete';
          id: string;
          emp?: EmployeeRecord;
        }> = [];

        existingProfilesSnap.docs.forEach((d) => {
          if (!activeIds.has(d.id)) {
            operations.push({ type: 'delete', id: d.id });
          }
        });
        activeEmployees.forEach((emp) => {
          operations.push({ type: 'set', id: emp.id, emp });
        });

        for (let i = 0; i < operations.length; i += 400) {
          const batch = writeBatch(db);
          const chunk = operations.slice(i, i + 400);
          chunk.forEach((op) => {
            const profRef = doc(db, 'kiosk_links', linkId, 'profiles', op.id);
            if (op.type === 'delete') {
              batch.delete(profRef);
            } else if (op.emp) {
              batch.set(profRef, {
                employeeId: op.emp.id,
                employeeCode: op.emp.employeeCode,
                fullName: op.emp.fullName,
                department: op.emp.department,
                shiftStart: op.emp.shiftStart,
                shiftEnd: op.emp.shiftEnd,
                faceDescriptor: op.emp.faceDescriptor.slice(0, 128),
                status: op.emp.status,
                updatedAt: serverTimestamp(),
              });
            }
          });
          await batch.commit();
        }

        return activeEmployees.length;
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `kiosk_links/${linkId}/profiles`);
      }
    },
    [
      uid,
      employees,
      kioskLinks,
      effectiveMeta.companyName,
      effectiveMeta.confidenceThreshold,
      effectiveMeta.lateGraceMinutes,
    ]
  );

  const createKioskLink = useCallback(
    async (params: {
      label: string;
      allowCheckIn: boolean;
      allowCheckOut: boolean;
      allowEnroll?: boolean;
      shareImmediately?: boolean;
    }): Promise<string> => {
      if (!uid) throw new Error('Authentication required');

      const bytes = new Uint8Array(16);
      crypto.getRandomValues(bytes);
      const tokenHex = Array.from(bytes)
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
      const linkToken = `kiosk_${tokenHex}`;

      try {
        await setDoc(doc(db, 'kiosk_links', linkToken), {
          ownerId: uid,
          label: params.label.trim().slice(0, 80),
          companyName: effectiveMeta.companyName.slice(0, 80),
          active: true,
          shared: Boolean(params.shareImmediately),
          allowCheckIn: params.allowCheckIn,
          allowCheckOut: params.allowCheckOut,
          allowEnroll: Boolean(params.allowEnroll),
          confidenceThreshold: effectiveMeta.confidenceThreshold,
          lateGraceMinutes: effectiveMeta.lateGraceMinutes,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        await syncKioskLinkProfiles(linkToken);
        return linkToken;
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `kiosk_links/${linkToken}`);
      }
    },
    [
      uid,
      effectiveMeta.companyName,
      effectiveMeta.confidenceThreshold,
      effectiveMeta.lateGraceMinutes,
      syncKioskLinkProfiles,
    ]
  );

  const toggleKioskLinkActive = useCallback(
    async (linkId: string, active: boolean) => {
      if (!uid) throw new Error('Authentication required');
      const existingLink = kioskLinks.find((l) => l.id === linkId);
      try {
        await updateDoc(doc(db, 'kiosk_links', linkId), {
          active,
          shared: Boolean(existingLink?.shared),
          allowEnroll: Boolean(existingLink?.allowEnroll),
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `kiosk_links/${linkId}`);
      }
    },
    [uid, kioskLinks]
  );

  const toggleKioskLinkShared = useCallback(
    async (linkId: string, shared: boolean) => {
      if (!uid) throw new Error('Authentication required');
      const existingLink = kioskLinks.find((l) => l.id === linkId);
      try {
        await updateDoc(doc(db, 'kiosk_links', linkId), {
          shared,
          allowEnroll: Boolean(existingLink?.allowEnroll),
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `kiosk_links/${linkId}`);
      }
    },
    [uid, kioskLinks]
  );

  const toggleKioskLinkEnroll = useCallback(
    async (linkId: string, allowEnroll: boolean) => {
      if (!uid) throw new Error('Authentication required');
      const existingLink = kioskLinks.find((l) => l.id === linkId);
      try {
        await updateDoc(doc(db, 'kiosk_links', linkId), {
          allowEnroll,
          shared: Boolean(existingLink?.shared),
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `kiosk_links/${linkId}`);
      }
    },
    [uid, kioskLinks]
  );

  const deleteKioskLink = useCallback(
    async (linkId: string) => {
      if (!uid) throw new Error('Authentication required');
      try {
        const [profilesSnap, punchesSnap, enrollmentsSnap] = await Promise.all([
          getDocs(collection(db, 'kiosk_links', linkId, 'profiles')),
          getDocs(collection(db, 'kiosk_links', linkId, 'punches')),
          getDocs(collection(db, 'kiosk_links', linkId, 'enrollments')),
        ]);

        const refs = [
          ...profilesSnap.docs.map((d) => d.ref),
          ...punchesSnap.docs.map((d) => d.ref),
          ...enrollmentsSnap.docs.map((d) => d.ref),
        ];

        for (let i = 0; i < refs.length; i += 400) {
          const batch = writeBatch(db);
          refs.slice(i, i + 400).forEach((r) => batch.delete(r));
          await batch.commit();
        }

        await deleteDoc(doc(db, 'kiosk_links', linkId));
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `kiosk_links/${linkId}`);
      }
    },
    [uid]
  );

  return {
    employees,
    logs,
    kioskLinks,
    remotePunches,
    meta: effectiveMeta,
    loading,
    seeding,
    seedProgress,
    syncError,
    runSeedWorkspace,
    enrollEmployee,
    updateEmployee,
    removeEmployee,
    recordAttendanceScan,
    saveWorkspaceMeta,
    createKioskLink,
    toggleKioskLinkActive,
    toggleKioskLinkShared,
    toggleKioskLinkEnroll,
    syncKioskLinkProfiles,
    deleteKioskLink,
  };
}
