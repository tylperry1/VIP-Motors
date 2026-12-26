"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type DragEvent, type FormEvent } from "react";
import jsQR from "jsqr";
import {
  AlertIcon,
  CheckCircleIcon,
  ImageIcon,
  ScanIcon,
  SearchIcon,
  UploadIcon,
  XIcon,
} from "./Icons";
import { parseVehicleQrPayload } from "@/lib/vehicle-qr-format";

export type ScannerMode = "camera" | "upload" | "manual";

type ScannedVehicle = {
  id: string;
  vin: string;
  year: number;
  make: string;
  model: string;
  label: string;
  status?: string;
  dealership_location?: string | null;
};

type ScanOutcome =
  | { kind: "processing"; message: string }
  | { kind: "success"; vehicle: ScannedVehicle; href: string }
  | { kind: "invalid"; message: string }
  | { kind: "not_found"; message: string }
  | { kind: "access_denied"; message: string }
  | { kind: "error"; message: string };

type CameraStatus = "idle" | "starting" | "scanning" | "error";
type CameraErrorKind = "permission" | "unsupported" | "generic" | null;

type VehicleQrScannerProps = {
  open: boolean;
  onClose: () => void;
  initialMode?: ScannerMode;
};

const OUTCOME_HEADINGS: Record<Exclude<ScanOutcome["kind"], "processing" | "success">, string> = {
  invalid: "Invalid QR code",
  not_found: "Vehicle Not Found",
  access_denied: "Access denied",
  error: "Unable to scan",
};

function cameraErrorInfo(error: unknown): { kind: Exclude<CameraErrorKind, null>; message: string } {
  const name = (error as { name?: string } | null)?.name ?? "";
  if (name === "NotAllowedError" || name === "SecurityError" || name === "PermissionDeniedError") {
    return {
      kind: "permission",
      message:
        "Camera permission was denied. Allow camera access in your browser settings and try again, or upload a QR image / use manual lookup instead.",
    };
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return {
      kind: "generic",
      message: "No camera was found on this device. Upload a QR image or use manual lookup instead.",
    };
  }
  if (name === "NotReadableError" || name === "TrackStartError") {
    return {
      kind: "generic",
      message: "The camera is in use by another app or could not start. Close other camera apps and try again.",
    };
  }
  if (name === "OverconstrainedError") {
    return {
      kind: "generic",
      message: "This camera does not support the requested video mode. Try switching cameras or upload a QR image.",
    };
  }
  return {
    kind: "generic",
    message: "Camera scanning is unavailable. Upload a QR image or use manual lookup instead.",
  };
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new window.Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Unable to load image"));
    image.src = src;
  });
}

/** Reusable VIP Motors QR scanner with live camera, image upload and manual lookup. */
export function VehicleQrScanner({ open, onClose, initialMode = "camera" }: VehicleQrScannerProps) {
  const router = useRouter();
  const [mode, setMode] = useState<ScannerMode>(initialMode);
  const [outcome, setOutcome] = useState<ScanOutcome | null>(null);
  const [cameraStatus, setCameraStatus] = useState<CameraStatus>("idle");
  const [cameraError, setCameraError] = useState("");
  const [cameraErrorKind, setCameraErrorKind] = useState<CameraErrorKind>(null);
  const [videoDeviceCount, setVideoDeviceCount] = useState(0);
  const [currentDeviceId, setCurrentDeviceId] = useState("");
  const [manualValue, setManualValue] = useState("");
  const [dragOver, setDragOver] = useState(false);

  const openRef = useRef(open);
  const modeRef = useRef<ScannerMode>(initialMode);
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const streamAttemptRef = useRef(0);
  const rafRef = useRef<number | null>(null);
  const lastScanRef = useRef(0);
  const lockedRef = useRef(false);
  const processingRef = useRef(false);
  const navigationTimerRef = useRef<number | undefined>(undefined);

  function stopStream() {
    streamAttemptRef.current += 1;
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    const stream = streamRef.current;
    streamRef.current = null;
    if (stream) {
      for (const track of stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore tracks that already ended.
        }
      }
    }
    const video = videoRef.current;
    if (video) {
      try {
        video.pause();
      } catch {
        // Ignore pause errors while tearing down.
      }
      video.srcObject = null;
    }
  }

  function failOutcome(kind: "invalid" | "not_found" | "access_denied" | "error", message: string) {
    processingRef.current = false;
    lockedRef.current = true;
    setOutcome({ kind, message });
  }

  async function resolvePayload(raw: string, source: "qr" | "manual", origin: "camera" | "upload" | "manual") {
    if (processingRef.current) return;
    processingRef.current = true;
    lockedRef.current = true;
    if (origin === "camera") {
      stopStream();
      setCameraStatus("idle");
    }
    setOutcome({ kind: "processing", message: "Checking vehicle…" });

    let payload = raw.trim();
    if (source === "qr") {
      const parsed = parseVehicleQrPayload(payload, null);
      if (!parsed.ok) {
        failOutcome("invalid", parsed.message);
        return;
      }
      payload = parsed.url;
    }

    try {
      const response = await fetch("/api/vehicle-qr/resolve", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(source === "qr" ? { payload } : { identifier: payload }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        href?: string;
        vehicle?: ScannedVehicle;
        error?: string;
        message?: string;
        code?: string;
      };
      if (!response.ok || !data.ok) {
        const code = data.code;
        const serverMessage = typeof data.error === "string" ? data.error : typeof data.message === "string" ? data.message : "";
        if (code === "invalid_qr" || code === "invalid_identifier") {
          failOutcome(
            "invalid",
            serverMessage ||
              (code === "invalid_identifier"
                ? "Enter a 17-character VIN, a valid vehicle ID, or paste a VIP Motors QR link."
                : "Invalid QR code. Scan a VIP Motors vehicle QR code."),
          );
        } else if (code === "vehicle_not_found" || response.status === 404) {
          failOutcome("not_found", "Vehicle Not Found. No vehicle matches this QR code or identifier.");
        } else if (code === "access_denied" || response.status === 403) {
          failOutcome(
            "access_denied",
            serverMessage || "Access denied. You do not have permission to view this vehicle.",
          );
        } else if (response.status === 401) {
          failOutcome("access_denied", "Access denied. Sign in to view this vehicle.");
        } else {
          failOutcome("error", "Unable to check this QR code right now. Try again.");
        }
        return;
      }

      const vehicle = data.vehicle;
      const href = typeof data.href === "string" ? data.href : "";
      const validVehicle = vehicle && typeof vehicle.id === "string" && typeof vehicle.vin === "string";
      const validHref =
        /^\/vehicles\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:\?[^#]*)?(?:#[a-z-]+)?$/i.test(href) &&
        validVehicle &&
        href.toLowerCase().startsWith(`/vehicles/${vehicle.id.toLowerCase()}`);
      if (!validVehicle || !validHref) {
        failOutcome("error", "Unable to verify this vehicle record. Try again.");
        return;
      }

      processingRef.current = false;
      lockedRef.current = true;
      stopStream();
      setCameraStatus("idle");
      setOutcome({ kind: "success", vehicle, href });
      window.clearTimeout(navigationTimerRef.current);
      navigationTimerRef.current = window.setTimeout(() => {
        closeScanner();
        router.push(href);
      }, 700);
    } catch {
      failOutcome("error", "Unable to check this QR code right now. Check your connection and try again.");
    }
  }

  function startScanLoop() {
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    lastScanRef.current = 0;
    const tick = (now: number) => {
      if (!openRef.current || modeRef.current !== "camera" || lockedRef.current) {
        rafRef.current = null;
        return;
      }
      rafRef.current = requestAnimationFrame(tick);
      if (now - lastScanRef.current < 160) return;
      lastScanRef.current = now;

      const video = videoRef.current;
      if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return;
      const canvas = canvasRef.current ?? document.createElement("canvas");
      const maxSide = 960;
      const scale = Math.min(1, maxSide / Math.max(video.videoWidth, video.videoHeight));
      const width = Math.max(1, Math.round(video.videoWidth * scale));
      const height = Math.max(1, Math.round(video.videoHeight * scale));
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (!context) return;
      context.drawImage(video, 0, 0, width, height);
      let pixels: ImageData;
      try {
        pixels = context.getImageData(0, 0, width, height);
      } catch {
        return;
      }
      const decoded = jsQR(pixels.data, width, height, { inversionAttempts: "attemptBoth" });
      if (!decoded?.data || lockedRef.current) return;
      lockedRef.current = true;
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      void resolvePayload(decoded.data, "qr", "camera");
    };
    rafRef.current = requestAnimationFrame(tick);
  }

  async function startCamera(deviceId?: string, preferredFacing: "environment" | "user" = "environment") {
    if (!openRef.current || modeRef.current !== "camera") return;
    stopStream();
    const attempt = streamAttemptRef.current;
    setCameraStatus("starting");
    setCameraError("");
    setCameraErrorKind(null);

    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraStatus("error");
      setCameraErrorKind("unsupported");
      setCameraError("Camera scanning is not supported in this browser. Upload a QR image or use manual lookup instead.");
      return;
    }

    try {
      const constraints: MediaStreamConstraints = deviceId
        ? {
            audio: false,
            video: { deviceId: { exact: deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } },
          }
        : {
            audio: false,
            video: { facingMode: preferredFacing, width: { ideal: 1280 }, height: { ideal: 720 } },
          };
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      if (attempt !== streamAttemptRef.current || !openRef.current || modeRef.current !== "camera") {
        for (const track of stream.getTracks()) track.stop();
        return;
      }
      streamRef.current = stream;
      const video = videoRef.current;
      if (!video) {
        stopStream();
        return;
      }
      video.srcObject = stream;
      try {
        await video.play();
      } catch {
        // The frame loop waits until the video has enough data.
      }
      if (attempt !== streamAttemptRef.current || !openRef.current || modeRef.current !== "camera") {
        stopStream();
        return;
      }

      const track = stream.getVideoTracks()[0];
      const settings = track?.getSettings?.() as MediaTrackSettings | undefined;
      if (settings?.deviceId) setCurrentDeviceId(settings.deviceId);
      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        setVideoDeviceCount(devices.filter((device) => device.kind === "videoinput").length);
      } catch {
        setVideoDeviceCount(0);
      }
      if (attempt !== streamAttemptRef.current || !openRef.current || modeRef.current !== "camera") return;
      setCameraStatus("scanning");
      startScanLoop();
    } catch (error) {
      if (attempt !== streamAttemptRef.current) return;
      const info = cameraErrorInfo(error);
      stopStream();
      setCameraStatus("error");
      setCameraErrorKind(info.kind);
      setCameraError(info.message);
    }
  }

  async function switchCamera() {
    if (videoDeviceCount < 2 || !openRef.current || modeRef.current !== "camera") return;
    let ids: string[] = [];
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      ids = devices.filter((device) => device.kind === "videoinput").map((device) => device.deviceId).filter(Boolean);
    } catch {
      ids = [];
    }
    if (ids.length < 2) {
      // Fall back to flipping the preferred facing mode when device ids are unavailable.
      const nextFacing = currentDeviceId === "user" ? "environment" : "user";
      await startCamera(undefined, nextFacing);
      return;
    }
    const active =
      currentDeviceId || streamRef.current?.getVideoTracks()[0]?.getSettings?.().deviceId || "";
    const index = ids.indexOf(active);
    const next = ids[(index + 1 + ids.length) % ids.length];
    if (next) await startCamera(next);
  }

  function selectMode(next: ScannerMode) {
    if (next === mode || processingRef.current) return;
    window.clearTimeout(navigationTimerRef.current);
    stopStream();
    setCameraStatus("idle");
    setCameraError("");
    setCameraErrorKind(null);
    lockedRef.current = false;
    processingRef.current = false;
    setOutcome(null);
    setDragOver(false);
    modeRef.current = next;
    setMode(next);
  }

  function retryScan() {
    window.clearTimeout(navigationTimerRef.current);
    lockedRef.current = false;
    processingRef.current = false;
    setOutcome(null);
    if (mode === "camera") {
      setCameraError("");
      setCameraErrorKind(null);
      void startCamera();
    } else if (mode === "upload" && fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }

  function closeScanner() {
    window.clearTimeout(navigationTimerRef.current);
    stopStream();
    processingRef.current = false;
    lockedRef.current = false;
    setCameraStatus("idle");
    setCameraError("");
    setCameraErrorKind(null);
    setOutcome(null);
    setDragOver(false);
    setManualValue("");
    modeRef.current = initialMode;
    setMode(initialMode);
    onClose();
  }

  async function handleImageFile(file: File) {
    if (processingRef.current) return;
    window.clearTimeout(navigationTimerRef.current);
    stopStream();
    setCameraStatus("idle");
    if (file.type && !file.type.startsWith("image/")) {
      failOutcome("invalid", "Choose an image file that contains a VIP Motors QR code.");
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      failOutcome("invalid", "That image is too large. Choose an image under 15 MB.");
      return;
    }
    lockedRef.current = true;
    setOutcome({ kind: "processing", message: "Reading QR code from image…" });
    const objectUrl = URL.createObjectURL(file);
    try {
      const image = await loadImage(objectUrl);
      if (!image.naturalWidth || !image.naturalHeight) throw new Error("Empty image");
      const longest = Math.max(image.naturalWidth, image.naturalHeight);
      let scale = Math.min(1, 1600 / longest);
      if (longest < 600) scale = Math.min(4, 600 / longest);
      const width = Math.max(1, Math.round(image.naturalWidth * scale));
      const height = Math.max(1, Math.round(image.naturalHeight * scale));
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (!context) throw new Error("Canvas unavailable");
      context.drawImage(image, 0, 0, width, height);
      const pixels = context.getImageData(0, 0, width, height);
      const decoded = jsQR(pixels.data, width, height, { inversionAttempts: "attemptBoth" });
      if (!decoded?.data) {
        failOutcome(
          "invalid",
          "No QR code was found in that image. Use a clear, well-lit photo or screenshot of a VIP Motors QR code.",
        );
        return;
      }
      await resolvePayload(decoded.data, "qr", "upload");
    } catch {
      failOutcome("invalid", "That image could not be read. Choose a clear PNG, JPG or WebP photo or screenshot of the QR code.");
    } finally {
      URL.revokeObjectURL(objectUrl);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  function submitManual(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (processingRef.current || outcome?.kind === "success") return;
    const value = manualValue.trim();
    if (!value) {
      failOutcome("invalid", "Enter a 17-character VIN, a vehicle ID, or paste a VIP Motors QR link.");
      return;
    }
    window.clearTimeout(navigationTimerRef.current);
    lockedRef.current = false;
    processingRef.current = false;
    void resolvePayload(value, "manual", "manual");
  }

  useEffect(() => {
    openRef.current = open;
    if (!open) {
      stopStream();
      window.clearTimeout(navigationTimerRef.current);
      return;
    }
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    modeRef.current = mode;
    if (!open) return;
    if (mode === "camera") {
      void startCamera();
      return () => {
        stopStream();
      };
    }
    stopStream();
    setCameraStatus("idle");
    setCameraError("");
    setCameraErrorKind(null);
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, mode]);

  useEffect(() => {
    return () => {
      openRef.current = false;
      window.clearTimeout(navigationTimerRef.current);
      stopStream();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!open) return null;

  const processing = outcome?.kind === "processing";
  const success = outcome?.kind === "success" ? outcome : null;
  const failure =
    outcome && outcome.kind !== "processing" && outcome.kind !== "success" ? outcome : null;

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end justify-center bg-slate-950/60 p-0 sm:items-center sm:p-4"
      data-qr-scanner="1"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="qr-scanner-title"
        className="relative flex max-h-[94dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl border border-slate-200 bg-white shadow-2xl sm:rounded-2xl"
      >
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 sm:px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-700">
              <ScanIcon className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <h2 id="qr-scanner-title" className="text-base font-bold text-slate-900">
                Scan QR Code
              </h2>
              <p className="truncate text-xs text-slate-500">Scan a VIP Motors deal jacket or vehicle QR code</p>
            </div>
          </div>
          <button
            type="button"
            data-qr-close="1"
            aria-label="Close QR scanner"
            className="icon-button shrink-0"
            onClick={closeScanner}
          >
            <XIcon className="h-5 w-5" />
          </button>
        </div>

        <div className="overflow-y-auto px-4 py-4 sm:px-5">
          {success ? (
            <div
              data-qr-result="success"
              role="status"
              aria-live="polite"
              className="flex flex-col items-center gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-6 text-center"
            >
              <span className="flex h-12 w-12 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
                <CheckCircleIcon className="h-7 w-7" />
              </span>
              <h3 className="text-lg font-bold text-slate-900">Vehicle found</h3>
              <p className="text-base font-semibold text-slate-900" data-qr-success-label="1">
                {success.vehicle.label}
              </p>
              <p className="text-sm text-slate-600">
                VIN {success.vehicle.vin}
                {success.vehicle.dealership_location ? ` · ${success.vehicle.dealership_location}` : ""}
              </p>
              <p className="mt-1 text-xs font-medium text-slate-500" data-qr-navigating="1">
                Opening vehicle record…
              </p>
              <Link
                href={success.href}
                data-qr-open-vehicle="1"
                className="btn-primary mt-2 w-full sm:w-auto"
                onClick={() => {
                  window.clearTimeout(navigationTimerRef.current);
                  closeScanner();
                }}
              >
                Open vehicle record
              </Link>
            </div>
          ) : (
            <>
              <div
                role="tablist"
                aria-label="QR scanner modes"
                className="grid grid-cols-3 gap-1 rounded-xl bg-slate-100 p-1"
              >
                {(
                  [
                    { key: "camera", label: "Camera", icon: ScanIcon },
                    { key: "upload", label: "Upload Image", icon: ImageIcon },
                    { key: "manual", label: "Manual Lookup", icon: SearchIcon },
                  ] as const
                ).map((tab) => {
                  const Icon = tab.icon;
                  const active = mode === tab.key;
                  return (
                    <button
                      key={tab.key}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      data-qr-mode={tab.key}
                      disabled={processing}
                      onClick={() => selectMode(tab.key)}
                      className={`flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-semibold transition-colors disabled:opacity-60 ${
                        active
                          ? "bg-white text-slate-900 shadow-sm"
                          : "text-slate-600 hover:bg-white/60 hover:text-slate-900"
                      }`}
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      <span className="truncate">{tab.label}</span>
                    </button>
                  );
                })}
              </div>

              {mode === "camera" ? (
                <div className="mt-3">
                  <div className="relative overflow-hidden rounded-2xl border border-slate-200 bg-slate-950">
                    <div className="relative aspect-[4/3] w-full sm:aspect-video">
                      <video
                        ref={videoRef}
                        playsInline
                        muted
                        autoPlay
                        aria-label="Live camera preview"
                        data-qr-camera-video="1"
                        className={`h-full w-full object-cover ${
                          cameraStatus === "scanning" || cameraStatus === "starting" ? "opacity-100" : "opacity-0"
                        }`}
                      />
                      <canvas ref={canvasRef} className="hidden" aria-hidden="true" />
                      {cameraStatus === "scanning" ? (
                        <div className="pointer-events-none absolute inset-0 flex items-center justify-center" aria-hidden="true">
                          <div className="relative h-48 w-48 max-w-[68%] rounded-2xl border-2 border-white/90 shadow-[0_0_0_9999px_rgba(2,6,23,0.45)]">
                            <span className="absolute -left-0.5 -top-0.5 h-7 w-7 rounded-tl-2xl border-l-4 border-t-4 border-brand-400" />
                            <span className="absolute -right-0.5 -top-0.5 h-7 w-7 rounded-tr-2xl border-r-4 border-t-4 border-brand-400" />
                            <span className="absolute -bottom-0.5 -left-0.5 h-7 w-7 rounded-bl-2xl border-b-4 border-l-4 border-brand-400" />
                            <span className="absolute -bottom-0.5 -right-0.5 h-7 w-7 rounded-br-2xl border-b-4 border-r-4 border-brand-400" />
                            <span className="absolute inset-x-3 top-1/2 h-0.5 -translate-y-1/2 animate-pulse bg-brand-400/90 shadow-[0_0_8px_rgba(201,166,90,0.9)]" />
                          </div>
                        </div>
                      ) : null}
                      {cameraStatus === "starting" ? (
                        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-white" role="status">
                          <span className="h-6 w-6 animate-spin rounded-full border-2 border-white/40 border-t-white" />
                          <p className="text-sm font-medium">Starting camera…</p>
                        </div>
                      ) : null}
                      {cameraStatus === "idle" || cameraStatus === "error" ? (
                        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-4 text-center text-slate-300">
                          <ScanIcon className="h-8 w-8 text-slate-400" />
                          <p className="text-sm font-medium">
                            {cameraStatus === "error" ? "Camera preview unavailable" : "Camera paused"}
                          </p>
                        </div>
                      ) : null}
                    </div>
                  </div>

                  {cameraStatus === "scanning" ? (
                    <p
                      className="mt-2 flex items-center justify-center gap-2 text-center text-xs font-medium text-slate-600"
                      data-qr-camera-state="scanning"
                      role="status"
                    >
                      <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" aria-hidden="true" />
                      Scanning for QR code… Hold the code inside the frame.
                    </p>
                  ) : cameraStatus === "starting" ? (
                    <p className="mt-2 text-center text-xs font-medium text-slate-500" data-qr-camera-state="starting" role="status">
                      Requesting camera permission…
                    </p>
                  ) : (
                    <p className="sr-only" data-qr-camera-state={cameraStatus} role="status">
                      {cameraStatus === "error" ? cameraError : "Camera paused"}
                    </p>
                  )}

                  {cameraError ? (
                    <div
                      data-qr-camera-error={cameraErrorKind ?? "generic"}
                      role="alert"
                      className="mt-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
                    >
                      <p className="font-semibold">
                        {cameraErrorKind === "permission" ? "Camera permission required" : "Camera unavailable"}
                      </p>
                      <p className="mt-1 text-xs leading-relaxed">{cameraError}</p>
                    </div>
                  ) : null}

                  <div className="mt-3 flex flex-wrap gap-2">
                    {videoDeviceCount > 1 && cameraStatus === "scanning" ? (
                      <button
                        type="button"
                        data-qr-switch-camera="1"
                        className="btn-secondary btn-sm"
                        onClick={() => void switchCamera()}
                      >
                        Switch camera
                      </button>
                    ) : null}
                    {cameraStatus === "error" ? (
                      <button
                        type="button"
                        data-qr-retry-camera="1"
                        className="btn-secondary btn-sm"
                        onClick={retryScan}
                      >
                        Try camera again
                      </button>
                    ) : null}
                    <button type="button" className="btn-secondary btn-sm" onClick={() => selectMode("upload")}>
                      <UploadIcon />
                      Upload image
                    </button>
                    <button type="button" className="btn-secondary btn-sm" onClick={() => selectMode("manual")}>
                      Enter VIN / ID
                    </button>
                  </div>
                </div>
              ) : null}

              {mode === "upload" ? (
                <div className="mt-3 space-y-2">
                  <label
                    htmlFor="qr-upload-input"
                    data-qr-upload-dropzone="1"
                    onDragOver={(event: DragEvent<HTMLLabelElement>) => {
                      event.preventDefault();
                      setDragOver(true);
                    }}
                    onDragLeave={() => setDragOver(false)}
                    onDrop={(event: DragEvent<HTMLLabelElement>) => {
                      event.preventDefault();
                      setDragOver(false);
                      const file = event.dataTransfer.files?.[0];
                      if (file) void handleImageFile(file);
                    }}
                    className={`flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-2xl border-2 border-dashed px-4 py-8 text-center transition-colors ${
                      dragOver
                        ? "border-brand-400 bg-brand-50"
                        : "border-slate-300 bg-slate-50 hover:border-brand-400 hover:bg-brand-50/50"
                    }`}
                  >
                    <span className="flex h-11 w-11 items-center justify-center rounded-full bg-white text-brand-700 shadow-sm">
                      <ImageIcon className="h-5 w-5" />
                    </span>
                    <span className="text-sm font-semibold text-slate-900">Upload a QR code photo or screenshot</span>
                    <span className="text-xs text-slate-500">PNG, JPG or WebP · click to choose a file or drag and drop</span>
                    <input
                      ref={fileInputRef}
                      id="qr-upload-input"
                      data-qr-upload-input="1"
                      type="file"
                      accept="image/*"
                      className="sr-only"
                      disabled={processing}
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        if (file) void handleImageFile(file);
                      }}
                    />
                  </label>
                  <p className="text-center text-xs text-slate-500">
                    The QR code is decoded in your browser. The image is not uploaded to the server.
                  </p>
                </div>
              ) : null}

              {mode === "manual" ? (
                <form onSubmit={submitManual} className="mt-3 space-y-3" data-qr-manual-form="1">
                  <div>
                    <label htmlFor="qr-manual-input" className="label">
                      VIN, vehicle ID, or QR link
                    </label>
                    <input
                      id="qr-manual-input"
                      data-qr-manual-input="1"
                      type="text"
                      value={manualValue}
                      onChange={(event) => setManualValue(event.target.value)}
                      className="input w-full"
                      placeholder="e.g. 1HGCM82633A004352"
                      autoComplete="off"
                      autoCapitalize="characters"
                      spellCheck={false}
                      maxLength={2048}
                      enterKeyHint="search"
                      disabled={processing}
                    />
                    <p className="mt-1 text-xs text-slate-500">
                      Enter a 17-character VIN, a vehicle UUID, or paste a VIP Motors QR link.
                    </p>
                  </div>
                  <button type="submit" data-qr-manual-submit="1" className="btn-primary w-full sm:w-auto" disabled={processing}>
                    <SearchIcon />
                    Look up vehicle
                  </button>
                </form>
              ) : null}

              {outcome?.kind === "processing" ? (
                <div
                  data-qr-result="processing"
                  role="status"
                  aria-live="polite"
                  className="mt-3 flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm font-medium text-slate-700"
                >
                  <span className="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-brand-500 border-t-transparent" aria-hidden="true" />
                  {outcome.message}
                </div>
              ) : null}

              {failure ? (
                <div
                  data-qr-result={failure.kind}
                  role="alert"
                  className={`mt-3 rounded-xl border p-3 ${
                    failure.kind === "not_found"
                      ? "border-amber-300 bg-amber-50 text-amber-900"
                      : failure.kind === "access_denied"
                        ? "border-red-300 bg-red-50 text-red-800"
                        : "border-slate-200 bg-slate-50 text-slate-800"
                  }`}
                >
                  <div className="flex items-start gap-2">
                    <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold">{OUTCOME_HEADINGS[failure.kind]}</p>
                      <p className="mt-0.5 text-xs leading-relaxed">{failure.message}</p>
                    </div>
                  </div>
                  <div className="mt-2.5 flex flex-wrap gap-2">
                    <button type="button" data-qr-retry="1" className="btn-secondary btn-sm" onClick={retryScan}>
                      Scan again
                    </button>
                    {mode !== "manual" ? (
                      <button type="button" className="btn-secondary btn-sm" onClick={() => selectMode("manual")}>
                        Enter VIN / ID
                      </button>
                    ) : (
                      <button type="button" className="btn-secondary btn-sm" onClick={() => selectMode("upload")}>
                        Upload image
                      </button>
                    )}
                  </div>
                </div>
              ) : null}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

type QrScannerButtonProps = {
  className?: string;
  label?: string;
  variant?: "button" | "icon" | "mobile-nav";
  initialMode?: ScannerMode;
  quickActionLabel?: string;
};

/** Trigger button that opens the reusable scanner from any surface. */
export function QrScannerButton({
  className,
  label = "Scan QR Code",
  variant = "button",
  initialMode = "camera",
  quickActionLabel,
}: QrScannerButtonProps) {
  const [open, setOpen] = useState(false);

  if (variant === "mobile-nav") {
    return (
      <>
        <button
          type="button"
          data-qr-scan-trigger="1"
          data-qr-scan-location="mobile-nav"
          aria-label={label}
          onClick={() => setOpen(true)}
          className={
            className ??
            "flex min-h-[60px] min-w-0 flex-col items-center justify-center gap-1 px-0.5 py-2 text-center text-[10px] font-semibold leading-tight text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900"
          }
        >
          <ScanIcon className="h-5 w-5 shrink-0 text-slate-500" />
          <span className="min-w-0 max-w-full leading-[1.1]">Scan</span>
        </button>
        <VehicleQrScanner open={open} onClose={() => setOpen(false)} initialMode={initialMode} />
      </>
    );
  }

  if (variant === "icon") {
    return (
      <>
        <button
          type="button"
          data-qr-scan-trigger="1"
          data-qr-scan-location="global-search"
          aria-label={label}
          title={label}
          onClick={() => setOpen(true)}
          className={className ?? "icon-button shrink-0"}
        >
          <ScanIcon className="h-4 w-4" />
        </button>
        <VehicleQrScanner open={open} onClose={() => setOpen(false)} initialMode={initialMode} />
      </>
    );
  }

  return (
    <>
      <button
        type="button"
        data-qr-scan-trigger="1"
        data-quick-action={quickActionLabel}
        aria-label={label}
        onClick={() => setOpen(true)}
        className={className ?? "btn-secondary"}
      >
        <ScanIcon />
        {label}
      </button>
      <VehicleQrScanner open={open} onClose={() => setOpen(false)} initialMode={initialMode} />
    </>
  );
}
