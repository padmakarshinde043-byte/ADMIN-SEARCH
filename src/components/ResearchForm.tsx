import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  ImagePlus,
  Search,
  X,
} from 'lucide-react';
import type { EvidenceRecord, Language, ResearchDepth } from '../types/research';
import { COPY, EXAMPLE_QUERIES } from '../utils/i18n';

interface ResearchFormProps {
  language: Language;
  isLoading: boolean;
  onSubmit: (payload: {
    channelQuery: string;
    extraHints: string;
    region: string;
    depth: ResearchDepth;
    screenshot: string | null;
    evidenceRecord?: EvidenceRecord | null;
  }) => void;
  onCancel?: () => void;
}

const ACCEPTED_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
const MAX_FILE_BYTES = 6 * 1024 * 1024;

export function ResearchForm({
  language,
  isLoading,
  onSubmit,
  onCancel,
}: ResearchFormProps) {
  const t = COPY[language];
  const [channelQuery, setChannelQuery] = useState('');
  const [region, setRegion] = useState('');
  const [extraHints, setExtraHints] = useState('');
  const [depth, setDepth] = useState<ResearchDepth>('deep');
  const [showMore, setShowMore] = useState(false);
  const [screenshot, setScreenshot] = useState<string | null>(null);
  const [evidenceRecord, setEvidenceRecord] = useState<EvidenceRecord | null>(null);
  const [fileName, setFileName] = useState('');
  const [dragActive, setDragActive] = useState(false);
  const [formError, setFormError] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const computeSha256 = async (file: File): Promise<string> => {
    try {
      const buf = await file.arrayBuffer();
      const hashBuffer = await crypto.subtle.digest('SHA-256', buf);
      return Array.from(new Uint8Array(hashBuffer))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    } catch {
      return '';
    }
  };

  const processFile = useCallback(
    (file: File) => {
      setFormError('');
      if (!ACCEPTED_TYPES.includes(file.type)) {
        setFormError(
          language === 'mr'
            ? 'कृपया फक्त PNG, JPEG, WebP किंवा GIF इमेज अपलोड करा.'
            : 'Please upload only PNG, JPEG, WebP, or GIF images.'
        );
        return;
      }
      if (file.size > MAX_FILE_BYTES) {
        setFormError(
          language === 'mr'
            ? 'इमेज फाईल 6MB पेक्षा लहान असावी.'
            : 'Image file must be smaller than 6MB.'
        );
        return;
      }
      const shaPromise = computeSha256(file);
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result !== 'string') return;
        const rawDataUrl = reader.result;
        const img = new Image();
        img.onload = () => {
          const origWidth = img.naturalWidth || img.width;
          const origHeight = img.naturalHeight || img.height;
          const maxDim = 1400;
          let { width, height } = img;
          if (width > maxDim || height > maxDim) {
            const scale = Math.min(maxDim / width, maxDim / height);
            width = Math.round(width * scale);
            height = Math.round(height * scale);
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          const resolvedName = file.name || 'screenshot.png';
          if (!ctx) {
            setScreenshot(rawDataUrl);
            setFileName(resolvedName);
          } else {
            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(0, 0, width, height);
            ctx.drawImage(img, 0, 0, width, height);
            const compressed = canvas.toDataURL('image/jpeg', 0.84);
            setScreenshot(compressed.length < rawDataUrl.length ? compressed : rawDataUrl);
            setFileName(file.name || 'screenshot.jpg');
          }
          void shaPromise.then((sha256) => {
            if (!sha256) return;
            setEvidenceRecord({
              sha256,
              fileName: resolvedName,
              mimeType: file.type,
              sizeBytes: file.size,
              width: origWidth,
              height: origHeight,
              capturedAt: new Date().toISOString(),
            });
          });
        };
        img.onerror = () => {
          const resolvedName = file.name || 'screenshot.png';
          setScreenshot(rawDataUrl);
          setFileName(resolvedName);
          void shaPromise.then((sha256) => {
            if (!sha256) return;
            setEvidenceRecord({
              sha256,
              fileName: resolvedName,
              mimeType: file.type,
              sizeBytes: file.size,
              width: 0,
              height: 0,
              capturedAt: new Date().toISOString(),
            });
          });
        };
        img.src = rawDataUrl;
      };
      reader.readAsDataURL(file);
    },
    [language]
  );

  // Support Ctrl+V pasting screenshots anywhere on the page when composing
  useEffect(() => {
    const handlePaste = (e: ClipboardEvent) => {
      if (isLoading) return;
      const items = e.clipboardData?.items;
      if (!items) return;
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (item.type.startsWith('image/')) {
          const blob = item.getAsFile();
          if (blob) {
            processFile(blob);
            break;
          }
        }
      }
    };
    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [isLoading, processFile]);

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (file) processFile(file);
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    if (!channelQuery.trim() && !screenshot) {
      setFormError(
        language === 'mr'
          ? 'कृपया चॅनेलचे नाव, लिंक किंवा स्क्रीनशॉट द्या.'
          : 'Please enter a channel name, link, or upload a screenshot.'
      );
      return;
    }
    onSubmit({
      channelQuery: channelQuery.trim(),
      extraHints: extraHints.trim(),
      region: region.trim(),
      depth,
      screenshot,
      evidenceRecord,
    });
  };

  return (
    <section className="max-w-3xl mx-auto w-full">
      <div className="mb-8">
        <h1 className="text-2xl sm:text-4xl font-bold tracking-tight text-[#0F172A] leading-tight [text-wrap:balance]">
          {t.heroTitle}
        </h1>
        <p className="mt-3 text-[15px] sm:text-base text-[#475569] leading-relaxed max-w-2xl">
          {t.heroSubtitle}
        </p>
      </div>

      <form
        onSubmit={handleFormSubmit}
        className="bg-white border border-[#E2E8F0] rounded-xl p-5 sm:p-7 space-y-6"
      >
        {/* Primary Channel Query Input */}
        <div>
          <label
            htmlFor="channel-query"
            className="block text-sm font-semibold text-[#0F172A] mb-2"
          >
            {t.inputLabel}
          </label>
          <div className="relative">
            <Search
              className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              id="channel-query"
              type="text"
              value={channelQuery}
              onChange={(e) => setChannelQuery(e.target.value)}
              placeholder={t.inputPlaceholder}
              disabled={isLoading}
              className="w-full pl-10 pr-4 py-3 text-[15px] text-[#0F172A] bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg placeholder:text-[#94A3B8] focus:bg-white focus:border-[#0F766E] transition-colors disabled:opacity-60"
            />
          </div>
        </div>

        {/* Screenshot Dropzone & Clipboard Paste */}
        <div>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) processFile(file);
              e.target.value = '';
            }}
          />

          {!screenshot ? (
            <button
              type="button"
              disabled={isLoading}
              onClick={() => fileInputRef.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={handleDrop}
              className={`w-full border border-dashed rounded-lg px-5 py-7 flex flex-col items-center justify-center text-center transition-colors cursor-pointer disabled:opacity-60 ${
                dragActive
                  ? 'border-[#0F766E] bg-[#F0FDFA]'
                  : 'border-[#CBD5E1] bg-[#F8FAFC] hover:border-[#0F766E] hover:bg-[#F8FAFC]'
              }`}
            >
              <ImagePlus className="w-6 h-6 text-[#0F766E] mb-2" aria-hidden="true" />
              <span className="text-sm font-semibold text-[#0F172A]">
                {t.uploadTitle}
              </span>
              <span className="mt-1 text-xs text-[#64748B]">
                {t.uploadHint}
              </span>
            </button>
          ) : (
            <div className="border border-[#E2E8F0] rounded-lg p-3 bg-[#F8FAFC] flex items-center gap-4">
              <img
                src={screenshot}
                alt="Uploaded WhatsApp channel screenshot"
                className="w-20 h-20 object-cover rounded-md border border-[#E2E8F0] shrink-0 bg-white"
              />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-[#0F172A] truncate">
                  {fileName}
                </p>
                <p className="text-xs text-[#475569] mt-0.5">
                  {language === 'mr'
                    ? 'स्क्रीनशॉट तयार आहे — तपासणीवेळी नाव, बायो, वॉटरमार्क व लिंक वाचले जातील.'
                    : 'Screenshot ready — name, bio, watermarks & links will be extracted.'}
                </p>
                {evidenceRecord?.sha256 && (
                  <p className="text-[11px] font-mono text-[#0F766E] mt-1 truncate">
                    SHA-256: {evidenceRecord.sha256.slice(0, 16)}…{evidenceRecord.sha256.slice(-8)}
                  </p>
                )}
              </div>
              <button
                type="button"
                disabled={isLoading}
                onClick={() => {
                  setScreenshot(null);
                  setEvidenceRecord(null);
                  setFileName('');
                }}
                className="px-3 py-2 text-xs font-medium text-[#BE123C] hover:bg-[#FFF1F2] rounded-md transition-colors flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
                {t.removeImage}
              </button>
            </div>
          )}
        </div>

        {/* Depth Selector + Collapsible Extra Clues */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pt-1">
          <div>
            <p className="text-xs font-medium text-[#64748B] mb-2">
              {t.depthLabel}
            </p>
            <div
              className="inline-flex items-center p-1 bg-[#F1F5F9] rounded-lg"
              role="group"
              aria-label={t.depthLabel}
            >
              <button
                type="button"
                disabled={isLoading}
                onClick={() => setDepth('standard')}
                className={`px-3.5 py-2 text-xs font-semibold rounded-md transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                  depth === 'standard'
                    ? 'bg-white text-[#0F172A] shadow-sm'
                    : 'text-[#64748B] hover:text-[#0F172A]'
                }`}
              >
                {t.depthStandard}
              </button>
              <button
                type="button"
                disabled={isLoading}
                onClick={() => setDepth('deep')}
                className={`px-3.5 py-2 text-xs font-semibold rounded-md transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                  depth === 'deep'
                    ? 'bg-white text-[#0F766E] shadow-sm'
                    : 'text-[#64748B] hover:text-[#0F172A]'
                }`}
              >
                {t.depthDeep}
              </button>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowMore((v) => !v)}
            className="text-xs font-medium text-[#0F766E] hover:underline flex items-center gap-1 self-start sm:self-end py-2 cursor-pointer whitespace-nowrap shrink-0"
          >
            {t.moreHintsToggle}
            {showMore ? (
              <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
            )}
          </button>
        </div>

        <p className="text-xs text-[#64748B] -mt-3">
          {depth === 'deep' ? t.depthDeepDesc : t.depthStandardDesc}
        </p>

        {showMore && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3 border-t border-[#E2E8F0]">
            <div>
              <label
                htmlFor="region-input"
                className="block text-xs font-semibold text-[#334155] mb-1.5"
              >
                {t.regionLabel}
              </label>
              <input
                id="region-input"
                type="text"
                value={region}
                onChange={(e) => setRegion(e.target.value)}
                placeholder={t.regionPlaceholder}
                disabled={isLoading}
                className="w-full px-3.5 py-2.5 text-sm text-[#0F172A] bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg placeholder:text-[#94A3B8] focus:bg-white focus:border-[#0F766E]"
              />
            </div>
            <div>
              <label
                htmlFor="hints-input"
                className="block text-xs font-semibold text-[#334155] mb-1.5"
              >
                {t.extraHintsLabel}
              </label>
              <input
                id="hints-input"
                type="text"
                value={extraHints}
                onChange={(e) => setExtraHints(e.target.value)}
                placeholder={t.extraHintsPlaceholder}
                disabled={isLoading}
                className="w-full px-3.5 py-2.5 text-sm text-[#0F172A] bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg placeholder:text-[#94A3B8] focus:bg-white focus:border-[#0F766E]"
              />
            </div>
          </div>
        )}

        {formError && (
          <p
            role="alert"
            className="text-sm text-[#BE123C] bg-[#FFF1F2] border border-[#FECDD3] rounded-lg px-4 py-2.5"
          >
            {formError}
          </p>
        )}

        {/* Submit / Cancel Controls */}
        <div className="flex flex-wrap items-center gap-3 pt-1">
          <button
            type="submit"
            disabled={isLoading}
            className="px-6 py-3 text-sm font-semibold text-white bg-[#0F766E] hover:bg-[#0D5F59] rounded-lg transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            {isLoading ? t.searchingBtn : t.startBtn}
          </button>

          {isLoading && onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="px-4 py-3 text-sm font-medium text-[#475569] hover:text-[#0F172A] border border-[#CBD5E1] rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              {t.cancelBtn}
            </button>
          )}
        </div>
      </form>

      {/* Quick Example Triggers */}
      <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-[#64748B]">
        <span className="font-medium text-[#475569]">{t.examplesLabel}</span>
        {EXAMPLE_QUERIES[language].map((ex) => (
          <button
            key={ex.query}
            type="button"
            disabled={isLoading}
            onClick={() => {
              setChannelQuery(ex.query);
              setRegion(ex.region);
              setShowMore(true);
            }}
            className="text-[#0F766E] hover:underline font-medium cursor-pointer whitespace-nowrap disabled:opacity-50"
          >
            {ex.label}
          </button>
        ))}
      </div>
    </section>
  );
}
