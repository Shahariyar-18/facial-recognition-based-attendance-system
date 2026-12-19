import {
  AlertCircle,
  Camera,
  CheckCircle2,
  Clock,
  Eye,
  FlipHorizontal2,
  RefreshCw,
  RotateCcw,
  ScanFace,
  ShieldAlert,
  ShieldCheck,
  SwitchCamera,
  Upload,
  UserCheck,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
} from 'lucide-react';
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ScanRecordResult } from '../hooks/useAttendanceData';
import {
  formatDuration,
  getMethodLabel,
  getStatusLabel,
  getTodayKey,
} from '../lib/attendanceUtils';
import {
  averageDescriptors,
  boxIoU,
  detectSingleFaceWithDescriptor,
  detectVideoFaceFrame,
  drawDetectionOverlay,
  ensureFaceModelsLoaded,
  EyeIrisLivenessTracker,
  findBestEmployeeMatch,
  type DetectorMode,
  type FaceMatchOutcome,
  type IrisTelemetry,
  type LightingQuality,
} from '../lib/faceEngine';
import type {
  AttendanceLogRecord,
  EmployeeRecord,
  VerificationMethod,
  WorkspaceMeta,
} from '../types/attendance';
import { EmployeeAvatar } from './EmployeeAvatar';

interface FaceKioskViewProps {
  employees: EmployeeRecord[];
  logs: AttendanceLogRecord[];
  meta: WorkspaceMeta;
  onRecordScan: (params: {
    employee: EmployeeRecord;
    method: VerificationMethod;
    confidenceScore: number;
    mode?: 'auto' | 'check_in' | 'check_out';
    notes?: string;
  }) => Promise<ScanRecordResult>;
  onNavigateEmployees: () => void;
}

function formatLightingLabel(q: LightingQuality): string {
  switch (q) {
    case 'low_light':
      return 'Low-Light Boost';
    case 'low_contrast':
      return 'Contrast Boost';
    case 'overexposed':
      return 'Glare Compensation';
    default:
      return 'Lighting Optimal';
  }
}

function playSuccessTone() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, now);
    osc.frequency.setValueAtTime(880, now + 0.08);
    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.23);
    setTimeout(() => void ctx.close().catch(() => undefined), 300);
  } catch {
    // ignore audio restrictions
  }
}

const TodayActivityCard = memo(function TodayActivityCard({
  todayLogs,
}: {
  todayLogs: AttendanceLogRecord[];
}) {
  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Clock className="w-4 h-4 text-slate-500" />
          <h3 className="text-sm font-semibold text-slate-900">
            Today&apos;s Terminal Activity
          </h3>
        </div>
        <span className="text-xs font-mono tabular-nums text-slate-500">
          {todayLogs.length} scans
        </span>
      </div>

      {todayLogs.length === 0 ? (
        <div className="p-6 text-center text-xs text-slate-500">
          No facial recognition punches logged yet today.
        </div>
      ) : (
        <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
          {todayLogs.slice(0, 8).map((log) => (
            <div
              key={log.id}
              className="px-6 py-3 flex items-center justify-between gap-3 text-xs"
            >
              <div className="min-w-0">
                <p className="font-semibold text-slate-900 truncate">
                  {log.employeeName}
                </p>
                <p className="text-slate-500 truncate mt-0.5">
                  {log.department} · {getMethodLabel(log.verificationMethod)} ·{' '}
                  <span className="font-mono tabular-nums">
                    {log.confidenceScore.toFixed(1)}%
                  </span>
                </p>
              </div>
              <div className="text-right shrink-0">
                <p className="font-mono tabular-nums font-semibold text-slate-900">
                  {log.checkOutTime || log.checkInTime}
                </p>
                <p
                  className={`mt-0.5 font-medium ${
                    log.status === 'late'
                      ? 'text-amber-700'
                      : log.status === 'checked_out'
                        ? 'text-slate-600'
                        : 'text-emerald-700'
                  }`}
                >
                  {getStatusLabel(log.status)}
                </p>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
});

export function FaceKioskView({
  employees,
  logs,
  meta,
  onRecordScan,
  onNavigateEmployees,
}: FaceKioskViewProps) {
  const [inputMode, setInputMode] = useState<'camera' | 'photo'>('camera');
  const [scanActionMode, setScanActionMode] = useState<'auto' | 'check_in' | 'check_out'>('auto');
  const [detectorMode, setDetectorMode] = useState<DetectorMode>('accurate');
  const [livenessMode, setLivenessMode] = useState<'standard' | 'strict' | 'off'>('strict');
  const [autoRecord, setAutoRecord] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(true);

  const [videoDevices, setVideoDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [mirrored, setMirrored] = useState(true);
  const [videoDims, setVideoDims] = useState<{ w: number; h: number }>({ w: 16, h: 10 });

  const [modelsState, setModelsState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [modelsError, setModelsError] = useState<string | null>(null);

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);

  const [currentMatch, setCurrentMatch] = useState<FaceMatchOutcome | null>(null);
  const [faceDetected, setFaceDetected] = useState(false);
  const [lightingQuality, setLightingQuality] = useState<LightingQuality>('optimal');
  const [irisTelemetry, setIrisTelemetry] = useState<IrisTelemetry | null>(null);

  const [recording, setRecording] = useState(false);
  const [lastReceipt, setLastReceipt] = useState<{
    action: ScanRecordResult['action'];
    employee: EmployeeRecord;
    log: AttendanceLogRecord | null;
    timestamp: string;
  } | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);

  // Photo verification state
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(null);
  const [photoAnalyzing, setPhotoAnalyzing] = useState(false);
  const [photoLabel, setPhotoLabel] = useState<string>('');

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const lastAutoLogRef = useRef<Record<string, number>>({});

  // High-frequency tracking refs (prevents per-frame React re-render lag)
  const descriptorBufferRef = useRef<number[][]>([]);
  const livenessTrackerRef = useRef(new EyeIrisLivenessTracker());
  const missedFramesRef = useRef(0);
  const lastBoxRef = useRef<{ x: number; y: number; width: number; height: number } | null>(null);
  const lastDescriptorTimeRef = useRef(0);
  const lastMatchRef = useRef<FaceMatchOutcome | null>(null);
  const lastUiSyncRef = useRef(0);
  const lastDiscreteKeyRef = useRef('');

  const activeEmployees = useMemo(
    () => employees.filter((e) => e.status === 'active'),
    [employees]
  );

  const todayKey = getTodayKey();
  const todayLogs = useMemo(
    () => logs.filter((l) => l.dateKey === todayKey),
    [logs, todayKey]
  );

  useEffect(() => {
    let mounted = true;
    setModelsState('loading');
    ensureFaceModelsLoaded()
      .then(() => {
        if (mounted) setModelsState('ready');
      })
      .catch((err) => {
        if (mounted) {
          setModelsState('error');
          setModelsError(
            err instanceof Error ? err.message : 'Failed to load facial recognition models.'
          );
        }
      });
    return () => {
      mounted = false;
    };
  }, []);

  const refreshDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      setVideoDevices(all.filter((d) => d.kind === 'videoinput'));
    } catch {
      // ignore
    }
  }, []);

  const resetTrackingSession = useCallback(() => {
    descriptorBufferRef.current = [];
    lastBoxRef.current = null;
    lastDescriptorTimeRef.current = 0;
    lastMatchRef.current = null;
    lastDiscreteKeyRef.current = '';
    livenessTrackerRef.current.reset(null);
    setIrisTelemetry(null);
    setCurrentMatch(null);
    setScanError(null);
  }, []);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    if (overlayCanvasRef.current) {
      const ctx = overlayCanvasRef.current.getContext('2d');
      ctx?.clearRect(0, 0, overlayCanvasRef.current.width, overlayCanvasRef.current.height);
    }
    resetTrackingSession();
    setCameraActive(false);
    setFaceDetected(false);
  }, [resetTrackingSession]);

  const startCamera = useCallback(
    async (overrideDeviceId?: string, overrideFacing?: 'user' | 'environment') => {
      setCameraError(null);
      setScanError(null);
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError(
          'Camera API is unavailable in this browser. Switch to Photo Verification to scan an image.'
        );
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
        const settings = track?.getSettings();
        if (settings?.facingMode === 'environment') {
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

        resetTrackingSession();
        setCameraActive(true);
        void refreshDevices();
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : 'Unable to access webcam. Check camera permissions or switch to Photo Verification.';
        setCameraError(msg);
        setCameraActive(false);
      }
    },
    [facingMode, refreshDevices, resetTrackingSession, selectedDeviceId]
  );

  useEffect(() => {
    if (inputMode !== 'camera') {
      stopCamera();
    }
    return () => {
      stopCamera();
    };
  }, [inputMode, stopCamera]);

  const handleConfirmMatch = useCallback(
    async (match: FaceMatchOutcome, method: VerificationMethod, livenessNote?: string) => {
      if (!match.matched || !match.employee || recording) return;
      setRecording(true);
      setScanError(null);
      try {
        const result = await onRecordScan({
          employee: match.employee,
          method,
          confidenceScore: match.confidence,
          mode: scanActionMode,
          notes: livenessNote ?? '',
        });

        if (result.action === 'no_open_checkin') {
          setScanError(
            `${match.employee.fullName} has not checked in yet today. Switch to Auto or Check In first.`
          );
          return;
        }

        if (soundEnabled && (result.action === 'checked_in' || result.action === 'checked_out')) {
          playSuccessTone();
        }

        setLastReceipt({
          action: result.action,
          employee: match.employee,
          log: result.log,
          timestamp: new Date().toLocaleTimeString(),
        });

        // Prevent immediate double-trigger while keeping tracking smooth
        lastAutoLogRef.current[match.employee.id] = Date.now();
        livenessTrackerRef.current.reset(match.employee.id);
        setIrisTelemetry(null);
      } catch (err) {
        setScanError(err instanceof Error ? err.message : 'Failed to save attendance log.');
      } finally {
        setRecording(false);
      }
    },
    [onRecordScan, recording, scanActionMode, soundEnabled]
  );

  // Lag-free tracking loop with identity lock & throttled React state commits
  useEffect(() => {
    if (!cameraActive || modelsState !== 'ready' || inputMode !== 'camera') return;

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
          const descriptorInterval = hasLockedMatch ? 1500 : 280;
          const shouldExtractDescriptor =
            !lastMatchRef.current || nowMs - lastDescriptorTimeRef.current >= descriptorInterval;

          // Only try SSD fallback if Tiny missed 4 consecutive frames
          const useSsdFallback = missedFramesRef.current >= 4 && missedFramesRef.current % 4 === 0;

          const tracked = await detectVideoFaceFrame(video, {
            mode: detectorMode,
            withDescriptor: shouldExtractDescriptor,
            useSsdFallback,
          });

          if (cancelled) return;

          if (!tracked) {
            missedFramesRef.current += 1;
            if (missedFramesRef.current === 8) {
              setFaceDetected(false);
              resetTrackingSession();
              drawDetectionOverlay(canvas, video.videoWidth, video.videoHeight, [], mirrored);
            }
          } else {
            missedFramesRef.current = 0;

            // If face jumped sharply (new person stepped in), clear identity cache immediately
            const samePersonContinuity =
              lastBoxRef.current && boxIoU(lastBoxRef.current, tracked.box) > 0.38;
            if (lastBoxRef.current && !samePersonContinuity) {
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
              const stabilized = averageDescriptors(descriptorBufferRef.current);
              lastMatchRef.current = findBestEmployeeMatch(
                stabilized,
                activeEmployees,
                meta.confidenceThreshold
              );
            }

            const activeMatch = lastMatchRef.current;

            const telemetry = livenessTrackerRef.current.update(video, tracked.landmarks, {
              employeeKey: activeMatch?.employee?.id ?? null,
              requireBoth: livenessMode === 'strict',
              mirrored,
            });

            const livenessOk = livenessMode === 'off' ? true : telemetry.livenessVerified;

            // Always draw smooth 20+ FPS canvas overlay without waiting for React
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
                  livenessVerified: livenessMode === 'off' ? undefined : livenessOk,
                  leftIrisPoint: telemetry.leftIrisPoint,
                  rightIrisPoint: telemetry.rightIrisPoint,
                },
              ],
              mirrored
            );

            // Sync React UI only on discrete events or every 260ms to keep clicks instant
            const discreteKey = `${activeMatch?.employee?.id ?? 'none'}|${Boolean(activeMatch?.matched)}|${telemetry.blinkCount}|${telemetry.irisMotionVerified}|${telemetry.livenessVerified}|${telemetry.spoofWarning}|${telemetry.gazeDirection}`;
            if (
              discreteKey !== lastDiscreteKeyRef.current ||
              nowMs - lastUiSyncRef.current >= 260
            ) {
              lastDiscreteKeyRef.current = discreteKey;
              lastUiSyncRef.current = nowMs;
              setFaceDetected(true);
              setLightingQuality(tracked.lightingQuality);
              setCurrentMatch(activeMatch);
              setIrisTelemetry(telemetry);
            }

            if (
              autoRecord &&
              activeMatch?.matched &&
              activeMatch.employee &&
              livenessOk &&
              !recording
            ) {
              const empId = activeMatch.employee.id;
              const lastLogged = lastAutoLogRef.current[empId] ?? 0;
              if (nowMs - lastLogged > 5000) {
                lastAutoLogRef.current[empId] = nowMs;
                const note =
                  livenessMode === 'off'
                    ? 'Auto-logged via webcam'
                    : `Liveness verified (${telemetry.blinkCount} blink, gaze ${telemetry.gazeDirection})`;
                void handleConfirmMatch(activeMatch, 'webcam_face', note);
              }
            }
          }
        } catch {
          // ignore transient frame error
        }
      }

      if (!cancelled) {
        timerId = window.setTimeout(tick, detectorMode === 'fast' ? 32 : 45);
      }
    };

    timerId = window.setTimeout(tick, 45);
    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [
    cameraActive,
    modelsState,
    inputMode,
    detectorMode,
    livenessMode,
    mirrored,
    activeEmployees,
    meta.confidenceThreshold,
    autoRecord,
    recording,
    handleConfirmMatch,
    resetTrackingSession,
    videoDims.w,
    videoDims.h,
  ]);

  const analyzePhotoUrl = async (url: string, label: string) => {
    setPhotoPreviewUrl(url);
    setPhotoLabel(label);
    setPhotoAnalyzing(true);
    setScanError(null);
    setCurrentMatch(null);
    setFaceDetected(false);

    try {
      await ensureFaceModelsLoaded();
      const img = new Image();
      img.crossOrigin = 'anonymous';
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error('Could not decode selected photo.'));
        img.src = url;
      });

      const detected = await detectSingleFaceWithDescriptor(img, 'accurate');
      if (!detected) {
        setFaceDetected(false);
        setScanError(
          'No clear face detected in this image. Please use a front-facing portrait.'
        );
        return;
      }

      setFaceDetected(true);
      setLightingQuality(detected.lightingQuality);
      const outcome = findBestEmployeeMatch(
        detected.descriptor,
        activeEmployees,
        meta.confidenceThreshold
      );
      setCurrentMatch(outcome);
    } catch (err) {
      setScanError(err instanceof Error ? err.message : 'Failed to analyze photo.');
    } finally {
      setPhotoAnalyzing(false);
    }
  };

  const handlePhotoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        void analyzePhotoUrl(reader.result, file.name);
      }
    };
    reader.readAsDataURL(file);
  };

  const matchedEmployeeTodayLog = useMemo(() => {
    if (!currentMatch?.employee) return null;
    return todayLogs.find((l) => l.employeeId === currentMatch.employee?.id) ?? null;
  }, [currentMatch, todayLogs]);

  const isLivenessSatisfied =
    inputMode === 'photo' ||
    livenessMode === 'off' ||
    Boolean(irisTelemetry?.livenessVerified);

  const canConfirmPunch =
    Boolean(currentMatch?.matched && currentMatch.employee) &&
    isLivenessSatisfied &&
    !recording &&
    !matchedEmployeeTodayLog?.checkOutTime &&
    !(scanActionMode === 'check_out' && !matchedEmployeeTodayLog) &&
    !(scanActionMode === 'check_in' && Boolean(matchedEmployeeTodayLog));

  const actionButtonLabel = useMemo(() => {
    if (recording) return 'Recording...';
    if (!currentMatch?.employee) return 'Waiting for Match';
    if (matchedEmployeeTodayLog?.checkOutTime) return 'Shift Completed Today';
    if (scanActionMode === 'check_in' && matchedEmployeeTodayLog) {
      return `Already Checked In (${matchedEmployeeTodayLog.checkInTime})`;
    }
    if (scanActionMode === 'check_out' && !matchedEmployeeTodayLog) {
      return 'Not Checked In Yet Today';
    }
    if (!isLivenessSatisfied) return 'Blink & Move Eyes to Unlock';
    return matchedEmployeeTodayLog
      ? `Check Out · ${currentMatch.employee.fullName}`
      : `Check In · ${currentMatch.employee.fullName}`;
  }, [
    currentMatch,
    isLivenessSatisfied,
    matchedEmployeeTodayLog,
    recording,
    scanActionMode,
  ]);

  const triggerPunch = () => {
    if (!currentMatch || !canConfirmPunch) return;
    const note =
      inputMode === 'camera' && livenessMode !== 'off' && irisTelemetry
        ? `Liveness verified (${irisTelemetry.blinkCount} blink, gaze ${irisTelemetry.gazeDirection})`
        : '';
    void handleConfirmMatch(
      currentMatch,
      inputMode === 'camera' ? 'webcam_face' : 'photo_face',
      note
    );
  };

  return (
    <div className="space-y-6">
      {/* Header Controls Strip */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setInputMode('camera')}
              className={`flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                inputMode === 'camera'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Camera className="w-3.5 h-3.5" />
              Live Camera Scan
            </button>
            <button
              type="button"
              onClick={() => setInputMode('photo')}
              className={`flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                inputMode === 'photo'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Upload className="w-3.5 h-3.5" />
              Photo Verification
            </button>
          </div>

          {inputMode === 'camera' && (
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => setDetectorMode('accurate')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  detectorMode === 'accurate'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Balanced (Laptop/Phone)
              </button>
              <button
                type="button"
                onClick={() => setDetectorMode('fast')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  detectorMode === 'fast'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Turbo (Low CPU)
              </button>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {(
              [
                ['auto', 'Auto In / Out'],
                ['check_in', 'Check In'],
                ['check_out', 'Check Out'],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => setScanActionMode(val)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  scanActionMode === val
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {inputMode === 'camera' && (
            <>
              <select
                value={livenessMode}
                onChange={(e) => {
                  setLivenessMode(e.target.value as 'standard' | 'strict' | 'off');
                  livenessTrackerRef.current.reset(null);
                }}
                aria-label="Eye and iris anti-spoofing mode"
                className="px-3 py-2 text-xs font-medium border border-slate-200 rounded-lg bg-white text-slate-700 focus:outline-none focus:border-blue-600"
              >
                <option value="strict">Anti-Spoof: Blink + Iris Motion</option>
                <option value="standard">Anti-Spoof: Blink or Iris Motion</option>
                <option value="off">Anti-Spoof: Disabled</option>
              </select>

              <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer select-none px-3 py-2 border border-slate-200 rounded-lg bg-white hover:bg-slate-50">
                <input
                  type="checkbox"
                  checked={autoRecord}
                  onChange={(e) => setAutoRecord(e.target.checked)}
                  className="rounded border-slate-300 text-blue-700 focus:ring-blue-600"
                />
                Auto-log
              </label>

              <button
                type="button"
                onClick={() => setSoundEnabled((s) => !s)}
                title={soundEnabled ? 'Mute chime' : 'Enable chime'}
                className="p-2 border border-slate-200 rounded-lg bg-white hover:bg-slate-50 text-slate-600 cursor-pointer"
              >
                {soundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
              </button>
            </>
          )}
        </div>
      </div>

      {activeEmployees.length === 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <AlertCircle className="w-5 h-5 text-amber-700 shrink-0" />
            <div>
              <p className="text-sm font-semibold text-amber-950">
                No enrolled employee facial profiles found
              </p>
              <p className="text-xs text-amber-800 mt-0.5">
                Enroll employees or load the sample workforce from the Dashboard before scanning faces.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onNavigateEmployees}
            className="px-4 py-2 text-xs font-semibold text-amber-950 bg-white border border-amber-300 rounded-lg hover:bg-amber-100 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            Go to Employee Enrollment
          </button>
        </div>
      )}

      {/* Main Kiosk Split */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Optical Scanner / Photo Viewport */}
        <div className="xl:col-span-7 bg-slate-950 border border-slate-800 rounded-xl overflow-hidden text-slate-100">
          <div className="px-4 sm:px-5 py-3.5 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-xs font-medium text-slate-300">
              <ScanFace className="w-4 h-4 text-blue-400 shrink-0" />
              <span>
                {inputMode === 'camera'
                  ? cameraActive
                    ? 'Optical Feed Active'
                    : 'Optical Feed Standby'
                  : 'Static Portrait Biometric Scanner'}
              </span>
              <span aria-hidden="true" className="text-slate-600">
                ·
              </span>
              <span className="font-mono tabular-nums text-slate-400">
                Threshold {meta.confidenceThreshold}%
              </span>
              {cameraActive && (
                <>
                  <span aria-hidden="true" className="text-slate-600 hidden sm:inline">
                    ·
                  </span>
                  <span className="hidden sm:inline text-slate-400">
                    {formatLightingLabel(lightingQuality)}
                  </span>
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {modelsState === 'loading' && (
                <span className="text-xs text-amber-300 font-mono">
                  Loading neural weights...
                </span>
              )}

              {inputMode === 'camera' && cameraActive && (
                <>
                  {videoDevices.length > 1 && (
                    <select
                      value={selectedDeviceId}
                      onChange={(e) => {
                        const id = e.target.value;
                        setSelectedDeviceId(id);
                        void startCamera(id);
                      }}
                      aria-label="Select camera device"
                      className="px-2.5 py-1.5 text-xs bg-slate-900 border border-slate-700 text-slate-200 rounded-lg max-w-[150px] truncate"
                    >
                      <option value="">Default Camera</option>
                      {videoDevices.map((dev, idx) => (
                        <option key={dev.deviceId} value={dev.deviceId}>
                          {dev.label || `Camera ${idx + 1}`}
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
                    title="Switch Front / Back Camera"
                    className="p-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg transition-colors cursor-pointer"
                  >
                    <SwitchCamera className="w-4 h-4" />
                  </button>

                  <button
                    type="button"
                    onClick={() => setMirrored((m) => !m)}
                    title="Mirror Video"
                    className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                      mirrored
                        ? 'bg-slate-700 text-white'
                        : 'bg-slate-800 text-slate-400 hover:text-white'
                    }`}
                  >
                    <FlipHorizontal2 className="w-4 h-4" />
                  </button>

                  <button
                    type="button"
                    onClick={resetTrackingSession}
                    title="Reset Liveness & Next Person"
                    className="p-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg transition-colors cursor-pointer"
                  >
                    <RotateCcw className="w-4 h-4" />
                  </button>
                </>
              )}

              {modelsState === 'ready' && inputMode === 'camera' && (
                <button
                  type="button"
                  onClick={() => (cameraActive ? stopCamera() : void startCamera())}
                  className={`flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    cameraActive
                      ? 'bg-red-600 hover:bg-red-700 text-white'
                      : 'bg-blue-600 hover:bg-blue-700 text-white'
                  }`}
                >
                  {cameraActive ? (
                    <>
                      <VideoOff className="w-3.5 h-3.5" />
                      Stop Camera
                    </>
                  ) : (
                    <>
                      <Video className="w-3.5 h-3.5" />
                      Start Camera
                    </>
                  )}
                </button>
              )}
            </div>
          </div>

          {inputMode === 'camera' ? (
            <div
              className="relative w-full bg-slate-900 flex items-center justify-center overflow-hidden mx-auto max-h-[540px]"
              style={{
                aspectRatio: cameraActive
                  ? `${videoDims.w} / ${videoDims.h}`
                  : '16 / 10',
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
                <div className="p-6 sm:p-8 text-center max-w-md space-y-4">
                  <div className="w-14 h-14 mx-auto rounded-xl bg-slate-800 border border-slate-700 flex items-center justify-center text-slate-300">
                    <Camera className="w-7 h-7" />
                  </div>
                  <div>
                    <h3 className="text-base font-semibold text-white">
                      {cameraError ? 'Camera Access Unavailable' : 'Start Live Camera Terminal'}
                    </h3>
                    <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
                      {cameraError
                        ? cameraError
                        : 'Low-latency tracking for laptop webcams and phones with instant check-in/out and live eye/iris anti-spoofing.'}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                    <button
                      type="button"
                      onClick={() => void startCamera()}
                      disabled={modelsState !== 'ready'}
                      className="px-4 py-2 text-xs font-semibold bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      {modelsState === 'ready' ? 'Enable Camera' : 'Preparing Models...'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setInputMode('photo')}
                      className="px-4 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      Use Photo Verification
                    </button>
                  </div>
                </div>
              )}

              {modelsState === 'error' && modelsError && (
                <div className="absolute bottom-4 left-4 right-4 bg-red-950/90 border border-red-700 text-red-100 px-4 py-3 rounded-lg text-xs">
                  {modelsError}
                </div>
              )}
            </div>
          ) : (
            <div className="p-6 space-y-6 bg-slate-900 min-h-[380px] flex flex-col justify-between">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-center">
                <div className="aspect-square rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-center overflow-hidden">
                  {photoPreviewUrl ? (
                    <img
                      src={photoPreviewUrl}
                      alt={photoLabel || 'Verification frame'}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="text-center p-6 space-y-2">
                      <Upload className="w-8 h-8 text-slate-500 mx-auto" />
                      <p className="text-xs text-slate-400">
                        Upload a portrait photo or pick a sample frame on the right to run biometric matching.
                      </p>
                    </div>
                  )}
                </div>

                <div className="space-y-4">
                  <div>
                    <h3 className="text-sm font-semibold text-white">
                      Upload Photo to Clock In / Out
                    </h3>
                    <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                      Extracts a 128-D facial embedding from any JPEG or PNG image and compares it against enrolled employees in Firestore.
                    </p>
                  </div>

                  <label className="inline-flex items-center gap-2 px-4 py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded-lg cursor-pointer transition-colors">
                    <Upload className="w-3.5 h-3.5" />
                    <span>{photoAnalyzing ? 'Analyzing Face...' : 'Choose Portrait Image'}</span>
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={handlePhotoUpload}
                      className="hidden"
                    />
                  </label>

                  {activeEmployees.length > 0 && (
                    <div className="pt-3 border-t border-slate-800 space-y-2.5">
                      <p className="text-xs font-medium text-slate-400">
                        Quick test with enrolled employee portrait
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {activeEmployees.slice(0, 5).map((emp) => (
                          <button
                            key={emp.id}
                            type="button"
                            disabled={!emp.avatarUrl || photoAnalyzing}
                            onClick={() => void analyzePhotoUrl(emp.avatarUrl, emp.fullName)}
                            className="flex items-center gap-2 px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg text-xs text-slate-200 transition-colors cursor-pointer disabled:opacity-40"
                          >
                            <EmployeeAvatar src={emp.avatarUrl} name={emp.fullName} size="sm" />
                            <span className="truncate max-w-[110px]">{emp.fullName}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Direct Inline Quick-Punch Bar under Viewfinder */}
          <div className="px-4 sm:px-5 py-3 bg-slate-950 border-t border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="text-slate-400 min-w-0 truncate">
              {faceDetected
                ? currentMatch?.matched && currentMatch.employee
                  ? `${currentMatch.employee.fullName} · ${currentMatch.confidence.toFixed(1)}% match`
                  : 'Face detected · Matching identity'
                : 'Awaiting face inside frame'}
            </div>

            {currentMatch?.matched && currentMatch.employee ? (
              <button
                type="button"
                disabled={!canConfirmPunch}
                onClick={triggerPunch}
                className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-800 disabled:text-slate-400 text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                {actionButtonLabel}
              </button>
            ) : (
              <span className="font-mono tabular-nums text-slate-500">
                {cameraActive ? `${videoDims.w}×${videoDims.h}` : `${activeEmployees.length} enrolled`}
              </span>
            )}
          </div>
        </div>

        {/* Right: Eye/Iris Liveness + Recognition Match + Attendance Confirmation */}
        <div className="xl:col-span-5 space-y-6">
          {/* Live Eye & Iris Anti-Spoofing Panel */}
          {inputMode === 'camera' && livenessMode !== 'off' && (
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div className="flex items-center gap-2">
                  <Eye className="w-4 h-4 text-blue-700" />
                  <h2 className="text-sm font-semibold text-slate-900">
                    Eye & Iris Liveness Guard
                  </h2>
                </div>
                <span
                  className={`text-xs font-semibold flex items-center gap-1 ${
                    irisTelemetry?.livenessVerified
                      ? 'text-emerald-700'
                      : irisTelemetry?.spoofWarning
                        ? 'text-red-700'
                        : 'text-amber-700'
                  }`}
                >
                  {irisTelemetry?.livenessVerified ? (
                    <>
                      <ShieldCheck className="w-3.5 h-3.5" />
                      Live Human Verified
                    </>
                  ) : irisTelemetry?.spoofWarning ? (
                    <>
                      <ShieldAlert className="w-3.5 h-3.5" />
                      Static Frame Blocked
                    </>
                  ) : (
                    <span>Awaiting Eye Motion</span>
                  )}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-1">
                  <div className="flex items-center justify-between text-slate-500">
                    <span>Eye Blink (EAR)</span>
                    <span className="font-mono tabular-nums">
                      {irisTelemetry ? irisTelemetry.avgEar.toFixed(2) : '—'}
                    </span>
                  </div>
                  <p
                    className={`font-semibold flex items-center gap-1.5 ${
                      irisTelemetry?.blinkVerified ? 'text-emerald-700' : 'text-slate-700'
                    }`}
                  >
                    <CheckCircle2
                      className={`w-3.5 h-3.5 ${
                        irisTelemetry?.blinkVerified ? 'text-emerald-600' : 'text-slate-300'
                      }`}
                    />
                    <span className="font-mono tabular-nums">
                      {irisTelemetry ? `${irisTelemetry.blinkCount} blink(s)` : '0 blinks'}
                    </span>
                  </p>
                </div>

                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-1">
                  <div className="flex items-center justify-between text-slate-500">
                    <span>Iris Gaze</span>
                    <span className="font-mono">
                      {irisTelemetry ? irisTelemetry.gazeDirection : '—'}
                    </span>
                  </div>
                  <p
                    className={`font-semibold flex items-center gap-1.5 ${
                      irisTelemetry?.irisMotionVerified ? 'text-emerald-700' : 'text-slate-700'
                    }`}
                  >
                    <CheckCircle2
                      className={`w-3.5 h-3.5 ${
                        irisTelemetry?.irisMotionVerified ? 'text-emerald-600' : 'text-slate-300'
                      }`}
                    />
                    <span>
                      {irisTelemetry?.irisMotionVerified ? 'Motion Verified' : 'Move Eyes'}
                    </span>
                  </p>
                </div>
              </div>

              <p
                className={`text-xs ${
                  irisTelemetry?.spoofWarning ? 'text-red-700 font-medium' : 'text-slate-600'
                }`}
              >
                {irisTelemetry?.spoofWarning
                  ? 'No natural eye blink or iris movement detected — static photos and screen replays are blocked. Blink and glance left or right.'
                  : irisTelemetry?.statusMessage ??
                    'Start the camera and blink naturally or move your eyes slightly to verify liveness.'}
              </p>
            </div>
          )}

          {/* Active Match Panel */}
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
            <div className="flex items-center justify-between border-b border-slate-100 pb-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Biometric Verification
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Instant check-in and check-out terminal
                </p>
              </div>
              {photoAnalyzing && (
                <RefreshCw className="w-4 h-4 text-blue-700 animate-spin" />
              )}
            </div>

            {scanError && (
              <div className="p-3.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{scanError}</span>
              </div>
            )}

            {currentMatch?.matched && currentMatch.employee ? (
              <div className="space-y-5">
                <div className="flex items-center gap-4">
                  <EmployeeAvatar
                    src={currentMatch.employee.avatarUrl}
                    name={currentMatch.employee.fullName}
                    size="xl"
                  />
                  <div className="min-w-0 flex-1">
                    <div
                      className={`flex items-center gap-2 text-xs font-semibold ${
                        isLivenessSatisfied ? 'text-emerald-700' : 'text-blue-700'
                      }`}
                    >
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      <span>
                        {isLivenessSatisfied
                          ? 'Identity & Liveness Verified'
                          : 'Face Matched · Complete Eye Check'}
                      </span>
                    </div>
                    <h3 className="text-lg font-bold text-slate-900 truncate mt-0.5">
                      {currentMatch.employee.fullName}
                    </h3>
                    <p className="text-xs text-slate-500 truncate">
                      {currentMatch.employee.employeeCode} · {currentMatch.employee.department} ·{' '}
                      {currentMatch.employee.jobTitle}
                    </p>
                  </div>
                </div>

                {/* Confidence & Shift Window */}
                <div className="grid grid-cols-2 gap-4 pt-3 border-t border-slate-100">
                  <div>
                    <span className="text-xs text-slate-500">Match Confidence</span>
                    <p className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                      {currentMatch.confidence.toFixed(1)}%
                    </p>
                  </div>
                  <div>
                    <span className="text-xs text-slate-500">Shift Window</span>
                    <p className="text-sm font-semibold font-mono tabular-nums text-slate-900 mt-1.5">
                      {currentMatch.employee.shiftStart} – {currentMatch.employee.shiftEnd}
                    </p>
                  </div>
                </div>

                {/* Today Status Context */}
                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700 flex items-center justify-between">
                  <span>Today&apos;s Status</span>
                  <span className="font-semibold font-mono tabular-nums">
                    {matchedEmployeeTodayLog
                      ? matchedEmployeeTodayLog.checkOutTime
                        ? `Checked Out (${matchedEmployeeTodayLog.checkInTime} – ${matchedEmployeeTodayLog.checkOutTime})`
                        : `Checked In at ${matchedEmployeeTodayLog.checkInTime}`
                      : 'Not yet checked in'}
                  </span>
                </div>

                <button
                  type="button"
                  disabled={!canConfirmPunch}
                  onClick={triggerPunch}
                  className="w-full py-2.5 px-4 bg-blue-700 hover:bg-blue-800 disabled:bg-slate-200 disabled:text-slate-500 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer flex items-center justify-center gap-2"
                >
                  <UserCheck className="w-4 h-4" />
                  <span>{actionButtonLabel}</span>
                </button>
              </div>
            ) : (
              <div className="py-7 text-center space-y-2">
                <ScanFace className="w-9 h-9 text-slate-300 mx-auto" />
                <p className="text-sm font-medium text-slate-700">
                  {faceDetected
                    ? 'Face detected below verification threshold'
                    : 'Waiting for facial scan'}
                </p>
                <p className="text-xs text-slate-500 max-w-xs mx-auto">
                  {faceDetected && currentMatch
                    ? `Closest score was ${currentMatch.confidence.toFixed(1)}% (requires ${meta.confidenceThreshold}%). Ensure front lighting or re-enroll via webcam.`
                    : 'Start the camera or select a portrait image to verify employee identity.'}
                </p>
              </div>
            )}

            {lastReceipt && (
              <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-lg space-y-1">
                <div className="flex items-center justify-between text-xs font-semibold text-emerald-900">
                  <span className="flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 text-emerald-700" />
                    {lastReceipt.action === 'checked_in'
                      ? 'Check-In Recorded'
                      : lastReceipt.action === 'checked_out'
                        ? 'Check-Out Recorded'
                        : 'Shift Already Completed'}
                  </span>
                  <span className="font-mono tabular-nums">{lastReceipt.timestamp}</span>
                </div>
                {lastReceipt.log && (
                  <p className="text-xs text-emerald-800">
                    {lastReceipt.employee.fullName} ({lastReceipt.employee.employeeCode}) ·{' '}
                    {getStatusLabel(lastReceipt.log.status)}
                    {lastReceipt.log.workMinutes > 0
                      ? ` · ${formatDuration(lastReceipt.log.workMinutes)}`
                      : ''}
                  </p>
                )}
              </div>
            )}
          </div>

          <TodayActivityCard todayLogs={todayLogs} />
        </div>
      </div>
    </div>
  );
}
