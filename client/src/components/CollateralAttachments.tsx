import React, { useRef, useState } from 'react';
import { Camera, FileText, ImagePlus, Upload, X } from 'lucide-react';
import type { ProcessedScanPayload } from '../scanUtils';
import { processScannedFile } from '../scanUtils';
import { formatFileSize } from '../api';
import { CameraCapture } from './CameraCapture';

/** Document categories used for collateral attachments (stored as normal loan documents). */
export const ASSET_PHOTO = 'ASSET_PHOTO';
export const ASSET_DOCUMENT = 'ASSET_DOCUMENT';

const WORDS: Record<string, { noun: string; docs: string }> = {
  PROPERTY_MORTGAGE: { noun: 'property', docs: 'Sale deed, patta / chitta, EC, tax receipt' },
  GOLD_JEWELLERY: { noun: 'gold', docs: 'Valuation slip, purchase bill, pledge receipt' },
  VEHICLE: { noun: 'vehicle', docs: 'RC book, insurance, permit' },
  FD_SHARES: { noun: 'FD / shares', docs: 'FD receipt, share certificate, demat statement' },
  OTHER_COLLATERAL: { noun: 'asset', docs: 'Ownership proof, bill, valuation report' },
};

interface Props {
  assetType: string;
  items: ProcessedScanPayload[];
  onAdd: (items: ProcessedScanPayload[]) => void;
  onRemove: (id: string) => void;
  pushToast: (text: string, tone?: 'success' | 'error') => void;
}

/**
 * Photos of the pledged asset and photos / PDFs of its documents, inside the "Secured loan" section
 * of the New loan form. Files are kept in the form and uploaded together with the loan.
 */
export const CollateralAttachments: React.FC<Props> = ({ assetType, items, onAdd, onRemove, pushToast }) => {
  const w = WORDS[assetType] || WORDS.OTHER_COLLATERAL;
  const [camera, setCamera] = useState<null | typeof ASSET_PHOTO | typeof ASSET_DOCUMENT>(null);
  const [busy, setBusy] = useState(false);
  const photoFiles = useRef<HTMLInputElement | null>(null);
  const docFiles = useRef<HTMLInputElement | null>(null);

  const add = async (files: File[], category: string) => {
    if (!files.length) return;
    setBusy(true);
    try {
      const out: ProcessedScanPayload[] = [];
      for (const f of files) {
        // Asset photos keep their colours; documents get the high-contrast scan treatment.
        const item = await processScannedFile(f, category === ASSET_PHOTO ? 'ORIGINAL' : 'ENHANCED_SCAN', category);
        item.title = `${category === ASSET_PHOTO ? 'Photo' : 'Document'} of ${w.noun}${item.title ? ` — ${item.title}` : ''}`;
        out.push(item);
      }
      onAdd(out);
    } catch (err) {
      pushToast((err as Error)?.message || 'Could not add the file', 'error');
    } finally {
      setBusy(false);
    }
  };

  const group = (category: string, heading: string, hint: string) => {
    const list = items.filter((i) => i.doc_category === category);
    const isPhoto = category === ASSET_PHOTO;
    return (
      <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-700">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-slate-900 dark:text-white">{heading}</p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">{hint}</p>
          </div>
          <div className="flex gap-1.5">
            <button
              type="button"
              disabled={busy}
              onClick={() => setCamera(isPhoto ? ASSET_PHOTO : ASSET_DOCUMENT)}
              className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              <Camera className="h-3.5 w-3.5" /> Camera
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => (isPhoto ? photoFiles : docFiles).current?.click()}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold dark:border-slate-700 disabled:opacity-50"
            >
              <Upload className="h-3.5 w-3.5" /> Upload
            </button>
          </div>
        </div>
        {list.length > 0 ? (
          <ul className="mt-3 flex flex-wrap gap-2">
            {list.map((it) => (
              <li key={it.id} className="relative">
                {it.mime_type.startsWith('image/') ? (
                  <img src={it.data_base64} alt={it.title} className="h-20 w-20 rounded-lg border border-slate-200 object-cover dark:border-slate-700" />
                ) : (
                  <div className="grid h-20 w-20 place-items-center rounded-lg border border-slate-200 bg-slate-50 p-1 text-center text-[10px] text-slate-500 dark:border-slate-700 dark:bg-slate-800">
                    <FileText className="h-6 w-6" />
                    <span className="line-clamp-2 break-all">{it.file_name}</span>
                  </div>
                )}
                <span className="absolute bottom-1 left-1 rounded bg-black/60 px-1 text-[9px] text-white">{formatFileSize(it.size_bytes)}</span>
                <button
                  type="button"
                  onClick={() => onRemove(it.id)}
                  aria-label={`Remove ${it.title}`}
                  className="absolute -right-1.5 -top-1.5 grid h-5 w-5 place-items-center rounded-full bg-slate-900 text-white shadow dark:bg-white dark:text-slate-900"
                >
                  <X className="h-3 w-3" />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 flex items-center gap-1.5 text-[11px] text-slate-400">
            <ImagePlus className="h-3.5 w-3.5" /> None added yet (optional)
          </p>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-2">
      <p className="text-[11px] font-semibold text-slate-500">
        Photos &amp; documents of the {w.noun} — saved with the loan when you press Disburse
      </p>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {group(ASSET_PHOTO, `Photos of the ${w.noun}`, 'Front, sides, inside — as many as needed')}
        {group(ASSET_DOCUMENT, `${w.noun.charAt(0).toUpperCase() + w.noun.slice(1)} documents`, `${w.docs} (photo or PDF)`)}
      </div>
      {busy && <p className="text-[11px] text-slate-500">Preparing…</p>}

      <input ref={photoFiles} type="file" accept="image/*" multiple className="hidden" onChange={(e) => { const f = Array.from(e.target.files || []); e.target.value = ''; add(f, ASSET_PHOTO); }} />
      <input ref={docFiles} type="file" accept="application/pdf,image/*" multiple className="hidden" onChange={(e) => { const f = Array.from(e.target.files || []); e.target.value = ''; add(f, ASSET_DOCUMENT); }} />
      <CameraCapture
        open={camera !== null}
        title={camera === ASSET_PHOTO ? `Photo of the ${w.noun}` : `${w.noun.charAt(0).toUpperCase() + w.noun.slice(1)} document`}
        hint={camera === ASSET_PHOTO ? 'Take as many photos as you need, one at a time' : 'Fit the whole page inside the frame'}
        documentGuide={camera === ASSET_DOCUMENT}
        onClose={() => setCamera(null)}
        onCapture={(file) => add([file], camera || ASSET_PHOTO)}
      />
    </div>
  );
};
