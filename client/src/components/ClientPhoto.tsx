import React, { useEffect, useRef, useState } from 'react';
import { Camera, ImagePlus, Trash2 } from 'lucide-react';
import { api, fetchClientPhotoBlob } from '../api';
import { CameraCapture } from './CameraCapture';

// Photos are behind the login (Bearer token), so <img src="/api/..."> cannot load them directly.
// Each photo is fetched once per version and kept as an object URL.
const cache = new Map<string, Promise<string>>();

function photoUrl(clientId: number, version: string): Promise<string> {
  const key = `${clientId}:${version}`;
  let p = cache.get(key);
  if (!p) {
    p = fetchClientPhotoBlob(clientId).then((b) => URL.createObjectURL(b));
    p.catch(() => cache.delete(key));
    cache.set(key, p);
  }
  return p;
}

/** The client's photo filling an `lf-avatar` circle (renders nothing when there is no photo). */
export const AvatarPhoto: React.FC<{ clientId: number; version?: string | null; alt?: string }> = ({ clientId, version, alt = '' }) => {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    setUrl(null);
    if (version) photoUrl(clientId, version).then((u) => alive && setUrl(u)).catch(() => {});
    return () => {
      alive = false;
    };
  }, [clientId, version]);
  if (!url) return null;
  return <img src={url} alt={alt} className="absolute inset-0 h-full w-full rounded-full object-cover" />;
};

/** Centre-crops to a square and scales to 640 px JPEG (small, fast, enough for a profile). */
async function toProfileJpeg(file: File): Promise<string> {
  const src = await new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result || ''));
    r.onerror = () => reject(new Error('Could not read the photo.'));
    r.readAsDataURL(file);
  });
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const i = new Image();
    i.onload = () => resolve(i);
    i.onerror = () => reject(new Error('This file is not a photo the app can read.'));
    i.src = src;
  });
  const side = Math.min(img.naturalWidth, img.naturalHeight);
  const out = Math.min(640, side);
  const canvas = document.createElement('canvas');
  canvas.width = out;
  canvas.height = out;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not prepare the photo.');
  ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, out, out);
  return canvas.toDataURL('image/jpeg', 0.88);
}

interface ProfilePhotoProps {
  clientId: number;
  clientName: string;
  initials: string;
  version?: string | null;
  hasPhoto: boolean;
  onChanged: () => Promise<void> | void;
  pushToast: (text: string, tone?: 'success' | 'error') => void;
}

/** Large avatar on the client page with Take photo / Upload / Remove. */
export const ProfilePhoto: React.FC<ProfilePhotoProps> = ({ clientId, clientName, initials, version, hasPhoto, onChanged, pushToast }) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMenuOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  const upload = async (file: File) => {
    setBusy(true);
    try {
      const data = await toProfileJpeg(file);
      await api.uploadClientPhoto(clientId, { mime_type: 'image/jpeg', data_base64: data });
      pushToast('Profile photo saved');
      await onChanged();
    } catch (err) {
      pushToast((err as Error)?.message || 'Could not save the photo', 'error');
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!window.confirm(`Remove the profile photo of ${clientName}?`)) return;
    setBusy(true);
    try {
      await api.deleteClientPhoto(clientId);
      pushToast('Profile photo removed');
      await onChanged();
    } catch (err) {
      pushToast((err as Error)?.message || 'Could not remove the photo', 'error');
    } finally {
      setBusy(false);
    }
  };

  const item = 'flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800';

  return (
    <div ref={wrapRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setMenuOpen((o) => !o)}
        disabled={busy}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        aria-label={hasPhoto ? `Change profile photo of ${clientName}` : `Add profile photo for ${clientName}`}
        className="group relative block rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFBB00] focus-visible:ring-offset-2"
      >
        <span className="lf-avatar h-16 w-16 text-lg ring-4 ring-[#FFBB00]/25 sm:h-20 sm:w-20 sm:text-xl">
          {initials || '?'}
          {hasPhoto && <AvatarPhoto clientId={clientId} version={version} alt={`Photo of ${clientName}`} />}
          {busy && <span className="absolute inset-0 grid place-items-center rounded-full bg-black/50 text-[10px]">Saving…</span>}
        </span>
        <span aria-hidden className="absolute -bottom-0.5 -right-0.5 grid h-7 w-7 place-items-center rounded-full bg-[#FFBB00] text-black shadow ring-2 ring-white dark:ring-slate-900">
          <Camera className="h-3.5 w-3.5" />
        </span>
      </button>

      {menuOpen && (
        <div role="menu" className="absolute left-0 top-full z-20 mt-2 w-52 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 shadow-lg dark:border-slate-700 dark:bg-slate-900">
          <button type="button" role="menuitem" className={item} onClick={() => { setMenuOpen(false); setCameraOpen(true); }}>
            <Camera className="h-4 w-4 text-slate-400" /> Take photo
          </button>
          <button type="button" role="menuitem" className={item} onClick={() => { setMenuOpen(false); fileRef.current?.click(); }}>
            <ImagePlus className="h-4 w-4 text-slate-400" /> Upload from device
          </button>
          {hasPhoto && (
            <button type="button" role="menuitem" className={`${item} text-red-700 dark:text-red-300`} onClick={() => { setMenuOpen(false); remove(); }}>
              <Trash2 className="h-4 w-4" /> Remove photo
            </button>
          )}
        </div>
      )}

      <input
        ref={fileRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) upload(f);
        }}
      />
      <CameraCapture
        open={cameraOpen}
        title={`Photo of ${clientName}`}
        hint="Keep the face in the middle; the photo is cropped to a square"
        initialFacing="environment"
        onClose={() => setCameraOpen(false)}
        onCapture={upload}
      />
    </div>
  );
};
