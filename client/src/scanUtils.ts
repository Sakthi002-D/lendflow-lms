import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import type { LoanDocumentItem } from './types';
import { getDocumentFileUrl } from './api';

export interface ProcessedScanPayload {
  id: string;
  file_name: string;
  mime_type: string;
  data_base64: string;
  size_bytes: number;
  title: string;
  doc_category: string;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error(`Failed to read ${file.name}`));
    reader.readAsDataURL(file);
  });
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to decode image scan'));
    img.src = src;
  });
}

/**
 * Processes an uploaded or camera-captured file:
 * - PDFs & SVGs are preserved verbatim.
 * - Images can either be kept in Original Color (resized if > 2200px) OR enhanced
 *   into a high-contrast, shadow-reduced document scan for crisp readability.
 */
export async function processScannedFile(
  file: File,
  mode: 'ENHANCED_SCAN' | 'ORIGINAL',
  defaultCategory = 'PROMISSORY_NOTE'
): Promise<ProcessedScanPayload> {
  const cleanTitle = file.name.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ').trim() || 'Scanned Document';
  const uid = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  if (file.type === 'application/pdf' || file.type === 'image/svg+xml' || !file.type.startsWith('image/')) {
    const dataUrl = await readFileAsDataUrl(file);
    return {
      id: uid,
      file_name: file.name,
      mime_type: file.type || 'application/pdf',
      data_base64: dataUrl,
      size_bytes: file.size,
      title: cleanTitle,
      doc_category: defaultCategory,
    };
  }

  const rawDataUrl = await readFileAsDataUrl(file);

  // Keep small original images untouched if no scan enhancement requested
  if (mode === 'ORIGINAL' && file.size <= 2.2 * 1024 * 1024) {
    return {
      id: uid,
      file_name: file.name,
      mime_type: file.type,
      data_base64: rawDataUrl,
      size_bytes: file.size,
      title: cleanTitle,
      doc_category: defaultCategory,
    };
  }

  const img = await loadImage(rawDataUrl);
  const maxDim = 2200;
  let width = img.naturalWidth || img.width;
  let height = img.naturalHeight || img.height;
  if (width > maxDim || height > maxDim) {
    const scale = maxDim / Math.max(width, height);
    width = Math.round(width * scale);
    height = Math.round(height * scale);
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return {
      id: uid,
      file_name: file.name,
      mime_type: file.type,
      data_base64: rawDataUrl,
      size_bytes: file.size,
      title: cleanTitle,
      doc_category: defaultCategory,
    };
  }

  ctx.drawImage(img, 0, 0, width, height);

  if (mode === 'ENHANCED_SCAN') {
    const imageData = ctx.getImageData(0, 0, width, height);
    const px = imageData.data;
    // Document scan contrast stretch: lifts dim paper background to crisp white and sharpens ink
    for (let i = 0; i < px.length; i += 4) {
      const lum = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
      let stretched = (lum - 128) * 1.48 + 142;
      if (stretched > 218) stretched = 255;
      else if (stretched < 38) stretched = 12;
      const v = Math.max(0, Math.min(255, stretched));
      px[i] = v;
      px[i + 1] = v;
      px[i + 2] = v;
    }
    ctx.putImageData(imageData, 0, 0);
  }

  const outDataUrl = canvas.toDataURL('image/jpeg', 0.86);
  const approxBytes = Math.round(((outDataUrl.length - outDataUrl.indexOf(',') - 1) * 3) / 4);
  const outName = file.name.replace(/\.[^/.]+$/, '') + (mode === 'ENHANCED_SCAN' ? '_scan.jpg' : '.jpg');

  return {
    id: uid,
    file_name: outName,
    mime_type: 'image/jpeg',
    data_base64: outDataUrl,
    size_bytes: approxBytes,
    title: cleanTitle,
    doc_category: defaultCategory,
  };
}

export async function shareLoanDocument(doc: LoanDocumentItem): Promise<void> {
  const url = getDocumentFileUrl(doc.id, false);
  const res = await fetch(url);
  const blob = await res.blob();

  if (Capacitor.isNativePlatform()) {
    const reader = new FileReader();
    const base64: string = await new Promise((resolve, reject) => {
      reader.onload = () => {
        const s = String(reader.result || '');
        resolve(s.includes(',') ? s.split(',')[1] : s);
      };
      reader.onerror = () => reject(new Error('Read failed'));
      reader.readAsDataURL(blob);
    });
    const saved = await Filesystem.writeFile({
      path: doc.file_name,
      data: base64,
      directory: Directory.Cache,
    });
    await Share.share({
      title: doc.title,
      text: `${doc.title} (${doc.doc_category})`,
      url: saved.uri,
    });
    return;
  }

  const file = new File([blob], doc.file_name, { type: doc.mime_type });
  if (typeof navigator !== 'undefined' && navigator.canShare && navigator.canShare({ files: [file] })) {
    await navigator.share({
      title: doc.title,
      files: [file],
    });
    return;
  }

  // Fallback to direct file download
  const a = document.createElement('a');
  a.href = getDocumentFileUrl(doc.id, true);
  a.download = doc.file_name;
  document.body.appendChild(a);
  a.click();
  a.remove();
}
