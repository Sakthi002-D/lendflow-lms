import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, Check, ImagePlus, RefreshCw, RotateCcw, SwitchCamera, X } from 'lucide-react';

interface CameraCaptureProps {
  open: boolean;
  /** Shown at the top, e.g. "Scan document" or "Client photo". */
  title: string;
  hint?: string;
  /** 'environment' = back camera (documents), 'user' = front camera (selfie / profile). */
  initialFacing?: 'environment' | 'user';
  /** Show a document frame guide over the preview. */
  documentGuide?: boolean;
  onClose: () => void;
  /** Receives the captured photo as a JPEG file. */
  onCapture: (file: File) => void | Promise<void>;
}

type Phase = 'starting' | 'live' | 'review' | 'error';

/**
 * Full-screen live camera: preview, capture, retake / use photo, switch front/back camera.
 * Works in browsers on https or localhost and in the Android app. When the camera cannot be
 * opened (no camera, permission denied, plain http on another device) it explains why and
 * offers "Choose a photo" instead.
 */
export const CameraCapture: React.FC<CameraCaptureProps> = ({
  open,
  title,
  hint,
  initialFacing = 'environment',
  documentGuide = false,
  onClose,
  onCapture,
}) => {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [phase, setPhase] = useState<Phase>('starting');
  const [facing, setFacing] = useState<'environment' | 'user'>(initialFacing);
  const [error, setError] = useState('');
  const [shot, setShot] = useState<{ url: string; blob: Blob } | null>(null);
  const [canSwitch, setCanSwitch] = useState(false);
  const [busy, setBusy] = useState(false);

  const stopStream = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }, []);

  const startStream = useCallback(
    async (mode: 'environment' | 'user') => {
      stopStream();
      setPhase('starting');
      setError('');
      if (!navigator.mediaDevices?.getUserMedia) {
        setError(
          window.isSecureContext
            ? 'This browser cannot open the camera.'
            : 'The camera only works when the app is opened on https:// or on this computer (localhost). Use "Choose a photo" instead.'
        );
        setPhase('error');
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: mode }, width: { ideal: 1920 }, height: { ideal: 1080 } },
          audio: false,
        });
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
        setCanSwitch(devices.filter((d) => d.kind === 'videoinput').length > 1);
        setPhase('live');
      } catch (err) {
        const name = (err as DOMException)?.name;
        setError(
          name === 'NotAllowedError'
            ? 'Camera permission was refused. Allow camera access for this site (or app) and try again.'
            : name === 'NotFoundError' || name === 'OverconstrainedError'
            ? 'No camera was found on this device.'
            : name === 'NotReadableError'
            ? 'The camera is being used by another app. Close it and try again.'
            : 'The camera could not be opened.'
        );
        setPhase('error');
      }
    },
    [stopStream]
  );

  useEffect(() => {
    if (!open) return;
    setFacing(initialFacing);
    setShot(null);
    startStream(initialFacing);
    // A modal <dialog> opens in the browser's top layer, so the camera also appears above
    // other open dialogs (e.g. the Documents window).
    const dlg = dialogRef.current;
    if (dlg && !dlg.open) dlg.showModal();
    const onCancel = (e: Event) => {
      e.preventDefault();
      onClose();
    };
    dlg?.addEventListener('cancel', onCancel);
    return () => {
      dlg?.removeEventListener('cancel', onCancel);
      if (dlg?.open) dlg.close();
      stopStream();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => () => {
    if (shot) URL.revokeObjectURL(shot.url);
  }, [shot]);

  if (!open) return null;

  const capture = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    if (facing === 'user') {
      // The front preview is mirrored; save the photo the way the person sees it.
      ctx.translate(canvas.width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        setShot({ url: URL.createObjectURL(blob), blob });
        setPhase('review');
        stopStream();
      },
      'image/jpeg',
      0.92
    );
  };

  const usePhoto = async (blob: Blob, name?: string) => {
    setBusy(true);
    try {
      const file = new File([blob], name || `camera_${new Date().toISOString().replace(/\D/g, '').slice(0, 14)}.jpg`, {
        type: blob.type || 'image/jpeg',
      });
      await onCapture(file);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  const retake = () => {
    setShot(null);
    startStream(facing);
  };

  const switchCamera = () => {
    const next = facing === 'environment' ? 'user' : 'environment';
    setFacing(next);
    startStream(next);
  };

  const btn = 'inline-flex items-center justify-center gap-2 rounded-full px-5 py-3 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFBB00]';

  return (
    <dialog
      ref={dialogRef}
      aria-label={title}
      className="fixed inset-0 m-0 flex h-full max-h-none w-full max-w-none flex-col border-0 bg-black p-0 text-white backdrop:bg-black"
    >
      {/* Top bar */}
      <div className="flex items-center justify-between gap-3 px-4 py-3" style={{ paddingTop: 'max(0.75rem, env(safe-area-inset-top))' }}>
        <div className="min-w-0">
          <h2 className="truncate text-base font-semibold">{title}</h2>
          {hint && <p className="truncate text-xs text-white/60">{hint}</p>}
        </div>
        <button type="button" onClick={onClose} aria-label="Close camera" className="grid h-10 w-10 place-items-center rounded-full bg-white/10 hover:bg-white/20">
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Preview area */}
      <div className="relative flex flex-1 items-center justify-center overflow-hidden">
        <video
          ref={videoRef}
          playsInline
          muted
          className={`max-h-full max-w-full object-contain ${phase === 'live' || phase === 'starting' ? '' : 'hidden'} ${facing === 'user' ? '-scale-x-100' : ''}`}
        />
        {phase === 'live' && documentGuide && (
          <div aria-hidden className="pointer-events-none absolute inset-[8%] rounded-2xl border-2 border-dashed border-[#FFBB00]/80" />
        )}
        {phase === 'starting' && <p className="absolute text-sm text-white/70">Opening camera…</p>}
        {phase === 'review' && shot && <img src={shot.url} alt="Captured photo preview" className="max-h-full max-w-full object-contain" />}
        {phase === 'error' && (
          <div className="mx-6 max-w-sm rounded-2xl bg-white/10 p-5 text-center">
            <Camera className="mx-auto mb-3 h-8 w-8 text-[#FFBB00]" />
            <p className="text-sm">{error}</p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              <button type="button" onClick={() => startStream(facing)} className={`${btn} bg-white/15 hover:bg-white/25`}>
                <RefreshCw className="h-4 w-4" /> Try again
              </button>
              <button type="button" onClick={() => fileRef.current?.click()} className={`${btn} bg-[#FFBB00] text-black`}>
                <ImagePlus className="h-4 w-4" /> Choose a photo
              </button>
            </div>
          </div>
        )}
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          capture={facing}
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) usePhoto(f, f.name);
          }}
        />
      </div>

      {/* Controls */}
      <div className="flex items-center justify-center gap-6 px-4 py-5" style={{ paddingBottom: 'max(1.25rem, env(safe-area-inset-bottom))' }}>
        {phase === 'live' && (
          <>
            <button type="button" onClick={() => fileRef.current?.click()} aria-label="Choose a photo from the device" className="grid h-12 w-12 place-items-center rounded-full bg-white/10 hover:bg-white/20">
              <ImagePlus className="h-5 w-5" />
            </button>
            <button type="button" onClick={capture} aria-label="Take photo" className="grid h-[72px] w-[72px] place-items-center rounded-full border-4 border-white bg-white/20 hover:bg-white/30 active:scale-95">
              <span className="h-14 w-14 rounded-full bg-white" />
            </button>
            <button type="button" onClick={switchCamera} disabled={!canSwitch} aria-label="Switch camera" className="grid h-12 w-12 place-items-center rounded-full bg-white/10 hover:bg-white/20 disabled:opacity-30">
              <SwitchCamera className="h-5 w-5" />
            </button>
          </>
        )}
        {phase === 'review' && shot && (
          <>
            <button type="button" onClick={retake} disabled={busy} className={`${btn} bg-white/15 hover:bg-white/25`}>
              <RotateCcw className="h-4 w-4" /> Retake
            </button>
            <button type="button" onClick={() => usePhoto(shot.blob)} disabled={busy} className={`${btn} bg-[#FFBB00] text-black`}>
              <Check className="h-4 w-4" /> {busy ? 'Saving…' : 'Use photo'}
            </button>
          </>
        )}
      </div>
    </dialog>
  );
};
