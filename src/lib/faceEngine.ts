import * as faceapi from '@vladmandic/face-api';
import type { EmployeeRecord } from '../types/attendance';

export type DetectorMode = 'accurate' | 'fast';
export type LightingQuality = 'optimal' | 'low_light' | 'low_contrast' | 'overexposed';
export type GazeDirection = 'Center' | 'Left' | 'Right' | 'Up' | 'Down';

let modelsLoadPromise: Promise<void> | null = null;
let modelsLoaded = false;

export async function ensureFaceModelsLoaded(): Promise<void> {
  if (modelsLoaded) return;
  if (!modelsLoadPromise) {
    modelsLoadPromise = (async () => {
      try {
        // Prefer hardware-accelerated WebGL on laptops and phones when available
        const tf = (faceapi as unknown as { tf?: { setBackend?: (b: string) => Promise<void>; ready?: () => Promise<void>; getBackend?: () => string } }).tf;
        if (tf?.setBackend && tf?.getBackend?.() !== 'webgl') {
          await tf.setBackend('webgl').catch(() => undefined);
          await tf.ready?.().catch(() => undefined);
        }
      } catch {
        // Fallback to default backend
      }

      const modelPath = '/models';
      await Promise.all([
        faceapi.nets.ssdMobilenetv1.loadFromUri(modelPath),
        faceapi.nets.tinyFaceDetector.loadFromUri(modelPath),
        faceapi.nets.faceLandmark68Net.loadFromUri(modelPath),
        faceapi.nets.faceRecognitionNet.loadFromUri(modelPath),
      ]);
      modelsLoaded = true;
    })().catch((err) => {
      modelsLoadPromise = null;
      throw err;
    });
  }
  return modelsLoadPromise;
}

export function isFaceModelsReady(): boolean {
  return modelsLoaded;
}

export interface DetectedFaceResult {
  descriptor: number[];
  box: { x: number; y: number; width: number; height: number };
  landmarks: Array<{ x: number; y: number }>;
  score: number;
  lightingQuality: LightingQuality;
}

export interface TrackedLandmarksResult {
  box: { x: number; y: number; width: number; height: number };
  landmarks: Array<{ x: number; y: number }>;
  score: number;
  lightingQuality: LightingQuality;
  descriptor?: number[];
}

export interface IrisTelemetry {
  leftEar: number;
  rightEar: number;
  avgEar: number;
  openEarBaseline: number;
  isEyeClosed: boolean;
  blinkCount: number;
  leftIrisNorm: { x: number; y: number };
  rightIrisNorm: { x: number; y: number };
  leftIrisPoint: { x: number; y: number } | null;
  rightIrisPoint: { x: number; y: number } | null;
  gazeDirection: GazeDirection;
  irisSpanX: number;
  irisSpanY: number;
  irisMotionVerified: boolean;
  blinkVerified: boolean;
  livenessVerified: boolean;
  spoofWarning: boolean;
  statusMessage: string;
}

const SSD_OPTIONS = new faceapi.SsdMobilenetv1Options({
  minConfidence: 0.42,
  maxResults: 2,
});

const TINY_ACCURATE_OPTIONS = new faceapi.TinyFaceDetectorOptions({
  inputSize: 320,
  scoreThreshold: 0.36,
});

const TINY_FAST_OPTIONS = new faceapi.TinyFaceDetectorOptions({
  inputSize: 224,
  scoreThreshold: 0.35,
});

const TINY_LENIENT_OPTIONS = new faceapi.TinyFaceDetectorOptions({
  inputSize: 320,
  scoreThreshold: 0.24,
});

// Reusable offscreen canvases to avoid GC churn
let procCanvas: HTMLCanvasElement | null = null;
let captureCanvas: HTMLCanvasElement | null = null;
let lumaCanvas: HTMLCanvasElement | null = null;
let eyeCropCanvas: HTMLCanvasElement | null = null;

function getProcCanvas(): HTMLCanvasElement {
  if (!procCanvas) procCanvas = document.createElement('canvas');
  return procCanvas;
}

function getCaptureCanvas(): HTMLCanvasElement {
  if (!captureCanvas) captureCanvas = document.createElement('canvas');
  return captureCanvas;
}

function getLumaCanvas(): HTMLCanvasElement {
  if (!lumaCanvas) {
    lumaCanvas = document.createElement('canvas');
    lumaCanvas.width = 24;
    lumaCanvas.height = 24;
  }
  return lumaCanvas;
}

function getEyeCropCanvas(): HTMLCanvasElement {
  if (!eyeCropCanvas) {
    eyeCropCanvas = document.createElement('canvas');
    eyeCropCanvas.width = 40;
    eyeCropCanvas.height = 26;
  }
  return eyeCropCanvas;
}

interface NormalizedFrame {
  canvas: HTMLCanvasElement;
  scaleX: number;
  scaleY: number;
  lightingQuality: LightingQuality;
}

/**
 * GPU-friendly frame preparation without slow CSS ctx.filter software readbacks.
 * Uses additive/screen compositing for dark laptop rooms so frames stay fast.
 */
export function prepareNormalizedFrame(
  source: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement,
  maxDim = 448,
  checkLuma = true,
  useCaptureCanvas = false
): NormalizedFrame {
  const srcW =
    source instanceof HTMLVideoElement ? source.videoWidth : source.width;
  const srcH =
    source instanceof HTMLVideoElement ? source.videoHeight : source.height;

  const ratio = Math.min(1, maxDim / Math.max(srcW, srcH, 1));
  const dstW = Math.max(1, Math.round(srcW * ratio));
  const dstH = Math.max(1, Math.round(srcH * ratio));

  let lightingQuality: LightingQuality = 'optimal';
  let meanLuma = 128;

  if (checkLuma && srcW > 0 && srcH > 0) {
    const lc = getLumaCanvas();
    const lctx = lc.getContext('2d', { willReadFrequently: true });
    if (lctx) {
      lctx.drawImage(source, 0, 0, 24, 24);
      const data = lctx.getImageData(4, 4, 16, 16).data;
      let sum = 0;
      const count = data.length / 4;
      for (let i = 0; i < data.length; i += 4) {
        sum += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      }
      meanLuma = sum / count;
      if (meanLuma < 80) lightingQuality = 'low_light';
      else if (meanLuma > 215) lightingQuality = 'overexposed';
    }
  }

  const pc = useCaptureCanvas ? getCaptureCanvas() : getProcCanvas();
  if (pc.width !== dstW || pc.height !== dstH) {
    pc.width = dstW;
    pc.height = dstH;
  }
  const pctx = pc.getContext('2d');
  if (pctx) {
    pctx.globalCompositeOperation = 'source-over';
    pctx.globalAlpha = 1;
    pctx.drawImage(source, 0, 0, dstW, dstH);

    // Fast GPU-composited low-light boost (zero CPU pixel loop)
    if (lightingQuality === 'low_light') {
      pctx.globalCompositeOperation = 'screen';
      pctx.globalAlpha = meanLuma < 50 ? 0.55 : 0.35;
      pctx.drawImage(pc, 0, 0, dstW, dstH);
      pctx.globalCompositeOperation = 'source-over';
      pctx.globalAlpha = 1;
    }
  }

  return {
    canvas: pc,
    scaleX: srcW / dstW,
    scaleY: srcH / dstH,
    lightingQuality,
  };
}

export async function detectSingleFaceWithDescriptor(
  input: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement,
  mode: DetectorMode = 'accurate'
): Promise<DetectedFaceResult | null> {
  await ensureFaceModelsLoaded();
  const norm = prepareNormalizedFrame(input, 640, true, true);

  let detection = await faceapi
    .detectSingleFace(norm.canvas, mode === 'accurate' ? SSD_OPTIONS : TINY_ACCURATE_OPTIONS)
    .withFaceLandmarks(false)
    .withFaceDescriptor();

  if (!detection && mode === 'accurate') {
    detection = await faceapi
      .detectSingleFace(norm.canvas, TINY_ACCURATE_OPTIONS)
      .withFaceLandmarks(false)
      .withFaceDescriptor();
  }

  if (!detection) {
    detection = await faceapi
      .detectSingleFace(norm.canvas, TINY_LENIENT_OPTIONS)
      .withFaceLandmarks(false)
      .withFaceDescriptor();
  }

  if (!detection) return null;

  const descriptor = Array.from(detection.descriptor);
  if (descriptor.length !== 128 || !descriptor.every(Number.isFinite)) {
    return null;
  }

  const { x, y, width, height } = detection.detection.box;
  return {
    descriptor,
    box: {
      x: x * norm.scaleX,
      y: y * norm.scaleY,
      width: width * norm.scaleX,
      height: height * norm.scaleY,
    },
    landmarks: detection.landmarks.positions.map((p) => ({
      x: p.x * norm.scaleX,
      y: p.y * norm.scaleY,
    })),
    score: detection.detection.score,
    lightingQuality: norm.lightingQuality,
  };
}

/**
 * Lag-free hybrid video tracker:
 * - Always uses fast TinyFaceDetector (~15ms) for smooth 20+ FPS eye/iris tracking
 * - Falls back to SSD MobileNet only when Tiny misses consecutive frames or
 *   when explicitly needed, and extracts 128-D descriptors only when requested.
 */
export async function detectVideoFaceFrame(
  video: HTMLVideoElement,
  options: {
    mode: DetectorMode;
    withDescriptor: boolean;
    useSsdFallback?: boolean;
  }
): Promise<TrackedLandmarksResult | null> {
  await ensureFaceModelsLoaded();
  const maxDim = options.mode === 'accurate' ? 416 : 320;
  const norm = prepareNormalizedFrame(video, maxDim, options.withDescriptor);

  const detOpts =
    options.useSsdFallback && options.mode === 'accurate'
      ? SSD_OPTIONS
      : options.mode === 'accurate'
        ? TINY_ACCURATE_OPTIONS
        : TINY_FAST_OPTIONS;

  if (options.withDescriptor) {
    const det = await faceapi
      .detectSingleFace(norm.canvas, detOpts)
      .withFaceLandmarks(false)
      .withFaceDescriptor();
    if (!det) return null;

    return {
      box: {
        x: det.detection.box.x * norm.scaleX,
        y: det.detection.box.y * norm.scaleY,
        width: det.detection.box.width * norm.scaleX,
        height: det.detection.box.height * norm.scaleY,
      },
      landmarks: det.landmarks.positions.map((p) => ({
        x: p.x * norm.scaleX,
        y: p.y * norm.scaleY,
      })),
      score: det.detection.score,
      lightingQuality: norm.lightingQuality,
      descriptor: Array.from(det.descriptor),
    };
  }

  const det = await faceapi
    .detectSingleFace(norm.canvas, detOpts)
    .withFaceLandmarks(false);
  if (!det) return null;

  return {
    box: {
      x: det.detection.box.x * norm.scaleX,
      y: det.detection.box.y * norm.scaleY,
      width: det.detection.box.width * norm.scaleX,
      height: det.detection.box.height * norm.scaleY,
    },
    landmarks: det.landmarks.positions.map((p) => ({
      x: p.x * norm.scaleX,
      y: p.y * norm.scaleY,
    })),
    score: det.detection.score,
    lightingQuality: norm.lightingQuality,
  };
}

export function boxIoU(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number }
): number {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.width, b.x + b.width);
  const y2 = Math.min(a.y + a.height, b.y + b.height);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  if (inter <= 0) return 0;
  const union = a.width * a.height + b.width * b.height - inter;
  return union > 0 ? inter / union : 0;
}

export function euclideanDistance(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return Infinity;
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    const diff = a[i] - b[i];
    sum += diff * diff;
  }
  return Math.sqrt(sum);
}

export function averageDescriptors(descriptors: number[][]): number[] {
  if (descriptors.length === 0) return [];
  const len = descriptors[0].length;
  const mean = new Array<number>(len).fill(0);
  for (const desc of descriptors) {
    if (desc.length !== len) continue;
    for (let i = 0; i < len; i++) {
      mean[i] += desc[i];
    }
  }
  let normSq = 0;
  for (let i = 0; i < len; i++) {
    mean[i] /= descriptors.length;
    normSq += mean[i] * mean[i];
  }
  const norm = Math.sqrt(normSq) || 1;
  if (norm > 0 && Math.abs(norm - 1) > 0.25) {
    for (let i = 0; i < len; i++) {
      mean[i] /= norm;
    }
  }
  return mean;
}

export function distanceToConfidence(distance: number): number {
  if (!Number.isFinite(distance)) return 0;
  if (distance <= 0.28) {
    return Math.round((100 - (distance / 0.28) * 8) * 10) / 10;
  }
  if (distance <= 0.60) {
    const t = (distance - 0.28) / (0.60 - 0.28);
    return Math.round((92 - t * 37) * 10) / 10;
  }
  if (distance <= 0.85) {
    const t = (distance - 0.60) / (0.85 - 0.60);
    return Math.round((55 - t * 55) * 10) / 10;
  }
  return 0;
}

export interface FaceMatchOutcome {
  employee: EmployeeRecord | null;
  distance: number;
  confidence: number;
  matched: boolean;
}

export function findBestEmployeeMatch(
  descriptor: number[],
  employees: EmployeeRecord[],
  confidenceThreshold: number
): FaceMatchOutcome {
  let bestEmployee: EmployeeRecord | null = null;
  let bestDistance = Infinity;

  for (const emp of employees) {
    if (
      emp.status !== 'active' ||
      !Array.isArray(emp.faceDescriptor) ||
      emp.faceDescriptor.length !== 128
    ) {
      continue;
    }
    const dist = euclideanDistance(descriptor, emp.faceDescriptor);
    if (dist < bestDistance) {
      bestDistance = dist;
      bestEmployee = emp;
    }
  }

  const confidence = distanceToConfidence(bestDistance);
  const matched = Boolean(
    bestEmployee && confidence >= confidenceThreshold && bestDistance <= 0.60
  );

  return {
    employee: matched ? bestEmployee : null,
    distance: bestDistance,
    confidence,
    matched,
  };
}

// ============================================================================
// Real-Time Eye Aspect Ratio (EAR) & Iris Movement Liveness Engine
// ============================================================================

function ptDist(a: { x: number; y: number }, b: { x: number; y: number }): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.sqrt(dx * dx + dy * dy);
}

function computeEyeEAR(eyePts: Array<{ x: number; y: number }>): number {
  if (eyePts.length < 6) return 0.3;
  const v1 = ptDist(eyePts[1], eyePts[5]);
  const v2 = ptDist(eyePts[2], eyePts[4]);
  const h = ptDist(eyePts[0], eyePts[3]);
  if (h <= 1) return 0.3;
  return (v1 + v2) / (2 * h);
}

function locateIrisInEye(
  video: HTMLVideoElement,
  eyePts: Array<{ x: number; y: number }>
): { normX: number; normY: number; point: { x: number; y: number } | null } {
  if (eyePts.length < 6 || video.videoWidth === 0) {
    return { normX: 0, normY: 0, point: null };
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of eyePts) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }

  const eyeW = maxX - minX;
  const eyeH = maxY - minY;
  if (eyeW < 6 || eyeH < 2.5) {
    return { normX: 0, normY: 0, point: null };
  }

  const sx = Math.max(0, minX + eyeW * 0.14);
  const sy = Math.max(0, minY + eyeH * 0.12);
  const sw = Math.max(4, eyeW * 0.72);
  const sh = Math.max(3, eyeH * 0.76);

  const ec = getEyeCropCanvas();
  const ectx = ec.getContext('2d', { willReadFrequently: true });
  if (!ectx) return { normX: 0, normY: 0, point: null };

  ectx.drawImage(video, sx, sy, sw, sh, 0, 0, ec.width, ec.height);
  const imgData = ectx.getImageData(0, 0, ec.width, ec.height).data;

  const lumas = new Float32Array(ec.width * ec.height);
  let minL = 255;
  let maxL = 0;
  for (let i = 0; i < lumas.length; i++) {
    const idx = i * 4;
    const l = 0.299 * imgData[idx] + 0.587 * imgData[idx + 1] + 0.114 * imgData[idx + 2];
    lumas[i] = l;
    if (l < minL) minL = l;
    if (l > maxL) maxL = l;
  }

  const threshold = minL + (maxL - minL) * 0.30;
  let sumW = 0;
  let sumX = 0;
  let sumY = 0;

  for (let py = 2; py < ec.height - 2; py++) {
    for (let px = 2; px < ec.width - 2; px++) {
      const l = lumas[py * ec.width + px];
      if (l <= threshold) {
        const w = threshold - l + 1;
        sumW += w;
        sumX += px * w;
        sumY += py * w;
      }
    }
  }

  if (sumW <= 0) {
    return {
      normX: 0,
      normY: 0,
      point: { x: minX + eyeW / 2, y: minY + eyeH / 2 },
    };
  }

  const cxCrop = sumX / sumW;
  const cyCrop = sumY / sumW;

  const irisX = sx + (cxCrop / ec.width) * sw;
  const irisY = sy + (cyCrop / ec.height) * sh;

  const eyeCenterX = (eyePts[0].x + eyePts[3].x) / 2;
  const eyeCenterY = (eyePts[0].y + eyePts[3].y) / 2;

  const normX = Math.max(-1, Math.min(1, (irisX - eyeCenterX) / (eyeW * 0.32)));
  const normY = Math.max(-1, Math.min(1, (irisY - eyeCenterY) / Math.max(3, eyeH * 0.45)));

  return {
    normX,
    normY,
    point: { x: irisX, y: irisY },
  };
}

export class EyeIrisLivenessTracker {
  private openEarBaseline = 0.29;
  private baselineSamples = 0;
  private wasClosed = false;
  private closedFrames = 0;
  private blinkCount = 0;
  private irisHistory: Array<{ x: number; y: number }> = [];
  private activeSinceMs = 0;
  private trackedEmployeeKey: string | null = null;

  public reset(employeeKey: string | null = null) {
    this.openEarBaseline = 0.29;
    this.baselineSamples = 0;
    this.wasClosed = false;
    this.closedFrames = 0;
    this.blinkCount = 0;
    this.irisHistory = [];
    this.activeSinceMs = Date.now();
    this.trackedEmployeeKey = employeeKey;
  }

  public update(
    video: HTMLVideoElement,
    landmarks: Array<{ x: number; y: number }>,
    options: {
      employeeKey: string | null;
      requireBoth?: boolean;
      mirrored?: boolean;
    }
  ): IrisTelemetry {
    if (this.activeSinceMs === 0) {
      this.activeSinceMs = Date.now();
    }

    if (
      options.employeeKey &&
      this.trackedEmployeeKey &&
      options.employeeKey !== this.trackedEmployeeKey
    ) {
      this.reset(options.employeeKey);
    } else if (options.employeeKey && !this.trackedEmployeeKey) {
      this.trackedEmployeeKey = options.employeeKey;
    }

    const leftEye = landmarks.slice(36, 42);
    const rightEye = landmarks.slice(42, 48);
    const leftEar = computeEyeEAR(leftEye);
    const rightEar = computeEyeEAR(rightEye);
    const avgEar = (leftEar + rightEar) / 2;

    if (avgEar > 0.22 && !this.wasClosed) {
      if (this.baselineSamples < 20) {
        this.openEarBaseline =
          (this.openEarBaseline * this.baselineSamples + avgEar) /
          (this.baselineSamples + 1);
        this.baselineSamples++;
      } else {
        this.openEarBaseline = this.openEarBaseline * 0.94 + avgEar * 0.06;
      }
    }

    const closeThreshold = Math.min(0.23, Math.max(0.165, this.openEarBaseline * 0.78));
    const reopenThreshold = Math.min(0.26, Math.max(0.19, this.openEarBaseline * 0.87));

    let isEyeClosed = this.wasClosed;
    if (!this.wasClosed && avgEar < closeThreshold) {
      this.wasClosed = true;
      this.closedFrames = 1;
      isEyeClosed = true;
    } else if (this.wasClosed) {
      if (avgEar >= reopenThreshold) {
        if (this.closedFrames >= 1) {
          this.blinkCount++;
        }
        this.wasClosed = false;
        this.closedFrames = 0;
        isEyeClosed = false;
      } else {
        this.closedFrames++;
        isEyeClosed = true;
      }
    }

    const leftIris = locateIrisInEye(video, leftEye);
    const rightIris = locateIrisInEye(video, rightEye);

    const rawGazeX = (leftIris.normX + rightIris.normX) / 2;
    const gazeX = options.mirrored ? -rawGazeX : rawGazeX;
    const gazeY = (leftIris.normY + rightIris.normY) / 2;

    if (!isEyeClosed) {
      this.irisHistory.push({ x: gazeX, y: gazeY });
      if (this.irisHistory.length > 40) {
        this.irisHistory.shift();
      }
    }

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const pt of this.irisHistory) {
      if (pt.x < minX) minX = pt.x;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.y > maxY) maxY = pt.y;
    }

    const irisSpanX = this.irisHistory.length >= 4 ? maxX - minX : 0;
    const irisSpanY = this.irisHistory.length >= 4 ? maxY - minY : 0;

    let gazeDirection: GazeDirection = 'Center';
    if (gazeX <= -0.22) gazeDirection = 'Left';
    else if (gazeX >= 0.22) gazeDirection = 'Right';
    else if (gazeY <= -0.25) gazeDirection = 'Up';
    else if (gazeY >= 0.25) gazeDirection = 'Down';

    const blinkVerified = this.blinkCount >= 1;
    const irisMotionVerified = irisSpanX >= 0.18 || irisSpanY >= 0.16;
    const livenessVerified = options.requireBoth
      ? blinkVerified && irisMotionVerified
      : blinkVerified || irisMotionVerified;

    const elapsedMs = Date.now() - this.activeSinceMs;
    const spoofWarning = !livenessVerified && elapsedMs > 6500;

    let statusMessage = 'Blink once or glance left/right to verify liveness';
    if (livenessVerified) {
      statusMessage = 'Live eye & iris motion verified';
    } else if (options.requireBoth) {
      if (blinkVerified && !irisMotionVerified) {
        statusMessage = 'Blink detected · Glance slightly left or right';
      } else if (!blinkVerified && irisMotionVerified) {
        statusMessage = 'Iris motion detected · Blink once to complete';
      } else {
        statusMessage = 'Blink once & glance left/right to prevent photo spoofing';
      }
    }

    return {
      leftEar,
      rightEar,
      avgEar,
      openEarBaseline: this.openEarBaseline,
      isEyeClosed,
      blinkCount: this.blinkCount,
      leftIrisNorm: { x: leftIris.normX, y: leftIris.normY },
      rightIrisNorm: { x: rightIris.normX, y: rightIris.normY },
      leftIrisPoint: leftIris.point,
      rightIrisPoint: rightIris.point,
      gazeDirection,
      irisSpanX,
      irisSpanY,
      irisMotionVerified,
      blinkVerified,
      livenessVerified,
      spoofWarning,
      statusMessage,
    };
  }
}

export function createCompactThumbnail(
  source: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement,
  box?: { x: number; y: number; width: number; height: number }
): string {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  const srcWidth =
    source instanceof HTMLVideoElement ? source.videoWidth : source.width;
  const srcHeight =
    source instanceof HTMLVideoElement ? source.videoHeight : source.height;

  if (!srcWidth || !srcHeight) return '';

  if (box && box.width > 10 && box.height > 10) {
    const pad = Math.max(box.width, box.height) * 0.35;
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    const cropSize = Math.max(box.width, box.height) + pad * 2;
    const sx = Math.max(0, cx - cropSize / 2);
    const sy = Math.max(0, cy - cropSize / 2);
    const sWidth = Math.min(cropSize, srcWidth - sx);
    const sHeight = Math.min(cropSize, srcHeight - sy);
    ctx.drawImage(source, sx, sy, sWidth, sHeight, 0, 0, size, size);
  } else {
    const minDim = Math.min(srcWidth, srcHeight);
    const sx = (srcWidth - minDim) / 2;
    const sy = (srcHeight - minDim) / 2;
    ctx.drawImage(source, sx, sy, minDim, minDim, 0, 0, size, size);
  }

  for (const quality of [0.78, 0.6, 0.42]) {
    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    if (dataUrl.length <= 20000) {
      return dataUrl;
    }
  }
  return canvas.toDataURL('image/jpeg', 0.3);
}

export async function extractDescriptorFromImageUrl(url: string): Promise<number[] | null> {
  await ensureFaceModelsLoaded();
  const img = new Image();
  img.crossOrigin = 'anonymous';
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error(`Failed to load image: ${url}`));
    img.src = url;
  });

  const detected = await detectSingleFaceWithDescriptor(img, 'accurate');
  return detected ? detected.descriptor : null;
}

export function drawDetectionOverlay(
  canvas: HTMLCanvasElement,
  videoWidth: number,
  videoHeight: number,
  detections: Array<{
    box: { x: number; y: number; width: number; height: number };
    landmarks: Array<{ x: number; y: number }>;
    label: string;
    matched: boolean;
    confidence: number;
    livenessVerified?: boolean;
    leftIrisPoint?: { x: number; y: number } | null;
    rightIrisPoint?: { x: number; y: number } | null;
  }>,
  mirrored = true
) {
  if (canvas.width !== videoWidth || canvas.height !== videoHeight) {
    canvas.width = videoWidth;
    canvas.height = videoHeight;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.clearRect(0, 0, canvas.width, canvas.height);

  for (const det of detections) {
    const x = mirrored ? videoWidth - det.box.x - det.box.width : det.box.x;
    const y = det.box.y;
    const w = det.box.width;
    const h = det.box.height;

    const stroke =
      det.matched && det.livenessVerified !== false
        ? '#16A34A'
        : det.matched
          ? '#3B82F6'
          : '#F59E0B';
    const cornerLen = Math.min(24, w * 0.2, h * 0.2);

    ctx.strokeStyle = stroke;
    ctx.lineWidth = 2.5;

    ctx.save();
    ctx.globalAlpha = 0.22;
    ctx.strokeRect(x, y, w, h);
    ctx.restore();

    ctx.beginPath();
    ctx.moveTo(x, y + cornerLen);
    ctx.lineTo(x, y);
    ctx.lineTo(x + cornerLen, y);

    ctx.moveTo(x + w - cornerLen, y);
    ctx.lineTo(x + w, y);
    ctx.lineTo(x + w, y + cornerLen);

    ctx.moveTo(x + w, y + h - cornerLen);
    ctx.lineTo(x + w, y + h);
    ctx.lineTo(x + w - cornerLen, y + h);

    ctx.moveTo(x + cornerLen, y + h);
    ctx.lineTo(x, y + h);
    ctx.lineTo(x, y + h - cornerLen);
    ctx.stroke();

    const livenessTag =
      det.livenessVerified === undefined
        ? ''
        : det.livenessVerified
          ? ' · Live'
          : ' · Verify Eyes';

    const badgeText = det.matched
      ? `${det.label} · ${det.confidence.toFixed(1)}%${livenessTag}`
      : `Scanning (${det.confidence.toFixed(0)}%)`;

    ctx.font = '600 13px "Public Sans", sans-serif';
    const textWidth = ctx.measureText(badgeText).width;
    const padX = 10;
    const bannerH = 26;
    const bannerY = Math.max(8, y - bannerH - 8);
    const bannerX = Math.max(8, Math.min(videoWidth - textWidth - padX * 2 - 8, x));

    ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
    ctx.beginPath();
    ctx.roundRect(bannerX, bannerY, textWidth + padX * 2, bannerH, 6);
    ctx.fill();

    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = '#F8FAFC';
    ctx.fillText(badgeText, bannerX + padX, bannerY + 17);
  }
}
