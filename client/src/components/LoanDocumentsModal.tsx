import React, { useEffect, useId, useState } from 'react';
import {
  Camera,
  Upload,
  FileText,
  Image as ImageIcon,
  Eye,
  Download,
  Share2,
  Trash2,
  Sparkles,
  ExternalLink,
  X,
  FolderCheck,
} from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import type { ComputedLoan, LoanDocumentItem } from '../types';
import { api, fetchDocumentBlob, formatFileSize, saveBlobAsFile } from '../api';
import {
  ProcessedScanPayload,
  processScannedFile,
  shareLoanDocument,
} from '../scanUtils';
import { ModalDialog } from './ModalDialog';
import { CameraCapture } from './CameraCapture';

export const DOC_CATEGORIES = [
  { value: 'PROMISSORY_NOTE', label: 'Promissory Note' },
  { value: 'CHEQUE', label: 'Cheque / PDC' },
  { value: 'AGREEMENT', label: 'Stamp Agreement' },
  { value: 'ID_PROOF', label: 'ID / KYC Proof' },
  { value: 'COLLATERAL', label: 'Collateral / Other' },
  { value: 'ASSET_PHOTO', label: 'Collateral photo' },
  { value: 'ASSET_DOCUMENT', label: 'Collateral document' },
];

export function formatCategoryLabel(cat: string): string {
  return DOC_CATEGORIES.find((c) => c.value === cat)?.label || cat.replace(/_/g, ' ');
}

interface LoanDocumentsModalProps {
  loan: ComputedLoan | null;
  onClose: () => void;
  onChanged: () => Promise<void> | void;
  pushToast: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

export const LoanDocumentsModal: React.FC<LoanDocumentsModalProps> = ({
  loan,
  onClose,
  onChanged,
  pushToast,
}) => {
  const fileInputId = useId();

  const [docs, setDocs] = useState<LoanDocumentItem[]>([]);
  const [loadingDocs, setLoadingDocs] = useState(false);

  const [selectedCategory, setSelectedCategory] = useState<string>('PROMISSORY_NOTE');
  const [scanMode, setScanMode] = useState<'ENHANCED_SCAN' | 'ORIGINAL'>('ENHANCED_SCAN');
  const [stagedFiles, setStagedFiles] = useState<ProcessedScanPayload[]>([]);
  const [docNotes, setDocNotes] = useState('');
  const [processing, setProcessing] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [dragActive, setDragActive] = useState(false);

  const [previewDoc, setPreviewDoc] = useState<LoanDocumentItem | null>(null);
  // Documents need the Bearer token, so they are fetched and shown through object URLs.
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const previewDocId = previewDoc?.id ?? null;

  useEffect(() => {
    setPreviewUrl(null);
    setPreviewError(null);
    if (previewDocId === null) return;
    let objectUrl: string | null = null;
    let cancelled = false;
    fetchDocumentBlob(previewDocId)
      .then((blob) => {
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setPreviewUrl(objectUrl);
      })
      .catch((err: any) => {
        if (!cancelled) setPreviewError(err?.message || 'Could not load document');
      });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [previewDocId]);

  const handleDownloadDoc = async (doc: LoanDocumentItem) => {
    try {
      if (Capacitor.isNativePlatform()) {
        // Android WebView cannot save object-URL downloads; use the share sheet (Save to Files, etc.).
        await shareLoanDocument(doc);
        return;
      }
      saveBlobAsFile(await fetchDocumentBlob(doc.id), doc.file_name);
    } catch (err: any) {
      pushToast(err?.message || 'Failed to download document', 'error');
    }
  };

  const openPreviewFullScreen = () => {
    if (!previewUrl || !previewDoc) return;
    if (previewDoc.mime_type === 'application/pdf') {
      window.open(previewUrl, '_blank', 'noopener');
      return;
    }
    // Show images inside an <img> so an uploaded SVG can never run script in the app's origin.
    const win = window.open('', '_blank');
    if (!win) return;
    win.document.title = previewDoc.title;
    win.document.body.style.cssText = 'margin:0;background:#111;display:flex;align-items:center;justify-content:center;min-height:100vh';
    const img = win.document.createElement('img');
    img.src = previewUrl;
    img.alt = previewDoc.title;
    img.style.cssText = 'max-width:100%;max-height:100vh;object-fit:contain';
    win.document.body.appendChild(img);
  };

  useEffect(() => {
    if (!loan) {
      setDocs([]);
      setStagedFiles([]);
      setPreviewDoc(null);
      return;
    }
    setDocs(loan.documents || []);
    setLoadingDocs(true);
    api
      .getLoanDocuments(loan.id)
      .then((fresh) => {
        setDocs(fresh);
        if (fresh.length > 0) {
          setPreviewDoc((prev) => prev || fresh[0]);
        }
      })
      .catch(() => {})
      .finally(() => setLoadingDocs(false));
  }, [loan]);

  const handleFilesPicked = async (files: FileList | File[] | null) => {
    if (!files || files.length === 0) return;
    setProcessing(true);
    try {
      const processed: ProcessedScanPayload[] = [];
      for (const f of Array.from(files)) {
        const item = await processScannedFile(f, scanMode, selectedCategory);
        processed.push(item);
      }
      setStagedFiles((prev) => [...prev, ...processed]);
    } catch (err: any) {
      pushToast(err?.message || 'Could not process scanned file', 'error');
    } finally {
      setProcessing(false);
    }
  };

  const handleUploadStaged = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!loan || stagedFiles.length === 0) return;
    setUploading(true);
    try {
      let lastUploaded: LoanDocumentItem | null = null;
      for (const item of stagedFiles) {
        lastUploaded = await api.uploadLoanDocument(loan.id, {
          doc_category: item.doc_category,
          title: item.title,
          file_name: item.file_name,
          mime_type: item.mime_type,
          data_base64: item.data_base64,
          notes: docNotes,
        });
      }
      const fresh = await api.getLoanDocuments(loan.id);
      setDocs(fresh);
      if (lastUploaded) setPreviewDoc(lastUploaded);
      setStagedFiles([]);
      setDocNotes('');
      pushToast(`Stored ${stagedFiles.length} scanned document(s) on ${loan.loan_code}!`);
      await onChanged();
    } catch (err: any) {
      pushToast(err?.message || 'Failed to upload scanned document', 'error');
    } finally {
      setUploading(false);
    }
  };

  const handleDeleteDoc = async (doc: LoanDocumentItem) => {
    try {
      await api.deleteLoanDocument(doc.id);
      setDocs((prev) => prev.filter((d) => d.id !== doc.id));
      if (previewDoc?.id === doc.id) {
        setPreviewDoc(null);
      }
      pushToast(`Removed "${doc.title}"`, 'info');
      await onChanged();
    } catch (err: any) {
      pushToast(err?.message || 'Failed to delete document', 'error');
    }
  };

  return (
    <ModalDialog
      open={Boolean(loan)}
      onClose={onClose}
      title={loan ? `Scanned Documents Vault — ${loan.loan_code}` : 'Scanned Documents'}
      subtitle={
        loan
          ? `${loan.client_name} • Store promissory notes, cheques, stamp agreements, and KYC scans`
          : undefined
      }
      maxWidthClass="max-w-3xl"
    >
      {loan && (
        <div className="space-y-5">
          {/* 1. Scan / Upload Section */}
          <form
            onSubmit={handleUploadStaged}
            className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 space-y-3.5"
          >
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <fieldset>
                <legend className="lf-label">Document Category</legend>
                <div className="flex flex-wrap gap-1.5">
                  {DOC_CATEGORIES.map((cat) => (
                    <label
                      key={cat.value}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold cursor-pointer has-[:checked]:border-emerald-600 has-[:checked]:bg-emerald-50 dark:has-[:checked]:bg-emerald-950/70 has-[:checked]:text-emerald-800 dark:has-[:checked]:text-emerald-300"
                    >
                      <input
                        type="radio"
                        name="vault_doc_category"
                        value={cat.value}
                        checked={selectedCategory === cat.value}
                        onChange={() => setSelectedCategory(cat.value)}
                        className="visually-hidden"
                      />
                      <span>{cat.label}</span>
                    </label>
                  ))}
                </div>
              </fieldset>

              <fieldset>
                <legend className="lf-label">Image Scan Enhancement</legend>
                <div className="grid grid-cols-2 gap-2">
                  <label className="flex items-center gap-2 p-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold cursor-pointer has-[:checked]:border-emerald-600 has-[:checked]:bg-emerald-50 dark:has-[:checked]:bg-emerald-950/60">
                    <input
                      type="radio"
                      name="vault_scan_mode"
                      value="ENHANCED_SCAN"
                      checked={scanMode === 'ENHANCED_SCAN'}
                      onChange={() => setScanMode('ENHANCED_SCAN')}
                      className="accent-emerald-600"
                    />
                    <span className="flex items-center gap-1">
                      <Sparkles className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      Crisp B&amp;W Scan
                    </span>
                  </label>

                  <label className="flex items-center gap-2 p-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold cursor-pointer has-[:checked]:border-emerald-600 has-[:checked]:bg-emerald-50 dark:has-[:checked]:bg-emerald-950/60">
                    <input
                      type="radio"
                      name="vault_scan_mode"
                      value="ORIGINAL"
                      checked={scanMode === 'ORIGINAL'}
                      onChange={() => setScanMode('ORIGINAL')}
                      className="accent-emerald-600"
                    />
                    <span>Original Color</span>
                  </label>
                </div>
              </fieldset>
            </div>

            {/* Camera & File Dropzone */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragActive(false);
                handleFilesPicked(e.dataTransfer.files);
              }}
              className={`rounded-xl border-2 border-dashed p-4 transition-colors ${
                dragActive
                  ? 'border-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/40'
                  : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900'
              }`}
            >
              <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
                <div className="text-center sm:text-left">
                  <div className="text-sm font-bold text-slate-800 dark:text-slate-100">
                    {processing ? 'Enhancing & Preparing Scan...' : 'Capture or Drop Scanned Documents'}
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Supports PDF, JPG, PNG, WebP (up to 25 MB per document)
                  </p>
                </div>

                <div className="flex items-center gap-2 flex-wrap justify-center">
                  {/* Android / Mobile Rear Camera Capture */}
                  <button
                    type="button"
                    onClick={() => setCameraOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-sm"
                  >
                    <Camera className="w-4 h-4" /> Scan with Camera
                  </button>
                  <CameraCapture
                    open={cameraOpen}
                    title="Scan document"
                    hint="Fit the whole page inside the frame, then tap the button"
                    documentGuide
                    onClose={() => setCameraOpen(false)}
                    onCapture={(file) => handleFilesPicked([file])}
                  />

                  {/* Multi-file PDF / Image Picker */}
                  <div>
                    <input
                      id={fileInputId}
                      type="file"
                      accept="application/pdf,image/*"
                      multiple
                      onChange={(e) => {
                        handleFilesPicked(e.target.files);
                        e.target.value = '';
                      }}
                      className="visually-hidden"
                    />
                    <label
                      htmlFor={fileInputId}
                      className="lf-file-trigger inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold cursor-pointer"
                    >
                      <Upload className="w-4 h-4 text-emerald-600" /> Choose PDF / Image
                    </label>
                  </div>
                </div>
              </div>
            </div>

            {/* Staged Queue Ready to Save */}
            {stagedFiles.length > 0 && (
              <div className="space-y-3 pt-1">
                <div className="text-xs font-bold text-emerald-700 dark:text-emerald-400">
                  Ready to Save ({stagedFiles.length} scan{stagedFiles.length === 1 ? '' : 's'}):
                </div>
                <div className="space-y-2">
                  {stagedFiles.map((st, idx) => (
                    <div
                      key={st.id}
                      className="flex items-center gap-3 p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-800"
                    >
                      {st.mime_type.startsWith('image/') ? (
                        <img
                          src={st.data_base64}
                          alt={st.title}
                          className="w-12 h-12 rounded-lg object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                        />
                      ) : (
                        <div className="w-12 h-12 rounded-lg bg-red-50 dark:bg-red-950/60 text-red-600 flex items-center justify-center shrink-0">
                          <FileText className="w-6 h-6" />
                        </div>
                      )}
                      <div className="flex-1 min-w-0">
                        <label htmlFor={`staged-title-${st.id}`} className="sr-only">
                          Document Title
                        </label>
                        <input
                          id={`staged-title-${st.id}`}
                          type="text"
                          value={st.title}
                          onChange={(e) => {
                            const val = e.target.value;
                            setStagedFiles((prev) =>
                              prev.map((p, i) => (i === idx ? { ...p, title: val } : p))
                            );
                          }}
                          className="w-full text-xs font-semibold bg-transparent border-b border-slate-200 dark:border-slate-700 pb-1 focus:outline-none focus:border-emerald-600"
                        />
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          {formatCategoryLabel(st.doc_category)} • {formatFileSize(st.size_bytes)}
                        </div>
                      </div>
                      <button
                        type="button"
                        aria-label={`Remove ${st.title}`}
                        onClick={() => setStagedFiles((prev) => prev.filter((p) => p.id !== st.id))}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-red-600"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>

                <div className="flex flex-col sm:flex-row gap-2">
                  <div className="flex-1">
                    <label htmlFor="vault-doc-notes" className="sr-only">
                      Storage location or document notes
                    </label>
                    <input
                      id="vault-doc-notes"
                      type="text"
                      value={docNotes}
                      onChange={(e) => setDocNotes(e.target.value)}
                      placeholder="Optional note (e.g. Original kept in Locker #2, Cheque dated...)"
                      className="lf-input !min-h-[42px] !py-2 !text-xs"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={uploading}
                    className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shrink-0"
                  >
                    {uploading ? 'Storing Scans...' : `Store ${stagedFiles.length} Scan(s)`}
                  </button>
                </div>
              </div>
            )}
          </form>

          {/* 2. Stored Documents List + Live Preview Split */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold flex items-center gap-2">
                <FolderCheck className="w-4 h-4 text-emerald-600" />
                Stored Loan Documents ({docs.length})
              </h3>
              {loadingDocs && <span className="text-xs text-slate-400">Refreshing...</span>}
            </div>

            {docs.length === 0 ? (
              <div className="p-8 rounded-2xl border border-slate-200 dark:border-slate-800 text-center text-xs text-slate-500">
                No scanned documents stored for {loan.loan_code} yet. Use <strong>Scan with Camera</strong> or{' '}
                <strong>Choose PDF / Image</strong> above to attach scans.
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                {/* List of Stored Docs */}
                <div className="lg:col-span-6 space-y-2 max-h-80 overflow-y-auto pr-1">
                  {docs.map((doc) => {
                    const isSelected = previewDoc?.id === doc.id;
                    const isPdf = doc.mime_type === 'application/pdf';
                    return (
                      <div
                        key={doc.id}
                        className={`p-3 rounded-xl border transition-colors ${
                          isSelected
                            ? 'border-emerald-600 bg-emerald-50/50 dark:bg-emerald-950/40'
                            : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => setPreviewDoc(doc)}
                            className="flex items-start gap-2.5 text-left min-w-0 flex-1"
                          >
                            <div
                              className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                                isPdf
                                  ? 'bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300'
                                  : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                              }`}
                            >
                              {isPdf ? <FileText className="w-4 h-4" /> : <ImageIcon className="w-4 h-4" />}
                            </div>
                            <div className="min-w-0">
                              <div className="font-bold text-xs text-slate-900 dark:text-white truncate">
                                {doc.title}
                              </div>
                              <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
                                <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-semibold">
                                  {formatCategoryLabel(doc.doc_category)}
                                </span>
                                <span className="text-[11px] text-slate-500">
                                  {formatFileSize(doc.file_size)}
                                </span>
                              </div>
                              {doc.notes && (
                                <p className="text-[11px] text-slate-500 mt-1 truncate">{doc.notes}</p>
                              )}
                            </div>
                          </button>

                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => setPreviewDoc(doc)}
                              title="Preview scan"
                              aria-label={`Preview ${doc.title}`}
                              className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDownloadDoc(doc)}
                              title="Download file"
                              aria-label={`Download ${doc.title}`}
                              className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
                            >
                              <Download className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => shareLoanDocument(doc)}
                              title="Share scan"
                              aria-label={`Share ${doc.title}`}
                              className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
                            >
                              <Share2 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteDoc(doc)}
                              title="Delete scan"
                              aria-label={`Delete ${doc.title}`}
                              className="p-1.5 rounded-lg hover:bg-red-50 dark:hover:bg-red-950/50 text-red-600"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Inline Document Preview Pane */}
                <div className="lg:col-span-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100/70 dark:bg-slate-950 p-3 flex flex-col justify-between min-h-[240px]">
                  {previewDoc ? (
                    <>
                      <div className="flex items-center justify-between gap-2 pb-2 mb-2 border-b border-slate-200 dark:border-slate-800">
                        <span className="text-xs font-bold truncate">{previewDoc.title}</span>
                        <button
                          type="button"
                          onClick={openPreviewFullScreen}
                          disabled={!previewUrl}
                          className="text-[11px] font-semibold text-emerald-600 hover:underline disabled:opacity-50 inline-flex items-center gap-1 shrink-0"
                        >
                          Full Screen <ExternalLink className="w-3 h-3" />
                        </button>
                      </div>
                      <div className="flex-1 flex items-center justify-center overflow-hidden rounded-lg bg-white dark:bg-slate-900">
                        {previewError ? (
                          <p role="alert" className="text-xs text-red-600 dark:text-red-400 p-3 text-center">{previewError}</p>
                        ) : !previewUrl ? (
                          <p className="text-xs text-slate-500 p-3">Loading document...</p>
                        ) : previewDoc.mime_type === 'application/pdf' ? (
                          <iframe
                            title={previewDoc.title}
                            src={previewUrl}
                            className="w-full h-64 border-0 rounded-lg"
                          />
                        ) : (
                          <img
                            src={previewUrl}
                            alt={previewDoc.title}
                            className="max-h-64 w-auto object-contain rounded-lg"
                          />
                        )}
                      </div>
                    </>
                  ) : (
                    <div className="m-auto text-xs text-slate-500 text-center">
                      Select any stored document to preview it here.
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </ModalDialog>
  );
};
