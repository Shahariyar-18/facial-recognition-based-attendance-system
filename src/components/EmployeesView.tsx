import {
  AlertCircle,
  Camera,
  CheckCircle2,
  Edit3,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { EnrollEmployeeInput } from '../hooks/useAttendanceData';
import {
  averageDescriptors,
  createCompactThumbnail,
  detectSingleFaceWithDescriptor,
  ensureFaceModelsLoaded,
} from '../lib/faceEngine';
import {
  BLUEPRINT_LIMITS,
  DEPARTMENTS,
  type Department,
  type EmployeeRecord,
  type WorkspaceMeta,
} from '../types/attendance';
import { EmployeeAvatar } from './EmployeeAvatar';

interface EmployeesViewProps {
  employees: EmployeeRecord[];
  meta: WorkspaceMeta;
  onEnroll: (input: EnrollEmployeeInput) => Promise<string>;
  onUpdate: (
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
  ) => Promise<void>;
  onDelete: (employeeId: string) => Promise<void>;
}

export function EmployeesView({
  employees,
  meta,
  onEnroll,
  onUpdate,
  onDelete,
}: EmployeesViewProps) {
  const [search, setSearch] = useState('');
  const [deptFilter, setDeptFilter] = useState('ALL');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingEmployee, setEditingEmployee] = useState<EmployeeRecord | null>(null);

  // Form fields
  const [employeeCode, setEmployeeCode] = useState('');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [department, setDepartment] = useState<Department>('Engineering');
  const [jobTitle, setJobTitle] = useState('');
  const [shiftStart, setShiftStart] = useState(meta.standardShiftStart);
  const [shiftEnd, setShiftEnd] = useState(meta.standardShiftEnd);
  const [avatarUrl, setAvatarUrl] = useState('');
  const [faceDescriptor, setFaceDescriptor] = useState<number[] | null>(null);
  const [captureScore, setCaptureScore] = useState<number | null>(null);

  // Capture mode
  const [captureMode, setCaptureMode] = useState<'photo' | 'webcam'>('photo');
  const [webcamActive, setWebcamActive] = useState(false);
  const [captureBusy, setCaptureBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const stopWebcam = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setWebcamActive(false);
  }, []);

  useEffect(() => {
    if (!modalOpen || captureMode !== 'webcam') {
      stopWebcam();
    }
    return () => stopWebcam();
  }, [modalOpen, captureMode, stopWebcam]);

  const openEnrollModal = () => {
    setEditingEmployee(null);
    const nextNum = 1001 + employees.length;
    setEmployeeCode(`EMP-${nextNum}`);
    setFullName('');
    setEmail('');
    setDepartment('Engineering');
    setJobTitle('');
    setShiftStart(meta.standardShiftStart);
    setShiftEnd(meta.standardShiftEnd);
    setAvatarUrl('');
    setFaceDescriptor(null);
    setCaptureScore(null);
    setFormError(null);
    setCaptureMode('photo');
    setModalOpen(true);
  };

  const openEditModal = (emp: EmployeeRecord) => {
    setEditingEmployee(emp);
    setEmployeeCode(emp.employeeCode);
    setFullName(emp.fullName);
    setEmail(emp.email);
    setDepartment(emp.department);
    setJobTitle(emp.jobTitle);
    setShiftStart(emp.shiftStart);
    setShiftEnd(emp.shiftEnd);
    setAvatarUrl(emp.avatarUrl);
    setFaceDescriptor(emp.faceDescriptor);
    setCaptureScore(null);
    setFormError(null);
    setCaptureMode('photo');
    setModalOpen(true);
  };

  const startWebcam = async () => {
    setFormError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setFormError('Camera API unavailable. Please upload a portrait photo instead.');
      return;
    }
    try {
      await ensureFaceModelsLoaded();
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'user',
          width: { ideal: 1280, min: 480 },
          height: { ideal: 720, min: 360 },
        },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setWebcamActive(true);
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Unable to access webcam for enrollment.'
      );
    }
  };

  const captureFromWebcam = async () => {
    const video = videoRef.current;
    if (!video || video.readyState < 2) return;
    setCaptureBusy(true);
    setFormError(null);
    try {
      // Capture up to 3 consecutive frames for noise-free laptop/phone enrollment
      const samples: number[][] = [];
      let bestBox: { x: number; y: number; width: number; height: number } | undefined;
      let bestScore = 0;

      for (let i = 0; i < 3; i++) {
        const detected = await detectSingleFaceWithDescriptor(video, 'accurate');
        if (detected) {
          samples.push(detected.descriptor);
          if (detected.score >= bestScore) {
            bestScore = detected.score;
            bestBox = detected.box;
          }
        }
        if (i < 2) {
          await new Promise((r) => setTimeout(r, 140));
        }
      }

      if (samples.length === 0) {
        setFormError('No clear face detected in frame. Look directly at the camera and retry.');
        return;
      }

      const averaged = averageDescriptors(samples);
      const thumb = createCompactThumbnail(video, bestBox);
      setFaceDescriptor(averaged);
      setAvatarUrl(thumb);
      setCaptureScore(Math.round(bestScore * 1000) / 10);
      stopWebcam();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to extract facial descriptor.');
    } finally {
      setCaptureBusy(false);
    }
  };

  const handlePhotoSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFormError(null);
    setCaptureBusy(true);

    const reader = new FileReader();
    reader.onload = async () => {
      try {
        if (typeof reader.result !== 'string') return;
        await ensureFaceModelsLoaded();
        const img = new Image();
        await new Promise<void>((resolve, reject) => {
          img.onload = () => resolve();
          img.onerror = () => reject(new Error('Could not load selected image.'));
          img.src = reader.result as string;
        });

        const detected = await detectSingleFaceWithDescriptor(img);
        if (!detected) {
          setFormError('No clear front-facing face detected in this photo.');
          return;
        }
        const thumb = createCompactThumbnail(img, detected.box);
        setFaceDescriptor(detected.descriptor);
        setAvatarUrl(thumb);
        setCaptureScore(Math.round(detected.score * 1000) / 10);
      } catch (err) {
        setFormError(err instanceof Error ? err.message : 'Failed to process photo.');
      } finally {
        setCaptureBusy(false);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const cleanCode = employeeCode.trim().toUpperCase();
    const cleanName = fullName.trim();
    const cleanEmail = email.trim();
    const cleanJob = jobTitle.trim();

    if (!BLUEPRINT_LIMITS.EMPLOYEE_CODE_REGEX.test(cleanCode) || cleanCode.length < 2) {
      setFormError('Employee code must use uppercase letters, numbers, or hyphens (e.g. EMP-1006).');
      return;
    }
    if (cleanName.length < 2 || cleanName.length > BLUEPRINT_LIMITS.MAX_NAME_LEN) {
      setFormError('Full name must be between 2 and 80 characters.');
      return;
    }
    if (!cleanEmail.includes('@') || cleanEmail.length < 5) {
      setFormError('Please enter a valid corporate email address.');
      return;
    }
    if (cleanJob.length < 2) {
      setFormError('Please enter a job title.');
      return;
    }
    if (!BLUEPRINT_LIMITS.TIME_HHMM_REGEX.test(shiftStart) || !BLUEPRINT_LIMITS.TIME_HHMM_REGEX.test(shiftEnd)) {
      setFormError('Shift times must be in HH:MM format.');
      return;
    }
    if (!faceDescriptor || faceDescriptor.length !== 128) {
      setFormError('Please capture a biometric facial descriptor via webcam or portrait photo before saving.');
      return;
    }

    setSaving(true);
    try {
      if (editingEmployee) {
        await onUpdate(editingEmployee.id, {
          employeeCode: cleanCode,
          fullName: cleanName,
          email: cleanEmail,
          department,
          jobTitle: cleanJob,
          shiftStart,
          shiftEnd,
          avatarUrl,
          faceDescriptor,
        });
      } else {
        await onEnroll({
          employeeCode: cleanCode,
          fullName: cleanName,
          email: cleanEmail,
          department,
          jobTitle: cleanJob,
          shiftStart,
          shiftEnd,
          avatarUrl,
          faceDescriptor,
        });
      }
      setModalOpen(false);
      stopWebcam();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save employee record.');
    } finally {
      setSaving(false);
    }
  };

  const filteredEmployees = useMemo(() => {
    return employees.filter((emp) => {
      if (deptFilter !== 'ALL' && emp.department !== deptFilter) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        return (
          emp.fullName.toLowerCase().includes(q) ||
          emp.employeeCode.toLowerCase().includes(q) ||
          emp.email.toLowerCase().includes(q) ||
          emp.jobTitle.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [employees, deptFilter, search]);

  return (
    <div className="space-y-6">
      {/* Toolbar */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, code, or email..."
              className="pl-9 pr-3 py-2 text-xs border border-slate-200 rounded-lg bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 w-64"
            />
          </div>

          <select
            value={deptFilter}
            onChange={(e) => setDeptFilter(e.target.value)}
            className="px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white text-slate-700 focus:outline-none focus:border-blue-600"
          >
            <option value="ALL">All Departments</option>
            {DEPARTMENTS.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>

          <span className="text-xs text-slate-500 font-mono tabular-nums pl-1">
            {filteredEmployees.length} of {employees.length} employees
          </span>
        </div>

        <button
          type="button"
          onClick={openEnrollModal}
          className="flex items-center gap-2 px-4 py-2 bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          Enroll Employee
        </button>
      </div>

      {/* Employee Directory Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-600">
                <th className="py-3.5 px-6">Employee</th>
                <th className="py-3.5 px-4">Code</th>
                <th className="py-3.5 px-4">Department & Role</th>
                <th className="py-3.5 px-4">Shift Window</th>
                <th className="py-3.5 px-4">Face Biometrics</th>
                <th className="py-3.5 px-4">Status</th>
                <th className="py-3.5 px-6 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {filteredEmployees.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-slate-500">
                    No employees enrolled yet. Click &ldquo;Enroll Employee&rdquo; to register a facial profile.
                  </td>
                </tr>
              ) : (
                filteredEmployees.map((emp) => (
                  <tr key={emp.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-3.5 px-6">
                      <div className="flex items-center gap-3">
                        <EmployeeAvatar src={emp.avatarUrl} name={emp.fullName} size="md" />
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-900 text-sm truncate">
                            {emp.fullName}
                          </p>
                          <p className="text-slate-500 truncate">{emp.email}</p>
                        </div>
                      </div>
                    </td>
                    <td className="py-3.5 px-4 font-mono tabular-nums font-medium text-slate-800 whitespace-nowrap">
                      {emp.employeeCode}
                    </td>
                    <td className="py-3.5 px-4">
                      <p className="font-medium text-slate-900">{emp.department}</p>
                      <p className="text-slate-500">{emp.jobTitle}</p>
                    </td>
                    <td className="py-3.5 px-4 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                      {emp.shiftStart} – {emp.shiftEnd}
                    </td>
                    <td className="py-3.5 px-4 whitespace-nowrap">
                      {emp.faceDescriptor?.length === 128 ? (
                        <span className="inline-flex items-center gap-1.5 text-emerald-700 font-medium">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          128-D Enrolled
                        </span>
                      ) : (
                        <span className="text-amber-700 font-medium">Missing Vector</span>
                      )}
                    </td>
                    <td className="py-3.5 px-4 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() =>
                          void onUpdate(emp.id, {
                            status: emp.status === 'active' ? 'inactive' : 'active',
                          })
                        }
                        className={`font-semibold cursor-pointer hover:underline ${
                          emp.status === 'active' ? 'text-emerald-700' : 'text-slate-500'
                        }`}
                      >
                        {emp.status === 'active' ? 'Active' : 'Inactive'}
                      </button>
                    </td>
                    <td className="py-3.5 px-6 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openEditModal(emp)}
                          className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors cursor-pointer"
                          title="Edit Employee"
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                        {confirmDeleteId === emp.id ? (
                          <button
                            type="button"
                            onClick={() => {
                              void onDelete(emp.id);
                              setConfirmDeleteId(null);
                            }}
                            className="px-2 py-1 text-[11px] font-semibold text-white bg-red-600 hover:bg-red-700 rounded-md cursor-pointer"
                          >
                            Confirm
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(emp.id)}
                            className="p-1.5 text-slate-500 hover:text-red-700 hover:bg-red-50 rounded-md transition-colors cursor-pointer"
                            title="Remove Employee"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Enroll / Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white border border-slate-200 rounded-xl max-w-3xl w-full overflow-hidden my-8">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">
                {editingEmployee ? `Edit ${editingEmployee.fullName}` : 'Enroll New Employee'}
              </h2>
              <button
                type="button"
                onClick={() => {
                  setModalOpen(false);
                  stopWebcam();
                }}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-6 space-y-6">
              {formError && (
                <div className="p-3.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{formError}</span>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-12 gap-6">
                {/* Form Fields */}
                <div className="md:col-span-7 space-y-4">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Employee Code
                      </label>
                      <input
                        type="text"
                        required
                        maxLength={32}
                        value={employeeCode}
                        onChange={(e) => setEmployeeCode(e.target.value.toUpperCase())}
                        placeholder="EMP-1006"
                        className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg focus:outline-none focus:border-blue-600"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Department
                      </label>
                      <select
                        value={department}
                        onChange={(e) => setDepartment(e.target.value as Department)}
                        className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white focus:outline-none focus:border-blue-600"
                      >
                        {DEPARTMENTS.map((d) => (
                          <option key={d} value={d}>
                            {d}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Full Name
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={80}
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Jordan Mercer"
                      className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-blue-600"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Corporate Email
                    </label>
                    <input
                      type="email"
                      required
                      maxLength={120}
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="jordan.mercer@meridian.corp"
                      className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-blue-600"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Job Title
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={80}
                      value={jobTitle}
                      onChange={(e) => setJobTitle(e.target.value)}
                      placeholder="Senior Backend Engineer"
                      className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-blue-600"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Shift Start
                      </label>
                      <input
                        type="time"
                        required
                        value={shiftStart}
                        onChange={(e) => setShiftStart(e.target.value)}
                        className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg focus:outline-none focus:border-blue-600"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Shift End
                      </label>
                      <input
                        type="time"
                        required
                        value={shiftEnd}
                        onChange={(e) => setShiftEnd(e.target.value)}
                        className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg focus:outline-none focus:border-blue-600"
                      />
                    </div>
                  </div>
                </div>

                {/* Biometric Face Capture */}
                <div className="md:col-span-5 space-y-3 border-t md:border-t-0 md:border-l border-slate-200 pt-4 md:pt-0 md:pl-6">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-900">
                      Facial Enrollment
                    </span>
                    <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-md">
                      <button
                        type="button"
                        onClick={() => setCaptureMode('photo')}
                        className={`px-2 py-1 text-[11px] font-medium rounded cursor-pointer ${
                          captureMode === 'photo'
                            ? 'bg-white text-slate-900 shadow-sm'
                            : 'text-slate-600'
                        }`}
                      >
                        Photo
                      </button>
                      <button
                        type="button"
                        onClick={() => setCaptureMode('webcam')}
                        className={`px-2 py-1 text-[11px] font-medium rounded cursor-pointer ${
                          captureMode === 'webcam'
                            ? 'bg-white text-slate-900 shadow-sm'
                            : 'text-slate-600'
                        }`}
                      >
                        Webcam
                      </button>
                    </div>
                  </div>

                  <div className="aspect-square bg-slate-950 rounded-xl overflow-hidden border border-slate-200 flex items-center justify-center relative">
                    {captureMode === 'webcam' && webcamActive ? (
                      <video
                        ref={videoRef}
                        muted
                        playsInline
                        className="w-full h-full object-cover scale-x-[-1]"
                      />
                    ) : avatarUrl ? (
                      <img
                        src={avatarUrl}
                        alt={fullName || 'Captured portrait'}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="text-center p-4 space-y-1.5">
                        <Camera className="w-7 h-7 text-slate-500 mx-auto" />
                        <p className="text-[11px] text-slate-400">
                          Capture or upload a clear front-facing headshot
                        </p>
                      </div>
                    )}
                  </div>

                  {captureMode === 'photo' ? (
                    <label className="w-full flex items-center justify-center gap-2 px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold rounded-lg cursor-pointer transition-colors">
                      <Upload className="w-3.5 h-3.5" />
                      <span>{captureBusy ? 'Extracting Face...' : 'Upload Portrait Photo'}</span>
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        onChange={handlePhotoSelect}
                        className="hidden"
                      />
                    </label>
                  ) : (
                    <div className="flex gap-2">
                      {!webcamActive ? (
                        <button
                          type="button"
                          onClick={() => void startWebcam()}
                          className="w-full py-2 px-3 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg cursor-pointer"
                        >
                          Start Camera
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={captureBusy}
                          onClick={() => void captureFromWebcam()}
                          className="w-full py-2 px-3 bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold rounded-lg cursor-pointer"
                        >
                          {captureBusy ? 'Extracting...' : 'Capture Face Frame'}
                        </button>
                      )}
                    </div>
                  )}

                  {faceDescriptor?.length === 128 && (
                    <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded-lg text-[11px] text-emerald-800 flex items-center gap-2">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                      <span>
                        128-D facial vector ready
                        {captureScore ? ` (${captureScore}% detection)` : ''}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              <div className="pt-4 border-t border-slate-200 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setModalOpen(false);
                    stopWebcam();
                  }}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg cursor-pointer"
                >
                  {saving
                    ? 'Saving Profile...'
                    : editingEmployee
                      ? 'Save Changes'
                      : 'Complete Enrollment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
