import {
  AlertCircle,
  Camera,
  CheckCircle2,
  FlipHorizontal2,
  Lock,
  RotateCcw,
  ScanFace,
  ShieldCheck,
  SwitchCamera,
  Upload,
  UserCheck,
  UserPlus,
  Video,
  VideoOff,
} from 'lucide-react';
import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  formatTimeHMS,
  getMonthKey,
  getTodayKey,
} from '../lib/attendanceUtils';
import {
  averageDescriptors,
  boxIoU,
  createCompactThumbnail,
  detectSingleFaceWithDescriptor,
  detectVideoFaceFrame,
  drawDetectionOverlay,
  ensureFaceModelsLoaded,
  EyeIrisLivenessTracker,
  findBestEmployeeMatch,
  type FaceMatchOutcome,
  type IrisTelemetry,
} from '../lib/faceEngine';
import { db } from '../lib/firebase';
import {
  BLUEPRINT_LIMITS,
  DEPARTMENTS,
  type Department,
  type EmployeeRecord,
  type KioskLinkRecord,
  type KioskProfileRecord,
} from '../types/attendance';

interface RemoteKioskPageProps {
  linkToken: string;
}

export function RemoteKioskPage({ linkToken }: RemoteKioskPageProps) {
  const [linkConfig, setLinkConfig] = useState<KioskLinkRecord | null>(null);
  const [profiles, setProfiles] = useState<KioskProfileRecord[]>([]);
  const [loadingConfig, setLoadingConfig] = useState(true);
  const [configError, setConfigError] = useState<string | null>(null);
  const [retrySeed, setRetrySeed] = useState(0);

  const [modelsReady, setModelsReady] = useState(false);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);

  const [videoDevices, setVideoDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [mirrored, setMirrored] = useState(true);
  const [videoDims, setVideoDims] = useState<{ w: number; h: number }>({ w: 16, h: 10 });

  const [faceDetected, setFaceDetected] = useState(false);
  const [currentMatch, setCurrentMatch] = useState<FaceMatchOutcome | null>(null);
  const [irisTelemetry, setIrisTelemetry] = useState<IrisTelemetry | null>(null);
  const [punchState, setPunchState] = useState<{
    checkedIn: boolean;
    checkedOut: boolean;
  }>({ checkedIn: false, checkedOut: false });

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<{
    name: string;
    code: string;
    action: 'check_in' | 'check_out';
    time: string;
    confidence: number;
  } | null>(null);

  // Privacy-safe remote employee enrollment state (when linkConfig.allowEnroll === true)
  const [terminalMode, setTerminalMode] = useState<'verify' | 'enroll'>('verify');
  const [enrollName, setEnrollName] = useState('');
  const [enrollCode, setEnrollCode] = useState(
    () => `EMP-${Math.floor(1000 + Math.random() * 9000)}`
  );
  const [enrollDept, setEnrollDept] = useState<Department>('Engineering');
  const [enrollShiftStart, setEnrollShiftStart] = useState('09:00');
  const [enrollShiftEnd, setEnrollShiftEnd] = useState('17:30');
  const [enrollEmail, setEnrollEmail] = useState('');
  const [enrollJobTitle, setEnrollJobTitle] = useState('');
  const [enrollDescriptor, setEnrollDescriptor] = useState<number[] | null>(null);
  const [enrollAvatarUrl, setEnrollAvatarUrl] = useState('');
  const [enrollScore, setEnrollScore] = useState<number | null>(null);
  const [enrollBusy, setEnrollBusy] = useState(false);
  const [enrollSaving, setEnrollSaving] = useState(false);
  const [enrollError, setEnrollError] = useState<string | null>(null);
  const [enrollReceipt, setEnrollReceipt] = useState<{
    name: string;
    code: string;
  } | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const descriptorBufferRef = useRef<number[][]>([]);
  const livenessTrackerRef = useRef(new EyeIrisLivenessTracker());
  const missedFramesRef = useRef(0);
  const lastBoxRef = useRef<{ x: number; y: number; width: number; height: number } | null>(null);
  const lastDescriptorTimeRef = useRef(0);
  const lastMatchRef = useRef<FaceMatchOutcome | null>(null);
  const lastUiSyncRef = useRef(0);
  const lastDiscreteKeyRef = useRef('');
  const checkedEmpStatusRef = useRef<string | null>(null);

  // Real-time subscription to kiosk link status: ONLY active when BOTH active === true AND shared === true
  useEffect(() => {
    let activeMount = true;
    let profilesUnsub: (() => void) | null = null;
    setLoadingConfig(true);
    setConfigError(null);

    const stopProfilesListener = () => {
      if (profilesUnsub) {
        profilesUnsub();
        profilesUnsub = null;
      }
    };

    const deactivatePage = (message: string) => {
      if (!activeMount) return;
      stopProfilesListener();
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
      if (videoRef.current) {
        videoRef.current.srcObject = null;
      }
      setCameraActive(false);
      setFaceDetected(false);
      setLinkConfig(null);
      setProfiles([]);
      setConfigError(message);
      setLoadingConfig(false);
    };

    const unsub = onSnapshot(
      doc(db, 'kiosk_links', linkToken),
      (linkSnap) => {
        if (!activeMount) return;
        if (!linkSnap.exists()) {
          deactivatePage('This shared attendance link is invalid or has been revoked.');
          return;
        }
        const cfg = {
          id: linkSnap.id,
          ...(linkSnap.data() as Omit<KioskLinkRecord, 'id'>),
        };
        if (!cfg.shared || !cfg.active) {
          deactivatePage(
            !cfg.shared
              ? 'This shared attendance page is inactive because the link is not currently shared.'
              : 'This shared attendance page has been paused by an administrator.'
          );
          return;
        }

        setConfigError(null);
        setLinkConfig(cfg);
        if (!cfg.allowCheckIn && !cfg.allowCheckOut && cfg.allowEnroll) {
          setTerminalMode('enroll');
        } else if (!cfg.allowEnroll) {
          setTerminalMode('verify');
        }

        if (!profilesUnsub) {
          profilesUnsub = onSnapshot(
            collection(db, 'kiosk_links', linkToken, 'profiles'),
            (profilesSnap) => {
              if (!activeMount) return;
              const loadedProfiles = profilesSnap.docs.map((d) => ({
                id: d.id,
                ...(d.data() as Omit<KioskProfileRecord, 'id'>),
              }));
              setProfiles(loadedProfiles);
              setLoadingConfig(false);
            },
            () => {
              deactivatePage(
                'Unable to load authorized profiles. Verify the link is shared and active.'
              );
            }
          );
        } else {
          setLoadingConfig(false);
        }
      },
      () => {
        deactivatePage(
          'This shared attendance page is inactive. It activates only when shared and enabled by an administrator.'
        );
      }
    );

    return () => {
      activeMount = false;
      stopProfilesListener();
      unsub();
    };
  }, [linkToken, retrySeed]);

  useEffect(() => {
    let mounted = true;
    ensureFaceModelsLoaded()
      .then(() => {
        if (mounted) setModelsReady(true);
      })
      .catch(() => {
        if (mounted) setCameraError('Failed to load facial recognition models.');
      });
    return () => {
      mounted = false;
    };
  }, []);

  // Map non-PII KioskProfileRecord to minimal matcher shape
  const matcherEmployees = useMemo(() => {
    return profiles
      .filter((p) => p.status === 'active')
      .map(
        (p) =>
          ({
            id: p.employeeId,
            ownerId: '',
            employeeCode: p.employeeCode,
            fullName: p.fullName,
            email: '',
            department: p.department,
            jobTitle: '',
            shiftStart: p.shiftStart,
            shiftEnd: p.shiftEnd,
            avatarUrl: '',
            faceDescriptor: p.faceDescriptor,
            status: p.status,
          }) as EmployeeRecord
      );
  }, [profiles]);

  const refreshDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      setVideoDevices(all.filter((d) => d.kind === 'videoinput'));
    } catch {
      // ignore
    }
  }, []);

  const resetTracking = useCallback(() => {
    descriptorBufferRef.current = [];
    lastBoxRef.current = null;
    lastDescriptorTimeRef.current = 0;
    lastMatchRef.current = null;
    lastDiscreteKeyRef.current = '';
    checkedEmpStatusRef.current = null;
    livenessTrackerRef.current.reset(null);
    setIrisTelemetry(null);
    setCurrentMatch(null);
    setSubmitError(null);
    setPunchState({ checkedIn: false, checkedOut: false });
  }, []);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    if (overlayCanvasRef.current) {
      const ctx = overlayCanvasRef.current.getContext('2d');
      ctx?.clearRect(0, 0, overlayCanvasRef.current.width, overlayCanvasRef.current.height);
    }
    resetTracking();
    setCameraActive(false);
    setFaceDetected(false);
  }, [resetTracking]);

  const startCamera = useCallback(
    async (overrideDeviceId?: string, overrideFacing?: 'user' | 'environment') => {
      setCameraError(null);
      setSubmitError(null);
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError('Camera access is not available on this browser.');
        return;
      }

      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }

      const targetDevice = overrideDeviceId ?? selectedDeviceId;
      const targetFacing = overrideFacing ?? facingMode;

      try {
        const videoConstraints: MediaTrackConstraints = targetDevice
          ? {
              deviceId: { exact: targetDevice },
              width: { ideal: 1280, min: 480 },
              height: { ideal: 720, min: 360 },
              frameRate: { ideal: 30 },
            }
          : {
              facingMode: targetFacing,
              width: { ideal: 1280, min: 480 },
              height: { ideal: 720, min: 360 },
              frameRate: { ideal: 30 },
            };

        const stream = await navigator.mediaDevices.getUserMedia({
          video: videoConstraints,
          audio: false,
        });
        streamRef.current = stream;

        const track = stream.getVideoTracks()[0];
        if (track?.getSettings()?.facingMode === 'environment') {
          setMirrored(false);
        } else if (!overrideDeviceId && targetFacing === 'user') {
          setMirrored(true);
        }

        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
          if (videoRef.current.videoWidth > 0 && videoRef.current.videoHeight > 0) {
            setVideoDims({
              w: videoRef.current.videoWidth,
              h: videoRef.current.videoHeight,
            });
          }
        }

        resetTracking();
        setCameraActive(true);
        void refreshDevices();
      } catch (err) {
        setCameraError(
          err instanceof Error ? err.message : 'Unable to start camera on this device.'
        );
        setCameraActive(false);
      }
    },
    [facingMode, refreshDevices, resetTracking, selectedDeviceId]
  );

  useEffect(() => {
    return () => stopCamera();
  }, [stopCamera]);

  // Check single-doc punch status for matched employee (no list queries)
  useEffect(() => {
    const emp = currentMatch?.matched ? currentMatch.employee : null;
    if (!emp) {
      checkedEmpStatusRef.current = null;
      return;
    }
    if (checkedEmpStatusRef.current === emp.id) return;
    checkedEmpStatusRef.current = emp.id;

    const dateKey = getTodayKey();
    const inId = `${emp.id}_${dateKey}_in`;
    const outId = `${emp.id}_${dateKey}_out`;

    Promise.all([
      getDoc(doc(db, 'kiosk_links', linkToken, 'punches', inId)),
      getDoc(doc(db, 'kiosk_links', linkToken, 'punches', outId)),
    ])
      .then(([inSnap, outSnap]) => {
        setPunchState({
          checkedIn: inSnap.exists(),
          checkedOut: outSnap.exists(),
        });
      })
      .catch(() => {
        setPunchState({ checkedIn: false, checkedOut: false });
      });
  }, [currentMatch, linkToken]);

  // Clear overlay canvas when entering enrollment mode so camera stays clean for framing
  useEffect(() => {
    if (terminalMode === 'enroll' && overlayCanvasRef.current) {
      const ctx = overlayCanvasRef.current.getContext('2d');
      ctx?.clearRect(0, 0, overlayCanvasRef.current.width, overlayCanvasRef.current.height);
    }
  }, [terminalMode]);

  // Smooth live tracking loop (paused during Add Employee capture to avoid canvas/GPU contention)
  useEffect(() => {
    if (!cameraActive || !modelsReady || !linkConfig || terminalMode === 'enroll' || enrollBusy) {
      return;
    }

    let cancelled = false;
    let timerId: number | null = null;

    const tick = async () => {
      if (cancelled) return;
      const video = videoRef.current;
      const canvas = overlayCanvasRef.current;

      if (video && canvas && video.readyState >= 2 && video.videoWidth > 0) {
        if (video.videoWidth !== videoDims.w || video.videoHeight !== videoDims.h) {
          setVideoDims({ w: video.videoWidth, h: video.videoHeight });
        }

        try {
          const nowMs = Date.now();
          const hasLockedMatch = Boolean(lastMatchRef.current?.matched);
          const interval = hasLockedMatch ? 1500 : 280;
          const shouldExtract =
            !lastMatchRef.current || nowMs - lastDescriptorTimeRef.current >= interval;

          const tracked = await detectVideoFaceFrame(video, {
            mode: 'accurate',
            withDescriptor: shouldExtract,
            useSsdFallback: missedFramesRef.current >= 4 && missedFramesRef.current % 4 === 0,
          });

          if (cancelled) return;

          if (!tracked) {
            missedFramesRef.current += 1;
            if (missedFramesRef.current === 8) {
              setFaceDetected(false);
              resetTracking();
              drawDetectionOverlay(canvas, video.videoWidth, video.videoHeight, [], mirrored);
            }
          } else {
            missedFramesRef.current = 0;

            const sameFace =
              lastBoxRef.current && boxIoU(lastBoxRef.current, tracked.box) > 0.38;
            if (lastBoxRef.current && !sameFace) {
              descriptorBufferRef.current = [];
              lastMatchRef.current = null;
              lastDescriptorTimeRef.current = 0;
              livenessTrackerRef.current.reset(null);
            }
            lastBoxRef.current = tracked.box;

            if (tracked.descriptor) {
              lastDescriptorTimeRef.current = nowMs;
              descriptorBufferRef.current.push(tracked.descriptor);
              if (descriptorBufferRef.current.length > 3) {
                descriptorBufferRef.current.shift();
              }
              const avg = averageDescriptors(descriptorBufferRef.current);
              lastMatchRef.current = findBestEmployeeMatch(
                avg,
                matcherEmployees,
                linkConfig.confidenceThreshold
              );
            }

            const activeMatch = lastMatchRef.current;
            const telemetry = livenessTrackerRef.current.update(video, tracked.landmarks, {
              employeeKey: activeMatch?.employee?.id ?? null,
              requireBoth: false,
              mirrored,
            });

            drawDetectionOverlay(
              canvas,
              video.videoWidth,
              video.videoHeight,
              [
                {
                  box: tracked.box,
                  landmarks: tracked.landmarks,
                  label: activeMatch?.employee ? activeMatch.employee.fullName : 'Unknown',
                  matched: Boolean(activeMatch?.matched),
                  confidence: activeMatch?.confidence ?? 0,
                  livenessVerified: telemetry.livenessVerified,
                },
              ],
              mirrored
            );

            const discreteKey = `${activeMatch?.employee?.id ?? 'none'}|${Boolean(activeMatch?.matched)}|${telemetry.livenessVerified}|${telemetry.spoofWarning}`;
            if (
              discreteKey !== lastDiscreteKeyRef.current ||
              nowMs - lastUiSyncRef.current >= 260
            ) {
              lastDiscreteKeyRef.current = discreteKey;
              lastUiSyncRef.current = nowMs;
              setFaceDetected(true);
              setCurrentMatch(activeMatch);
              setIrisTelemetry(telemetry);
            }
          }
        } catch {
          // ignore transient frame error
        }
      }

      if (!cancelled) {
        timerId = window.setTimeout(tick, 45);
      }
    };

    timerId = window.setTimeout(tick, 45);
    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [
    cameraActive,
    modelsReady,
    linkConfig,
    terminalMode,
    enrollBusy,
    matcherEmployees,
    mirrored,
    resetTracking,
    videoDims.w,
    videoDims.h,
  ]);

  const submitPunch = async (action: 'check_in' | 'check_out') => {
    if (!linkConfig || !currentMatch?.matched || !currentMatch.employee || submitting) {
      return;
    }
    const emp = currentMatch.employee;
    setSubmitting(true);
    setSubmitError(null);

    const now = new Date();
    const dateKey = getTodayKey(now);
    const monthKey = getMonthKey(now);
    const punchTime = formatTimeHMS(now);
    const punchId = `${emp.id}_${dateKey}_${action === 'check_in' ? 'in' : 'out'}`;

    try {
      await setDoc(doc(db, 'kiosk_links', linkToken, 'punches', punchId), {
        employeeId: emp.id,
        employeeCode: emp.employeeCode,
        employeeName: emp.fullName,
        department: emp.department,
        dateKey,
        monthKey,
        action,
        punchTime,
        confidenceScore: Math.round(currentMatch.confidence * 10) / 10,
        verificationMethod: 'webcam_face',
        deviceLabel: linkConfig.label.slice(0, 80),
        notes: `Verified via ${linkConfig.label}`,
        synced: false,
        createdAt: serverTimestamp(),
      });

      setPunchState((prev) => ({
        checkedIn: action === 'check_in' ? true : prev.checkedIn,
        checkedOut: action === 'check_out' ? true : prev.checkedOut,
      }));

      setReceipt({
        name: emp.fullName,
        code: emp.employeeCode,
        action,
        time: punchTime,
        confidence: currentMatch.confidence,
      });

      livenessTrackerRef.current.reset(emp.id);
    } catch (err) {
      setSubmitError(
        err instanceof Error
          ? err.message
          : 'Unable to submit attendance. This punch may already be recorded today.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleCaptureEnrollFromCamera = async () => {
    setEnrollError(null);
    if (!cameraActive) {
      await startCamera();
      return;
    }
    const video = videoRef.current;
    if (!video || video.readyState < 2 || video.videoWidth === 0) {
      setEnrollError('Camera is still warming up. Wait a moment and tap Capture Face again.');
      return;
    }
    setEnrollBusy(true);
    try {
      const descriptors: number[][] = [];
      let bestThumb = '';
      let bestScore = 0;

      for (let i = 0; i < 3; i += 1) {
        const res = await detectSingleFaceWithDescriptor(video, 'accurate');
        if (res && res.descriptor.length === 128 && res.descriptor.every(Number.isFinite)) {
          descriptors.push(res.descriptor);
          if (res.score >= bestScore) {
            bestScore = res.score;
            bestThumb = createCompactThumbnail(video, res.box);
          }
        }
        if (i < 2) {
          await new Promise((r) => setTimeout(r, 90));
        }
      }

      if (descriptors.length === 0) {
        setEnrollError(
          'No clear face detected in frame. Look directly into the camera with good light and retry.'
        );
        return;
      }

      const averaged = averageDescriptors(descriptors);
      if (averaged.length !== 128 || !averaged.every(Number.isFinite)) {
        setEnrollError('Captured face vector was incomplete. Please try capturing again.');
        return;
      }

      setEnrollDescriptor(averaged);
      setEnrollAvatarUrl(bestThumb);
      setEnrollScore(Math.round(bestScore * 1000) / 10);
    } catch (err) {
      setEnrollError(err instanceof Error ? err.message : 'Unable to capture face.');
    } finally {
      setEnrollBusy(false);
    }
  };

  const handleEnrollPhotoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setEnrollError(null);
    setEnrollBusy(true);

    const reader = new FileReader();
    reader.onerror = () => {
      setEnrollError('Could not read the selected image file.');
      setEnrollBusy(false);
    };
    reader.onload = async () => {
      try {
        if (typeof reader.result !== 'string') {
          setEnrollError('Unsupported image format.');
          return;
        }
        await ensureFaceModelsLoaded();
        const img = new Image();
        await new Promise<void>((resolve, reject) => {
          img.onload = () => resolve();
          img.onerror = () => reject(new Error('Could not load portrait image.'));
          img.src = reader.result as string;
        });

        const detected = await detectSingleFaceWithDescriptor(img, 'accurate');
        if (!detected || detected.descriptor.length !== 128) {
          setEnrollError('No clear front-facing face detected in this photo.');
          return;
        }
        setEnrollDescriptor(detected.descriptor);
        setEnrollAvatarUrl(createCompactThumbnail(img, detected.box));
        setEnrollScore(Math.round(detected.score * 1000) / 10);
      } catch (err) {
        setEnrollError(err instanceof Error ? err.message : 'Failed to process photo.');
      } finally {
        setEnrollBusy(false);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleEnrollSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!linkConfig?.allowEnroll || enrollSaving) return;

    setEnrollError(null);
    setEnrollReceipt(null);

    const cleanName = enrollName.trim().slice(0, BLUEPRINT_LIMITS.MAX_NAME_LEN);
    const cleanCode = enrollCode
      .trim()
      .toUpperCase()
      .replace(/[\s_]+/g, '-')
      .replace(/[^A-Z0-9-]/g, '')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 32);

    const rawEmail = enrollEmail.trim();
    const safeLocalPart = cleanCode.toLowerCase().replace(/[^a-z0-9-]/g, '') || 'staff';
    const cleanEmail = (
      rawEmail || `${safeLocalPart.length >= 2 ? safeLocalPart : `emp-${safeLocalPart}`}@enrolled.local`
    ).slice(0, 120);

    const rawJob = enrollJobTitle.trim();
    if (rawJob.length === 1) {
      setEnrollError('Role title must be at least 2 characters (or leave blank).');
      return;
    }
    const cleanJob = (rawJob || 'Staff Member').slice(0, 80);

    if (cleanName.length < 2 || cleanName.length > BLUEPRINT_LIMITS.MAX_NAME_LEN) {
      setEnrollError('Enter a full name between 2 and 80 characters.');
      return;
    }
    if (!BLUEPRINT_LIMITS.EMPLOYEE_CODE_REGEX.test(cleanCode) || cleanCode.length < 2) {
      setEnrollError('Badge code must be at least 2 characters (letters, numbers, or hyphens).');
      return;
    }
    if (rawEmail && (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail) || rawEmail.length < 5)) {
      setEnrollError('Enter a valid email address or leave it blank.');
      return;
    }
    if (
      !enrollDescriptor ||
      enrollDescriptor.length !== 128 ||
      !enrollDescriptor.every(Number.isFinite)
    ) {
      setEnrollError('Capture a face from the camera or upload a clear portrait photo first.');
      return;
    }

    const timeRe = /^([01]\d|2[0-3]):[0-5]\d$/;
    const safeShiftStart = timeRe.test(enrollShiftStart) ? enrollShiftStart : '09:00';
    const safeShiftEnd = timeRe.test(enrollShiftEnd) ? enrollShiftEnd : '17:30';
    const safeAvatar =
      enrollAvatarUrl.startsWith('data:image/') && enrollAvatarUrl.length <= 24000
        ? enrollAvatarUrl
        : '';
    const safeDescriptor = enrollDescriptor.slice(0, 128).map((v) => Number(v.toFixed(6)));
    const safeDeviceLabel = (linkConfig.label || 'Shared Terminal').trim().slice(0, 80) || 'Shared Terminal';

    setEnrollSaving(true);
    const employeeId = `emp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const enrollmentId = `enr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

    try {
      // 1. Write-only enrollment record (never readable by remote link devices)
      await setDoc(doc(db, 'kiosk_links', linkToken, 'enrollments', enrollmentId), {
        employeeId,
        employeeCode: cleanCode,
        fullName: cleanName,
        email: cleanEmail,
        department: enrollDept,
        jobTitle: cleanJob,
        shiftStart: safeShiftStart,
        shiftEnd: safeShiftEnd,
        avatarUrl: safeAvatar,
        faceDescriptor: safeDescriptor,
        deviceLabel: safeDeviceLabel,
        synced: false,
        createdAt: serverTimestamp(),
      });

      // 2. Write strictly non-PII face vector to link profiles so employee can check in immediately
      const nonPiiProfile: Omit<KioskProfileRecord, 'id'> = {
        employeeId,
        employeeCode: cleanCode,
        fullName: cleanName,
        department: enrollDept,
        shiftStart: safeShiftStart,
        shiftEnd: safeShiftEnd,
        faceDescriptor: safeDescriptor,
        status: 'active',
        updatedAt: serverTimestamp(),
      };
      await setDoc(
        doc(db, 'kiosk_links', linkToken, 'profiles', employeeId),
        nonPiiProfile
      );

      setProfiles((prev) =>
        prev.some((p) => p.employeeId === employeeId)
          ? prev
          : [...prev, { id: employeeId, ...nonPiiProfile }]
      );
      setEnrollReceipt({ name: cleanName, code: cleanCode });

      // Immediately clear inputs so the next user on a shared device cannot see prior entries
      setEnrollName('');
      setEnrollCode(`EMP-${Math.floor(1000 + Math.random() * 9000)}`);
      setEnrollEmail('');
      setEnrollJobTitle('');
      setEnrollDescriptor(null);
      setEnrollAvatarUrl('');
      setEnrollScore(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.toLowerCase().includes('permission')) {
        setEnrollError(
          'Add Employee is not enabled or this link was paused. Ask the admin to turn on "Enroll" and refresh.'
        );
      } else {
        setEnrollError(msg || 'Unable to save employee enrollment.');
      }
    } finally {
      setEnrollSaving(false);
    }
  };

  if (loadingConfig) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <p className="text-sm font-medium text-slate-600">Loading attendance terminal...</p>
      </div>
    );
  }

  if (configError || !linkConfig) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-xl p-8 text-center space-y-4">
          <AlertCircle className="w-8 h-8 text-amber-600 mx-auto" />
          <div className="space-y-1.5">
            <h1 className="text-lg font-bold text-slate-900">
              Shared Attendance Page Inactive
            </h1>
            <p className="text-xs text-slate-600 leading-relaxed">
              {configError ||
                'This shared attendance page is only active when the link is shared and enabled.'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setRetrySeed((s) => s + 1)}
            className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer"
          >
            Check Status Again
          </button>
        </div>
      </div>
    );
  }

  const livenessReady = Boolean(irisTelemetry?.livenessVerified);
  const canCheckIn =
    Boolean(currentMatch?.matched && currentMatch.employee) &&
    livenessReady &&
    linkConfig.allowCheckIn &&
    !punchState.checkedIn &&
    !submitting;
  const canCheckOut =
    Boolean(currentMatch?.matched && currentMatch.employee) &&
    livenessReady &&
    linkConfig.allowCheckOut &&
    punchState.checkedIn &&
    !punchState.checkedOut &&
    !submitting;

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {/* Locked Minimal Terminal Top Bar */}
      <header className="h-16 bg-white border-b border-slate-200 px-4 sm:px-8 flex items-center justify-between gap-4">
        <div className="min-w-0">
          <span className="text-base font-bold text-slate-900 font-display truncate block">
            {linkConfig.companyName} · Shared Attendance
          </span>
        </div>

        <div className="flex items-center gap-2 text-xs text-slate-600 shrink-0">
          <Lock className="w-3.5 h-3.5 text-slate-400" />
          <span className="font-medium truncate max-w-[180px]">
            {linkConfig.label}
          </span>
        </div>
      </header>

      <main className="flex-1 max-w-5xl w-full mx-auto p-4 sm:p-6 lg:p-8 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Camera Terminal */}
        <div className="lg:col-span-7 bg-slate-950 border border-slate-800 rounded-xl overflow-hidden text-slate-100">
          <div className="px-4 py-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-medium text-slate-300">
              <ScanFace className="w-4 h-4 text-blue-400" />
              <span>Face Verification Terminal</span>
            </div>

            <div className="flex items-center gap-2">
              {cameraActive && (
                <>
                  {videoDevices.length > 1 && (
                    <select
                      value={selectedDeviceId}
                      onChange={(e) => {
                        const id = e.target.value;
                        setSelectedDeviceId(id);
                        void startCamera(id);
                      }}
                      className="px-2 py-1 text-xs bg-slate-900 border border-slate-700 text-slate-200 rounded-md max-w-[130px] truncate"
                    >
                      <option value="">Default Camera</option>
                      {videoDevices.map((d, i) => (
                        <option key={d.deviceId} value={d.deviceId}>
                          {d.label || `Camera ${i + 1}`}
                        </option>
                      ))}
                    </select>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      const next = facingMode === 'user' ? 'environment' : 'user';
                      setFacingMode(next);
                      setSelectedDeviceId('');
                      void startCamera('', next);
                    }}
                    title="Switch Front / Rear Camera"
                    className="p-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-md cursor-pointer"
                  >
                    <SwitchCamera className="w-4 h-4" />
                  </button>

                  <button
                    type="button"
                    onClick={() => setMirrored((m) => !m)}
                    title="Mirror Video"
                    className="p-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-md cursor-pointer"
                  >
                    <FlipHorizontal2 className="w-4 h-4" />
                  </button>

                  <button
                    type="button"
                    onClick={resetTracking}
                    title="Reset Scan"
                    className="p-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-md cursor-pointer"
                  >
                    <RotateCcw className="w-4 h-4" />
                  </button>
                </>
              )}

              <button
                type="button"
                disabled={!modelsReady}
                onClick={() => (cameraActive ? stopCamera() : void startCamera())}
                className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg cursor-pointer whitespace-nowrap shrink-0 ${
                  cameraActive
                    ? 'bg-red-600 hover:bg-red-700 text-white'
                    : 'bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white'
                }`}
              >
                {cameraActive ? (
                  <>
                    <VideoOff className="w-3.5 h-3.5" />
                    Stop
                  </>
                ) : (
                  <>
                    <Video className="w-3.5 h-3.5" />
                    {modelsReady ? 'Start Camera' : 'Loading...'}
                  </>
                )}
              </button>
            </div>
          </div>

          <div
            className="relative w-full bg-slate-900 flex items-center justify-center overflow-hidden mx-auto max-h-[520px]"
            style={{
              aspectRatio: cameraActive ? `${videoDims.w} / ${videoDims.h}` : '16 / 10',
            }}
          >
            <video
              ref={videoRef}
              muted
              playsInline
              className={`w-full h-full object-contain ${
                mirrored ? 'scale-x-[-1]' : ''
              } ${cameraActive ? 'block' : 'hidden'}`}
            />
            <canvas
              ref={overlayCanvasRef}
              className="absolute inset-0 w-full h-full object-contain pointer-events-none"
            />

            {!cameraActive && (
              <div className="p-8 text-center max-w-sm space-y-4">
                <div className="w-12 h-12 mx-auto rounded-xl bg-slate-800 border border-slate-700 flex items-center justify-center text-slate-300">
                  <Camera className="w-6 h-6" />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-white">
                    {cameraError
                      ? 'Camera Unavailable'
                      : terminalMode === 'enroll'
                        ? 'Tap Start Camera to Capture Face'
                        : 'Tap Start Camera to Verify'}
                  </h2>
                  <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
                    {cameraError ||
                      (terminalMode === 'enroll'
                        ? 'Capture a clear front-facing portrait for private enrollment, or upload an image.'
                        : 'Verify your face directly from this phone or laptop to record attendance. Internal employee records remain hidden.')}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={!modelsReady}
                  onClick={() => void startCamera()}
                  className="px-5 py-2.5 text-xs font-semibold bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-lg cursor-pointer"
                >
                  {modelsReady ? 'Enable Camera' : 'Preparing Face Engine...'}
                </button>
              </div>
            )}
          </div>

          <div className="px-4 py-2.5 bg-slate-950 border-t border-slate-800 flex items-center justify-between text-xs text-slate-400">
            <span>
              {terminalMode === 'enroll'
                ? cameraActive
                  ? enrollDescriptor
                    ? 'Face captured · Fill details & tap Save New Employee'
                    : 'Align face in frame & tap Capture Face'
                  : 'Start camera or upload portrait to enroll'
                : faceDetected
                  ? livenessReady
                    ? 'Live face verified'
                    : 'Blink or glance slightly to confirm liveness'
                  : 'Position your face in the frame'}
            </span>
            <span className="font-mono tabular-nums">
              {terminalMode === 'enroll' ? 'Write-only Enrollment' : 'Read-only Terminal'}
            </span>
          </div>
        </div>

        {/* Locked Verification & Privacy-Safe Enrollment Card */}
        <div className="lg:col-span-5 space-y-5">
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
            <div className="flex items-center justify-between border-b border-slate-100 pb-4">
              <div>
                <h1 className="text-base font-bold text-slate-900">
                  {terminalMode === 'enroll' ? 'Add Employee (Private)' : 'Attendance Verification'}
                </h1>
                <p className="text-xs text-slate-500 mt-0.5">
                  {terminalMode === 'enroll'
                    ? 'Write-only enrollment · Directory stays hidden'
                    : 'Check-in & check-out only · Private details protected'}
                </p>
              </div>
              <ShieldCheck className="w-5 h-5 text-blue-700" />
            </div>

            {linkConfig.allowEnroll && (linkConfig.allowCheckIn || linkConfig.allowCheckOut) && (
              <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-lg">
                <button
                  type="button"
                  onClick={() => setTerminalMode('verify')}
                  className={`py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer flex items-center justify-center gap-1.5 ${
                    terminalMode === 'verify'
                      ? 'bg-white text-slate-900 border border-slate-200'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <ScanFace className="w-3.5 h-3.5" />
                  Verify Attendance
                </button>
                <button
                  type="button"
                  onClick={() => setTerminalMode('enroll')}
                  className={`py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer flex items-center justify-center gap-1.5 ${
                    terminalMode === 'enroll'
                      ? 'bg-white text-slate-900 border border-slate-200'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  Add Employee
                </button>
              </div>
            )}

            {terminalMode === 'enroll' && linkConfig.allowEnroll ? (
              <form onSubmit={handleEnrollSubmit} className="space-y-4">
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-[11px] text-slate-600 leading-relaxed">
                  Private submissions sync straight to the admin workspace and automatically
                  clear after saving. Existing employees&apos; private records remain invisible.
                </div>

                {enrollError && (
                  <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
                    {enrollError}
                  </div>
                )}

                {enrollReceipt && (
                  <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-800 space-y-1.5">
                    <p className="font-semibold">
                      Employee Added: {enrollReceipt.name} ({enrollReceipt.code})
                    </p>
                    <p>Synced securely & ready for facial check-in. Inputs cleared for privacy.</p>
                    {linkConfig.allowCheckIn && (
                      <button
                        type="button"
                        onClick={() => {
                          setEnrollReceipt(null);
                          setTerminalMode('verify');
                        }}
                        className="mt-1 inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold text-emerald-900 bg-white border border-emerald-300 hover:bg-emerald-100 rounded-md cursor-pointer"
                      >
                        <ScanFace className="w-3.5 h-3.5" />
                        Verify Attendance Now
                      </button>
                    )}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Full Name *
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={80}
                      value={enrollName}
                      onChange={(e) => setEnrollName(e.target.value)}
                      placeholder="e.g. Jordan Rivera"
                      className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-blue-600"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Badge Code *
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={32}
                      value={enrollCode}
                      onChange={(e) =>
                        setEnrollCode(
                          e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, '')
                        )
                      }
                      className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg focus:outline-none focus:border-blue-600"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Department *
                    </label>
                    <select
                      value={enrollDept}
                      onChange={(e) => setEnrollDept(e.target.value as Department)}
                      className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white focus:outline-none focus:border-blue-600"
                    >
                      {DEPARTMENTS.map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Shift Start
                    </label>
                    <input
                      type="time"
                      value={enrollShiftStart}
                      onChange={(e) => setEnrollShiftStart(e.target.value)}
                      className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg focus:outline-none focus:border-blue-600"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Shift End
                    </label>
                    <input
                      type="time"
                      value={enrollShiftEnd}
                      onChange={(e) => setEnrollShiftEnd(e.target.value)}
                      className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg focus:outline-none focus:border-blue-600"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Role Title (Optional)
                    </label>
                    <input
                      type="text"
                      maxLength={80}
                      value={enrollJobTitle}
                      onChange={(e) => setEnrollJobTitle(e.target.value)}
                      placeholder="Hidden on terminal"
                      className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-blue-600"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Work Email (Optional)
                    </label>
                    <input
                      type="email"
                      maxLength={120}
                      value={enrollEmail}
                      onChange={(e) => setEnrollEmail(e.target.value)}
                      placeholder="Private to admin"
                      className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-blue-600"
                    />
                  </div>
                </div>

                {/* Face Capture Controls */}
                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-800">
                      Biometric Face Capture
                    </span>
                    <span
                      className={`font-mono tabular-nums font-semibold ${
                        enrollDescriptor ? 'text-emerald-700' : 'text-slate-500'
                      }`}
                    >
                      {enrollDescriptor
                        ? `Captured (${enrollScore ?? 99}%)`
                        : cameraActive
                          ? 'Camera ready'
                          : 'Required'}
                    </span>
                  </div>

                  {enrollDescriptor && enrollAvatarUrl && (
                    <div className="flex items-center justify-between gap-3 p-2 bg-white border border-emerald-200 rounded-lg">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <img
                          src={enrollAvatarUrl}
                          alt="Captured face"
                          className="w-10 h-10 rounded-lg object-cover border border-slate-200 shrink-0"
                        />
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-emerald-800">
                            Face vector captured
                          </p>
                          <p className="text-[11px] font-mono tabular-nums text-slate-500">
                            Quality {enrollScore ?? 99}%
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setEnrollDescriptor(null);
                          setEnrollAvatarUrl('');
                          setEnrollScore(null);
                        }}
                        className="text-[11px] font-medium text-slate-600 hover:text-slate-900 px-2 py-1 cursor-pointer"
                      >
                        Clear
                      </button>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={!modelsReady || enrollBusy}
                      onClick={() => void handleCaptureEnrollFromCamera()}
                      className="py-2 px-3 bg-slate-900 hover:bg-slate-800 disabled:bg-slate-200 disabled:text-slate-500 text-white text-xs font-semibold rounded-lg flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Camera className="w-3.5 h-3.5" />
                      {enrollBusy
                        ? 'Processing...'
                        : cameraActive
                          ? enrollDescriptor
                            ? 'Retake Face'
                            : 'Capture Face'
                          : 'Enable Camera'}
                    </button>

                    <label className="py-2 px-3 bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 text-xs font-semibold rounded-lg flex items-center justify-center gap-1.5 cursor-pointer">
                      <Upload className="w-3.5 h-3.5" />
                      <span>Upload Portrait</span>
                      <input
                        type="file"
                        accept="image/*"
                        disabled={enrollBusy}
                        onChange={handleEnrollPhotoUpload}
                        className="hidden"
                      />
                    </label>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={enrollSaving || enrollBusy || !enrollDescriptor}
                  className="w-full py-2.5 px-4 bg-blue-700 hover:bg-blue-800 disabled:bg-slate-200 disabled:text-slate-500 text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer flex items-center justify-center gap-1.5"
                >
                  <UserPlus className="w-4 h-4" />
                  {enrollSaving ? 'Saving Employee...' : 'Save New Employee'}
                </button>
              </form>
            ) : (
              <>
                {submitError && (
                  <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
                    {submitError}
                  </div>
                )}

                {irisTelemetry?.spoofWarning && (
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-800">
                    Static image detected — please blink naturally or move your eyes slightly.
                  </div>
                )}

                {currentMatch?.matched && currentMatch.employee ? (
                  <div className="space-y-4">
                    <div>
                      <p className="text-xs font-semibold text-emerald-700 flex items-center gap-1.5">
                        <CheckCircle2 className="w-4 h-4" />
                        <span>
                          {livenessReady
                            ? 'Identity & Liveness Verified'
                            : 'Face Matched · Blink to Confirm'}
                        </span>
                      </p>
                      <h2 className="text-xl font-bold text-slate-900 mt-1">
                        {currentMatch.employee.fullName}
                      </h2>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {currentMatch.employee.employeeCode} ·{' '}
                        {currentMatch.employee.department}
                      </p>
                    </div>

                    <div className="grid grid-cols-2 gap-3 p-3.5 bg-slate-50 border border-slate-200 rounded-lg text-xs">
                      <div>
                        <span className="text-slate-500">Match Score</span>
                        <p className="font-mono tabular-nums font-bold text-slate-900 mt-0.5">
                          {currentMatch.confidence.toFixed(1)}%
                        </p>
                      </div>
                      <div>
                        <span className="text-slate-500">Today&apos;s Punch</span>
                        <p className="font-semibold text-slate-900 mt-0.5">
                          {punchState.checkedOut
                            ? 'Completed'
                            : punchState.checkedIn
                              ? 'Checked In'
                              : 'Not Checked In'}
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {linkConfig.allowCheckIn && (
                        <button
                          type="button"
                          disabled={!canCheckIn}
                          onClick={() => void submitPunch('check_in')}
                          className="py-2.5 px-4 bg-blue-700 hover:bg-blue-800 disabled:bg-slate-200 disabled:text-slate-500 text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer flex items-center justify-center gap-1.5"
                        >
                          <UserCheck className="w-4 h-4" />
                          <span>{punchState.checkedIn ? 'Checked In' : 'Check In'}</span>
                        </button>
                      )}

                      {linkConfig.allowCheckOut && (
                        <button
                          type="button"
                          disabled={!canCheckOut}
                          onClick={() => void submitPunch('check_out')}
                          className="py-2.5 px-4 bg-slate-900 hover:bg-slate-800 disabled:bg-slate-200 disabled:text-slate-500 text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer flex items-center justify-center gap-1.5"
                        >
                          <UserCheck className="w-4 h-4" />
                          <span>{punchState.checkedOut ? 'Checked Out' : 'Check Out'}</span>
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="py-8 text-center space-y-2">
                    <ScanFace className="w-9 h-9 text-slate-300 mx-auto" />
                    <p className="text-sm font-medium text-slate-700">
                      {faceDetected ? 'Matching face...' : 'Awaiting camera scan'}
                    </p>
                    <p className="text-xs text-slate-500">
                      Look directly into the camera and blink naturally to verify.
                    </p>
                  </div>
                )}

                {receipt && (
                  <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-lg space-y-1">
                    <p className="text-xs font-semibold text-emerald-900">
                      {receipt.action === 'check_in' ? 'Check-In Recorded' : 'Check-Out Recorded'} ·{' '}
                      <span className="font-mono tabular-nums">{receipt.time}</span>
                    </p>
                    <p className="text-xs text-emerald-800">
                      {receipt.name} ({receipt.code}) · {receipt.confidence.toFixed(1)}% match
                    </p>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
