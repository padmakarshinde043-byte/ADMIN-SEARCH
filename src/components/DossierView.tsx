import React, { useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Loader2,
  Printer,
  Scale,
  Search,
  Send,
  ShieldCheck,
} from 'lucide-react';
import type {
  DomainIntelResult,
  FollowUpEntry,
  Language,
  ResearchDossier,
  YouTubeInspectionResult,
} from '../types/research';
import { COPY } from '../utils/i18n';
import {
  confidenceColorClass,
  dossierToMarkdown,
  formatTimestamp,
  generateStructuredDorks,
  isSafeHttpUrl,
  matchBarColor,
  matchScoreColor,
  triggerDownload,
} from '../utils/helpers';
import { EntityGraph } from './EntityGraph';
import { YouTubeInspector } from './YouTubeInspector';

type TabKey =
  | 'overview'
  | 'admins'
  | 'footprint'
  | 'tools'
  | 'graph'
  | 'sources'
  | 'leads';

interface DossierViewProps {
  dossier: ResearchDossier;
  language: Language;
  onNewResearch: () => void;
  onFollowUpAdded: (dossierId: string, entry: FollowUpEntry) => void;
  onYouTubeInspected?: (dossierId: string, result: YouTubeInspectionResult) => void;
  onDomainIntelAdded?: (dossierId: string, result: DomainIntelResult) => void;
}

export function DossierView({
  dossier,
  language,
  onNewResearch,
  onFollowUpAdded,
  onYouTubeInspected,
  onDomainIntelAdded,
}: DossierViewProps) {
  const t = COPY[language];
  const [activeTab, setActiveTab] = useState<TabKey>('overview');
  const [copied, setCopied] = useState(false);
  const [copiedKey, setCopiedKey] = useState('');
  const [followUpQ, setFollowUpQ] = useState('');
  const [followUpLoading, setFollowUpLoading] = useState(false);
  const [followUpError, setFollowUpError] = useState('');

  const handleCopySummary = async () => {
    try {
      await navigator.clipboard.writeText(dossierToMarkdown(dossier));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard failure silently
    }
  };

  const handleDownloadMd = () => {
    const safeName = (dossier.channelProfile.name || 'report')
      .replace(/[^\p{L}\p{N}-]+/gu, '-')
      .slice(0, 48);
    triggerDownload(
      dossierToMarkdown(dossier),
      `shodhak-${safeName}.md`,
      'text/markdown;charset=utf-8'
    );
  };

  const handleDownloadJson = () => {
    const safeName = (dossier.channelProfile.name || 'report')
      .replace(/[^\p{L}\p{N}-]+/gu, '-')
      .slice(0, 48);
    triggerDownload(
      JSON.stringify(dossier, null, 2),
      `shodhak-${safeName}.json`,
      'application/json;charset=utf-8'
    );
  };

  const handleFollowUpSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = followUpQ.trim();
    if (!q || followUpLoading) return;
    setFollowUpError('');
    setFollowUpLoading(true);
    try {
      const contextSummary = [
        `Channel: ${dossier.channelProfile.name}`,
        `Summary: ${dossier.executiveSummary}`,
        `Organization: ${dossier.organizationInfo.name} (${dossier.organizationInfo.officialWebsite})`,
        `Candidate Admins: ${dossier.adminCandidates.map((a) => `${a.name} (${a.role}, ${a.confidence})`).join('; ')}`,
      ].join('\n');

      const resp = await fetch('/api/followup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: q,
          channelName: dossier.channelProfile.name || dossier.queryInput,
          contextSummary,
          language,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data?.error || 'Request failed');
      }
      onFollowUpAdded(dossier.id, data as FollowUpEntry);
      setFollowUpQ('');
    } catch (err) {
      setFollowUpError(
        err instanceof Error
          ? err.message
          : language === 'mr'
            ? 'पुढील शोध घेताना अडचण आली.'
            : 'Failed to run follow-up search.'
      );
    } finally {
      setFollowUpLoading(false);
    }
  };

  const handleCopyText = async (value: string, key: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(''), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  const tabs: Array<{ key: TabKey; label: string }> = [
    { key: 'overview', label: t.tabs.overview },
    { key: 'admins', label: t.tabs.admins },
    { key: 'footprint', label: t.tabs.footprint },
    { key: 'tools', label: t.tabs.tools },
    { key: 'graph', label: t.tabs.graph },
    { key: 'sources', label: t.tabs.sources },
    { key: 'leads', label: t.tabs.leads },
  ];

  const structuredDorks = generateStructuredDorks(dossier, language);

  return (
    <article className="max-w-5xl mx-auto w-full space-y-6">
      {/* Warning Notices (e.g., search quota fallback) */}
      {dossier.warnings && dossier.warnings.length > 0 && (
        <div
          role="status"
          className="bg-[#FFFBEB] border border-[#FDE68A] text-[#92400E] rounded-xl px-5 py-4 text-xs sm:text-sm leading-relaxed space-y-1.5"
        >
          {dossier.warnings.map((w, idx) => (
            <p key={idx}>{w}</p>
          ))}
        </div>
      )}

      {/* Header Card */}
      <div className="bg-white border border-[#E2E8F0] rounded-xl p-5 sm:p-7">
        <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-5">
          <div className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#64748B]">
              <span>{formatTimestamp(dossier.createdAt, language)}</span>
              <span aria-hidden="true">·</span>
              <span>
                {dossier.depth === 'deep' ? t.depthDeep : t.depthStandard}
              </span>
              <span aria-hidden="true">·</span>
              <span
                className={
                  dossier.channelProfile.verified
                    ? 'text-[#0F766E] font-medium'
                    : ''
                }
              >
                {dossier.channelProfile.verified
                  ? t.verifiedLabel
                  : t.notVerifiedLabel}
              </span>
            </div>

            <h1 className="text-2xl sm:text-3xl font-bold text-[#0F172A] tracking-tight break-words">
              {dossier.channelProfile.name || dossier.queryInput}
            </h1>

            {dossier.channelProfile.alternateNames?.length > 0 && (
              <p className="text-xs text-[#64748B]">
                {dossier.channelProfile.alternateNames.join(' · ')}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0 no-print">
            <button
              type="button"
              onClick={handleCopySummary}
              className="px-3 py-2 text-xs font-medium text-[#334155] border border-[#CBD5E1] hover:bg-[#F8FAFC] rounded-lg inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              {copied ? (
                <Check className="w-3.5 h-3.5 text-[#0F766E]" aria-hidden="true" />
              ) : (
                <Copy className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              {copied ? t.copied : t.copySummary}
            </button>
            <button
              type="button"
              onClick={handleDownloadMd}
              className="px-3 py-2 text-xs font-medium text-[#334155] border border-[#CBD5E1] hover:bg-[#F8FAFC] rounded-lg inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              {t.exportMarkdown}
            </button>
            <button
              type="button"
              onClick={handleDownloadJson}
              className="px-3 py-2 text-xs font-medium text-[#334155] border border-[#CBD5E1] hover:bg-[#F8FAFC] rounded-lg inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              {t.exportJson}
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="px-3 py-2 text-xs font-medium text-[#334155] border border-[#CBD5E1] hover:bg-[#F8FAFC] rounded-lg inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Printer className="w-3.5 h-3.5" aria-hidden="true" />
              {t.printReport}
            </button>
          </div>
        </div>

        {/* Clean 4-column tabular summary row */}
        <div className="mt-6 pt-5 border-t border-[#E2E8F0] grid grid-cols-2 sm:grid-cols-4 gap-6">
          <div>
            <p className="text-xs text-[#64748B]">{t.statsAdmins}</p>
            <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-[#0F172A]">
              {dossier.adminCandidates.length}
            </p>
          </div>
          <div>
            <p className="text-xs text-[#64748B]">{t.statsContacts}</p>
            <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-[#0F172A]">
              {dossier.publicContacts.length}
            </p>
          </div>
          <div>
            <p className="text-xs text-[#64748B]">{t.statsProfiles}</p>
            <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-[#0F172A]">
              {dossier.digitalFootprint.length}
            </p>
          </div>
          <div>
            <p className="text-xs text-[#64748B]">{t.statsSources}</p>
            <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-[#0F766E]">
              {dossier.allSources.length}
            </p>
          </div>
        </div>
      </div>

      {/* Interactive Segmented Tab Bar */}
      <div className="flex items-center gap-1 p-1 bg-[#E2E8F0]/60 rounded-lg overflow-x-auto no-print">
        {tabs.map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setActiveTab(tab.key)}
            className={`px-3.5 py-2 text-xs font-semibold rounded-md transition-all whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === tab.key
                ? 'bg-white text-[#0F766E] shadow-sm'
                : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* TAB 1: OVERVIEW */}
      {activeTab === 'overview' && (
        <div className="space-y-6">
          <div className="bg-white border border-[#E2E8F0] rounded-xl p-6 space-y-3">
            <h2 className="text-base font-bold text-[#0F172A]">
              {t.executiveTitle}
            </h2>
            <p className="text-[15px] text-[#334155] leading-relaxed whitespace-pre-line">
              {dossier.executiveSummary}
            </p>
            {dossier.transparencyNote && (
              <p className="text-xs text-[#64748B] pt-3 border-t border-[#F1F5F9] leading-relaxed">
                <strong className="text-[#475569]">
                  {t.transparencyHeading}:
                </strong>{' '}
                {dossier.transparencyNote}
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Channel Profile */}
            <div className="bg-white border border-[#E2E8F0] rounded-xl p-6 space-y-3">
              <h3 className="text-sm font-bold text-[#0F172A]">
                {t.channelInfoTitle}
              </h3>
              <dl className="divide-y divide-[#F1F5F9] text-sm">
                <div className="py-2 flex justify-between gap-4">
                  <dt className="text-[#64748B]">
                    {language === 'mr' ? 'वर्ग' : 'Category'}
                  </dt>
                  <dd className="text-[#0F172A] font-medium text-right">
                    {dossier.channelProfile.category || '-'}
                  </dd>
                </div>
                <div className="py-2 flex justify-between gap-4">
                  <dt className="text-[#64748B]">
                    {language === 'mr' ? 'फॉलोअर्स' : 'Followers'}
                  </dt>
                  <dd className="font-mono tabular-nums text-[#0F172A] text-right">
                    {dossier.channelProfile.followers || '-'}
                  </dd>
                </div>
                <div className="py-2 flex justify-between gap-4">
                  <dt className="text-[#64748B]">
                    {language === 'mr' ? 'भाषा' : 'Language'}
                  </dt>
                  <dd className="text-[#0F172A] text-right">
                    {dossier.channelProfile.language || '-'}
                  </dd>
                </div>
                <div className="py-2 flex justify-between gap-4">
                  <dt className="text-[#64748B]">
                    {language === 'mr' ? 'संभाव्य मूळ स्थान' : 'Origin'}
                  </dt>
                  <dd className="text-[#0F172A] text-right">
                    {dossier.channelProfile.estimatedOrigin || '-'}
                  </dd>
                </div>
                {isSafeHttpUrl(dossier.channelProfile.inviteLink) && (
                  <div className="py-2 flex justify-between gap-4">
                    <dt className="text-[#64748B] shrink-0">WhatsApp Link</dt>
                    <dd className="text-right min-w-0">
                      <a
                        href={dossier.channelProfile.inviteLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[#0F766E] hover:underline font-mono text-xs break-all inline-flex items-center gap-1"
                      >
                        {dossier.channelProfile.inviteLink}
                        <ExternalLink className="w-3 h-3 shrink-0" aria-hidden="true" />
                      </a>
                    </dd>
                  </div>
                )}
              </dl>
              {dossier.channelProfile.description && (
                <p className="text-xs text-[#475569] pt-2 leading-relaxed">
                  {dossier.channelProfile.description}
                </p>
              )}
            </div>

            {/* Organization Info */}
            <div className="bg-white border border-[#E2E8F0] rounded-xl p-6 space-y-3">
              <h3 className="text-sm font-bold text-[#0F172A]">
                {t.orgInfoTitle}
              </h3>
              <dl className="divide-y divide-[#F1F5F9] text-sm">
                <div className="py-2 flex justify-between gap-4">
                  <dt className="text-[#64748B]">
                    {language === 'mr' ? 'नाव' : 'Name'}
                  </dt>
                  <dd className="text-[#0F172A] font-medium text-right">
                    {dossier.organizationInfo.name || '-'}
                  </dd>
                </div>
                <div className="py-2 flex justify-between gap-4">
                  <dt className="text-[#64748B]">
                    {language === 'mr' ? 'प्रकार' : 'Type'}
                  </dt>
                  <dd className="text-[#0F172A] text-right">
                    {dossier.organizationInfo.type || '-'}
                  </dd>
                </div>
                <div className="py-2 flex justify-between gap-4">
                  <dt className="text-[#64748B]">
                    {language === 'mr' ? 'संस्थापक / मालक' : 'Founder / Owner'}
                  </dt>
                  <dd className="text-[#0F172A] font-medium text-right">
                    {dossier.organizationInfo.founderOrOwner || '-'}
                  </dd>
                </div>
                <div className="py-2 flex justify-between gap-4">
                  <dt className="text-[#64748B]">{t.locationLabel}</dt>
                  <dd className="text-[#0F172A] text-right">
                    {dossier.organizationInfo.location || '-'}
                  </dd>
                </div>
                {isSafeHttpUrl(dossier.organizationInfo.officialWebsite) && (
                  <div className="py-2 flex justify-between gap-4">
                    <dt className="text-[#64748B] shrink-0">Website</dt>
                    <dd className="text-right min-w-0">
                      <a
                        href={dossier.organizationInfo.officialWebsite}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[#0F766E] hover:underline font-mono text-xs break-all inline-flex items-center gap-1"
                      >
                        {dossier.organizationInfo.officialWebsite}
                        <ExternalLink className="w-3 h-3 shrink-0" aria-hidden="true" />
                      </a>
                    </dd>
                  </div>
                )}
              </dl>
              {dossier.organizationInfo.details && (
                <p className="text-xs text-[#475569] pt-2 leading-relaxed">
                  {dossier.organizationInfo.details}
                </p>
              )}
            </div>
          </div>

          {/* SHA-256 Evidence Preservation Record */}
          {dossier.evidenceRecord && (
            <div className="bg-white border border-[#E2E8F0] rounded-xl p-5 sm:p-6 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-[#0F172A] inline-flex items-center gap-2">
                  <ShieldCheck
                    className="w-4 h-4 text-[#0F766E]"
                    aria-hidden="true"
                  />
                  {language === 'mr'
                    ? 'पुरावा सुरक्षितता नोंद (SHA-256 Hash)'
                    : 'Screenshot Evidence Preservation (SHA-256)'}
                </h3>
                <button
                  type="button"
                  onClick={() =>
                    handleCopyText(dossier.evidenceRecord!.sha256, 'sha256')
                  }
                  className="text-xs font-medium text-[#0F766E] hover:underline inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                >
                  {copiedKey === 'sha256' ? (
                    <Check className="w-3.5 h-3.5" aria-hidden="true" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  {copiedKey === 'sha256'
                    ? t.copied
                    : language === 'mr'
                      ? 'Hash कॉपी'
                      : 'Copy Hash'}
                </button>
              </div>
              <p className="font-mono text-xs text-[#0F172A] break-all bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg px-3.5 py-2">
                {dossier.evidenceRecord.sha256}
              </p>
              <p className="text-xs text-[#64748B] font-mono">
                {[
                  dossier.evidenceRecord.fileName,
                  dossier.evidenceRecord.width > 0
                    ? `${dossier.evidenceRecord.width}x${dossier.evidenceRecord.height}`
                    : '',
                  `${Math.max(1, Math.round(dossier.evidenceRecord.sizeBytes / 1024))} KB`,
                  formatTimestamp(dossier.evidenceRecord.capturedAt, language),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            </div>
          )}

          {/* Privacy Notice */}
          <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl p-5 text-xs text-[#475569] leading-relaxed">
            <strong className="text-[#0F172A]">{t.privacyHeading}:</strong>{' '}
            {dossier.privacyNotice}
          </div>
        </div>
      )}

      {/* TAB 2: ADMINS & CONTACTS */}
      {activeTab === 'admins' && (
        <div className="space-y-6">
          <section className="space-y-4">
            <h2 className="text-base font-bold text-[#0F172A]">
              {t.adminListTitle}
            </h2>
            {dossier.adminCandidates.length === 0 ? (
              <div className="bg-white border border-[#E2E8F0] rounded-xl p-6 text-sm text-[#475569]">
                {t.noAdminsFound}
              </div>
            ) : (
              dossier.adminCandidates.map((admin, idx) => (
                <div
                  key={`${admin.name}-${idx}`}
                  className="bg-white border border-[#E2E8F0] rounded-xl p-6 space-y-4"
                >
                  <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="text-lg font-bold text-[#0F172A]">
                        {admin.name}
                      </h3>
                      <p className="text-xs text-[#64748B] mt-0.5">
                        {[admin.role, admin.organization, admin.location]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    </div>
                    <div className="flex sm:flex-col sm:items-end gap-2 sm:gap-0.5 shrink-0">
                      {typeof admin.matchScore === 'number' && (
                        <span
                          className={`text-lg font-bold font-mono tabular-nums ${matchScoreColor(
                            admin.matchScore
                          )}`}
                        >
                          {admin.matchScore}%{' '}
                          <span className="text-[11px] font-sans font-medium text-[#64748B]">
                            {language === 'mr' ? 'जुळणी' : 'match'}
                          </span>
                        </span>
                      )}
                      <span
                        className={`text-xs font-semibold ${confidenceColorClass(
                          admin.confidence
                        )}`}
                      >
                        {t.confidence[admin.confidence] || admin.confidence}
                      </span>
                    </div>
                  </div>

                  {typeof admin.matchScore === 'number' && (
                    <div className="space-y-2.5">
                      <div className="w-full h-1.5 bg-[#E2E8F0] rounded-full overflow-hidden">
                        <div
                          className={`h-full transition-all ${matchBarColor(
                            admin.matchScore
                          )}`}
                          style={{
                            width: `${Math.max(2, Math.min(100, admin.matchScore))}%`,
                          }}
                        />
                      </div>
                      {admin.matchBreakdown && admin.matchBreakdown.length > 0 && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-x-4 gap-y-2 text-[11px]">
                          {admin.matchBreakdown.map((sig) => (
                            <div key={sig.key} className="min-w-0">
                              <div className="flex items-center justify-between gap-1.5">
                                <span className="text-[#475569] truncate">
                                  {language === 'mr' ? sig.labelMr : sig.labelEn}
                                </span>
                                <span
                                  className={`font-mono tabular-nums font-semibold shrink-0 ${
                                    sig.matched
                                      ? 'text-[#0F766E]'
                                      : 'text-[#94A3B8]'
                                  }`}
                                >
                                  {sig.points}/{sig.maxPoints}
                                </span>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  <p className="text-sm text-[#334155] leading-relaxed">
                    {admin.confidenceReason}
                  </p>

                  {(admin.publicEmail || admin.publicPhone) && (
                    <div className="flex flex-wrap gap-x-8 gap-y-2 text-sm pt-2 border-t border-[#F1F5F9]">
                      {admin.publicEmail && (
                        <div>
                          <span className="text-xs text-[#64748B] block">
                            {t.emailLabel}
                          </span>
                          <span className="font-mono text-[#0F172A]">
                            {admin.publicEmail}
                          </span>
                        </div>
                      )}
                      {admin.publicPhone && (
                        <div>
                          <span className="text-xs text-[#64748B] block">
                            {t.phoneLabel}
                          </span>
                          <span className="font-mono tabular-nums text-[#0F172A]">
                            {admin.publicPhone}
                          </span>
                        </div>
                      )}
                    </div>
                  )}

                  {admin.supportingEvidence?.length > 0 && (
                    <div className="pt-2 border-t border-[#F1F5F9]">
                      <p className="text-xs font-semibold text-[#475569] mb-1.5">
                        {t.evidenceLabel}
                      </p>
                      <ul className="list-disc list-inside space-y-1 text-xs text-[#334155]">
                        {admin.supportingEvidence.map((ev, eIdx) => (
                          <li key={eIdx} className="leading-relaxed">
                            {ev}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {(admin.publicProfiles?.length > 0 ||
                    admin.sourceUrls?.length > 0) && (
                    <div className="pt-2 border-t border-[#F1F5F9] flex flex-wrap gap-x-4 gap-y-2 text-xs">
                      {admin.publicProfiles
                        ?.filter((p) => isSafeHttpUrl(p.url))
                        .map((p, pIdx) => (
                          <a
                            key={pIdx}
                            href={p.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-[#0F766E] hover:underline inline-flex items-center gap-1 font-medium"
                          >
                            {p.platform}
                            {p.handle ? ` (${p.handle})` : ''}
                            <ExternalLink className="w-3 h-3" aria-hidden="true" />
                          </a>
                        ))}
                      {admin.sourceUrls
                        ?.filter((u) => isSafeHttpUrl(u))
                        .slice(0, 3)
                        .map((u, uIdx) => (
                          <a
                            key={`s-${uIdx}`}
                            href={u}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-[#475569] hover:text-[#0F766E] hover:underline inline-flex items-center gap-1 font-mono"
                          >
                            {t.openSource} {uIdx + 1}
                            <ExternalLink className="w-3 h-3" aria-hidden="true" />
                          </a>
                        ))}
                    </div>
                  )}
                </div>
              ))
            )}
          </section>

          {/* Public Contacts Table */}
          <section className="bg-white border border-[#E2E8F0] rounded-xl p-6 space-y-4">
            <h2 className="text-base font-bold text-[#0F172A]">
              {t.publicContactsTitle}
            </h2>
            {dossier.publicContacts.length === 0 ? (
              <p className="text-sm text-[#64748B]">{t.noContactsFound}</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#E2E8F0] text-xs text-[#64748B]">
                      <th className="py-2 pr-4 font-semibold">
                        {language === 'mr' ? 'प्रकार' : 'Type'}
                      </th>
                      <th className="py-2 pr-4 font-semibold">
                        {language === 'mr' ? 'संपर्क तपशील' : 'Value'}
                      </th>
                      <th className="py-2 pr-4 font-semibold">
                        {language === 'mr' ? 'संदर्भ' : 'Context'}
                      </th>
                      <th className="py-2 font-semibold text-right">
                        {language === 'mr' ? 'स्रोत' : 'Source'}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F5F9]">
                    {dossier.publicContacts.map((c, idx) => (
                      <tr key={idx} className="hover:bg-[#F8FAFC]">
                        <td className="py-2.5 pr-4 text-xs font-medium text-[#475569] whitespace-nowrap">
                          {c.type}
                        </td>
                        <td className="py-2.5 pr-4 font-mono text-xs text-[#0F172A] break-all">
                          {c.value}
                        </td>
                        <td className="py-2.5 pr-4 text-xs text-[#475569]">
                          {c.context}
                        </td>
                        <td className="py-2.5 text-right whitespace-nowrap">
                          {isSafeHttpUrl(c.sourceUrl) ? (
                            <a
                              href={c.sourceUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-xs text-[#0F766E] hover:underline inline-flex items-center gap-1"
                            >
                              {t.openSource}
                              <ExternalLink className="w-3 h-3" aria-hidden="true" />
                            </a>
                          ) : (
                            <span className="text-xs text-[#94A3B8]">-</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 3: DIGITAL FOOTPRINT */}
      {activeTab === 'footprint' && (
        <section className="bg-white border border-[#E2E8F0] rounded-xl p-6 space-y-4">
          <h2 className="text-base font-bold text-[#0F172A]">
            {t.footprintTitle}
          </h2>
          {dossier.digitalFootprint.length === 0 ? (
            <p className="text-sm text-[#64748B]">{t.noFootprintFound}</p>
          ) : (
            <div className="divide-y divide-[#F1F5F9]">
              {dossier.digitalFootprint.map((item, idx) => (
                <div
                  key={idx}
                  className="py-4 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-x-2 text-xs text-[#64748B]">
                      <span className="font-semibold text-[#0F172A]">
                        {item.platform}
                      </span>
                      {item.handle && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono">{item.handle}</span>
                        </>
                      )}
                    </div>
                    <p className="text-sm font-semibold text-[#0F172A]">
                      {item.title}
                    </p>
                    {item.snippet && (
                      <p className="text-xs text-[#475569] leading-relaxed">
                        {item.snippet}
                      </p>
                    )}
                    {item.relevance && (
                      <p className="text-xs text-[#64748B]">
                        {item.relevance}
                      </p>
                    )}
                  </div>
                  {isSafeHttpUrl(item.url) && (
                    <a
                      href={item.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-xs font-medium text-[#0F766E] hover:underline inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                    >
                      {t.openSource}
                      <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                    </a>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* TAB 4: YOUTUBE ABOUT & DOMAIN RDAP/SSL INSPECTOR */}
      {activeTab === 'tools' && (
        <YouTubeInspector
          dossier={dossier}
          language={language}
          onYouTubeInspected={(id, res) => onYouTubeInspected?.(id, res)}
          onDomainIntelAdded={(id, res) => onDomainIntelAdded?.(id, res)}
        />
      )}

      {/* TAB 5: RELATIONSHIP GRAPH */}
      {activeTab === 'graph' && (
        <EntityGraph
          nodes={dossier.evidenceGraph.nodes}
          edges={dossier.evidenceGraph.edges}
          language={language}
        />
      )}

      {/* TAB 5: EVIDENCE & ALL SOURCES */}
      {activeTab === 'sources' && (
        <div className="space-y-6">
          {dossier.evidenceTimeline.length > 0 && (
            <section className="bg-white border border-[#E2E8F0] rounded-xl p-6 space-y-4">
              <h2 className="text-base font-bold text-[#0F172A]">
                {t.timelineTitle}
              </h2>
              <ul className="divide-y divide-[#F1F5F9]">
                {dossier.evidenceTimeline.map((ev, idx) => (
                  <li key={idx} className="py-3 space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="text-[#64748B]">
                        {ev.category} · {ev.sourceTitle || '-'}
                      </span>
                      <span
                        className={`font-medium ${confidenceColorClass(ev.confidence)}`}
                      >
                        {t.confidence[ev.confidence]}
                      </span>
                    </div>
                    <p className="text-sm text-[#0F172A] leading-relaxed">
                      {ev.finding}
                    </p>
                    {isSafeHttpUrl(ev.sourceUrl) && (
                      <a
                        href={ev.sourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-xs font-mono text-[#0F766E] hover:underline break-all inline-flex items-center gap-1"
                      >
                        {ev.sourceUrl}
                        <ExternalLink className="w-3 h-3 shrink-0" aria-hidden="true" />
                      </a>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="bg-white border border-[#E2E8F0] rounded-xl p-6 space-y-4">
            <h2 className="text-base font-bold text-[#0F172A]">
              {t.sourcesTitle} ({dossier.allSources.length})
            </h2>
            <ul className="divide-y divide-[#F1F5F9]">
              {dossier.allSources.map((src, idx) => (
                <li
                  key={src.url}
                  className="py-2.5 flex items-start justify-between gap-4 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-semibold text-[#0F172A] break-words">
                      {idx + 1}. {src.title}
                    </p>
                    <p className="font-mono text-[#64748B] truncate mt-0.5">
                      {src.domain}
                    </p>
                  </div>
                  {isSafeHttpUrl(src.url) && (
                    <a
                      href={src.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[#0F766E] hover:underline inline-flex items-center gap-1 shrink-0 whitespace-nowrap"
                    >
                      {t.openSource}
                      <ExternalLink className="w-3 h-3" aria-hidden="true" />
                    </a>
                  )}
                </li>
              ))}
            </ul>
          </section>

          {dossier.searchQueries.length > 0 && (
            <section className="bg-white border border-[#E2E8F0] rounded-xl p-6 space-y-3">
              <h2 className="text-sm font-bold text-[#0F172A]">
                {t.queriesUsedTitle} ({dossier.searchQueries.length})
              </h2>
              <ul className="space-y-1 text-xs font-mono text-[#475569]">
                {dossier.searchQueries.map((q, idx) => (
                  <li key={idx}>
                    {idx + 1}. {q}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}

      {/* TAB 7: NEXT INVESTIGATION LEADS, ADVANCED DORKS & LAWFUL REPORTING */}
      {activeTab === 'leads' && (
        <div className="space-y-6">
          {structuredDorks.length > 0 && (
            <section className="bg-white border border-[#E2E8F0] rounded-xl p-6 space-y-4">
              <div className="space-y-1">
                <h2 className="text-base font-bold text-[#0F172A]">
                  {language === 'mr'
                    ? 'प्रगत क्रॉस-प्लॅटफॉर्म Google Dorks (अचूक शोध)'
                    : 'Advanced Cross-Platform Google Dorks'}
                </h2>
                <p className="text-xs text-[#64748B]">
                  {language === 'mr'
                    ? 'वेगवेगळ्या प्लॅटफॉर्मवर समान नाव, पोस्ट मजकूर, संपादक किंवा WhatsApp लिंक शोधण्यासाठी तयार केलेल्या कायदेशीर शोध क्वेरी.'
                    : 'Ready-to-run lawful search operators to cross-match exact post phrases, invite links, handles, and ownership mentions.'}
                </p>
              </div>
              <div className="divide-y divide-[#F1F5F9]">
                {structuredDorks.map((dork, idx) => {
                  const googleUrl = `https://www.google.com/search?q=${encodeURIComponent(
                    dork.query
                  )}`;
                  const key = `dork-${idx}`;
                  return (
                    <div
                      key={key}
                      className="py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-1">
                        <p className="text-xs text-[#64748B]">
                          <span className="font-semibold text-[#0F766E]">
                            {dork.category}
                          </span>{' '}
                          · {dork.title}
                        </p>
                        <p className="text-xs font-mono text-[#0F172A] break-all">
                          {dork.query}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleCopyText(dork.query, key)}
                          className="px-3 py-2 text-xs font-medium text-[#475569] border border-[#CBD5E1] hover:bg-[#F8FAFC] rounded-lg inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                        >
                          {copiedKey === key ? (
                            <Check className="w-3.5 h-3.5 text-[#0F766E]" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          {copiedKey === key
                            ? t.copied
                            : language === 'mr'
                              ? 'कॉपी'
                              : 'Copy'}
                        </button>
                        <a
                          href={googleUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-3.5 py-2 text-xs font-semibold text-[#0F766E] border border-[#0F766E]/30 hover:bg-[#F0FDFA] rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <Search className="w-3.5 h-3.5" aria-hidden="true" />
                          {t.openGoogleSearch}
                        </a>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          <section className="bg-white border border-[#E2E8F0] rounded-xl p-6 space-y-4">
            <h2 className="text-base font-bold text-[#0F172A]">{t.leadsTitle}</h2>
            <div className="divide-y divide-[#F1F5F9]">
              {dossier.nextInvestigationLeads.map((lead, idx) => {
                const googleUrl = `https://www.google.com/search?q=${encodeURIComponent(
                  lead.query
                )}`;
                return (
                  <div
                    key={idx}
                    className="py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <p className="text-sm font-semibold text-[#0F172A]">
                        {lead.title}
                      </p>
                      <p className="text-xs text-[#475569]">{lead.purpose}</p>
                      <p className="text-xs font-mono text-[#64748B] break-all">
                        {lead.query}
                      </p>
                    </div>
                    <a
                      href={googleUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3.5 py-2 text-xs font-semibold text-[#0F766E] border border-[#0F766E]/30 hover:bg-[#F0FDFA] rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 self-start sm:self-center"
                    >
                      <Search className="w-3.5 h-3.5" aria-hidden="true" />
                      {t.openGoogleSearch}
                    </a>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Lawful Cyber-Defamation Reporting Guide */}
          <section className="bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl p-6 space-y-3">
            <h2 className="text-sm font-bold text-[#0F172A] inline-flex items-center gap-2">
              <Scale className="w-4 h-4 text-[#0F766E]" aria-hidden="true" />
              {language === 'mr'
                ? 'बदनामी किंवा फसवणुकीविरोधात कायदेशीर कार्यवाही मार्गदर्शक'
                : 'Lawful Action Guide for Online Defamation'}
            </h2>
            <ol className="list-decimal list-inside space-y-1.5 text-xs text-[#334155] leading-relaxed">
              <li>
                {language === 'mr'
                  ? 'मूळ पोस्ट, चॅनेल लिंक व स्क्रीनशॉट सुरक्षित ठेवा — या अहवालातील SHA-256 Hash आणि JSON/PDF एक्सपोर्ट पुरावा जतन करण्यासाठी उपयुक्त ठरतात.'
                  : 'Preserve original URLs, timestamps, and screenshots — use the SHA-256 hash and JSON/PDF export from this dossier to document integrity.'}
              </li>
              <li>
                {language === 'mr'
                  ? 'संबंधित चॅनेलची थेट तक्रार WhatsApp (In-app Report) आणि YouTube/सोशल मीडिया Grievance Officer कडे नोंदवा.'
                  : 'File a report directly via WhatsApp in-app reporting and the publisher’s IT Rules 2021 Grievance Officer.'}
              </li>
              <li>
                {language === 'mr'
                  ? 'बदनामी करणाऱ्या खात्याची खाजगी माहिती कायदेशीररीत्या फक्त सायबर पोलीस किंवा न्यायालयाच्या आदेशाद्वारेच मिळवता येते.'
                  : 'Non-public account holder records can only be lawfully disclosed to Cyber Police or via court order (never via hacking or tracking links).'}
              </li>
            </ol>
            <div className="pt-1 flex flex-wrap gap-x-5 gap-y-2 text-xs">
              <a
                href="https://cybercrime.gov.in"
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold text-[#0F766E] hover:underline inline-flex items-center gap-1"
              >
                National Cyber Crime Portal (cybercrime.gov.in)
                <ExternalLink className="w-3 h-3" aria-hidden="true" />
              </a>
              <span className="text-[#64748B] font-mono">
                Helpline: 1930
              </span>
            </div>
          </section>
        </div>
      )}

      {/* Embedded Follow-up Deep Research Bar */}
      <section className="bg-white border border-[#E2E8F0] rounded-xl p-5 sm:p-6 space-y-4 no-print">
        <h2 className="text-sm font-bold text-[#0F172A]">{t.followUpTitle}</h2>

        {dossier.followUps && dossier.followUps.length > 0 && (
          <div className="space-y-4 pb-3 border-b border-[#F1F5F9]">
            {dossier.followUps.map((f) => (
              <div key={f.id} className="space-y-2">
                <p className="text-xs font-semibold text-[#0F172A]">
                  Q: {f.question}
                </p>
                <p className="text-sm text-[#334155] leading-relaxed whitespace-pre-line">
                  {f.answer}
                </p>
                {f.sources.length > 0 && (
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
                    {f.sources
                      .filter((s) => isSafeHttpUrl(s.url))
                      .slice(0, 5)
                      .map((s) => (
                        <a
                          key={s.url}
                          href={s.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-[#0F766E] hover:underline inline-flex items-center gap-1 font-mono"
                        >
                          {s.domain || s.title}
                          <ExternalLink className="w-3 h-3" aria-hidden="true" />
                        </a>
                      ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        <form onSubmit={handleFollowUpSubmit} className="flex flex-col sm:flex-row gap-3">
          <input
            type="text"
            value={followUpQ}
            onChange={(e) => setFollowUpQ(e.target.value)}
            placeholder={t.followUpPlaceholder}
            disabled={followUpLoading}
            className="flex-1 px-4 py-2.5 text-sm text-[#0F172A] bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg placeholder:text-[#94A3B8] focus:bg-white focus:border-[#0F766E]"
          />
          <button
            type="submit"
            disabled={followUpLoading || !followUpQ.trim()}
            className="px-5 py-2.5 text-sm font-semibold text-white bg-[#0F766E] hover:bg-[#0D5F59] rounded-lg inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {followUpLoading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                {t.followUpLoading}
              </>
            ) : (
              <>
                <Send className="w-4 h-4" aria-hidden="true" />
                {t.followUpBtn}
              </>
            )}
          </button>
        </form>

        {followUpError && (
          <p className="text-xs text-[#BE123C]" role="alert">
            {followUpError}
          </p>
        )}
      </section>

      <div className="flex justify-center pt-2 no-print">
        <button
          type="button"
          onClick={onNewResearch}
          className="px-5 py-2.5 text-sm font-medium text-[#334155] hover:text-[#0F172A] border border-[#CBD5E1] bg-white rounded-lg cursor-pointer"
        >
          {t.backToNew}
        </button>
      </div>
    </article>
  );
}
