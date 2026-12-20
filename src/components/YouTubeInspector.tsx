import React, { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  Globe,
  Loader2,
  ShieldCheck,
  Youtube,
} from 'lucide-react';
import type {
  DomainIntelResult,
  Language,
  ResearchDossier,
  YouTubeInspectionResult,
} from '../types/research';
import {
  formatTimestamp,
  isSafeHttpUrl,
  matchBarColor,
  matchScoreColor,
} from '../utils/helpers';

interface YouTubeInspectorProps {
  dossier: ResearchDossier;
  language: Language;
  onYouTubeInspected: (dossierId: string, result: YouTubeInspectionResult) => void;
  onDomainIntelAdded: (dossierId: string, result: DomainIntelResult) => void;
}

function buildYouTubeAboutUrl(raw: string): string | null {
  const input = raw.trim();
  if (!input) return null;
  if (input.startsWith('@') && /^@[A-Za-z0-9._-]{2,80}$/.test(input)) {
    return `https://www.youtube.com/${input}/about`;
  }
  try {
    const withProto = /^https?:\/\//i.test(input) ? input : `https://${input}`;
    const parsed = new URL(withProto);
    const host = parsed.hostname.toLowerCase();
    if (
      host !== 'youtube.com' &&
      host !== 'www.youtube.com' &&
      host !== 'm.youtube.com'
    ) {
      return null;
    }
    const cleanPath = parsed.pathname.replace(/\/+$/, '').replace(/\/about$/i, '');
    if (!cleanPath || cleanPath === '/') return null;
    return `https://www.youtube.com${cleanPath}/about`;
  } catch {
    return null;
  }
}

function extractDomainFromUrl(raw: string): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    if (!host || !host.includes('.')) return null;
    if (
      host.endsWith('whatsapp.com') ||
      host.endsWith('youtube.com') ||
      host.endsWith('youtu.be') ||
      host.endsWith('instagram.com') ||
      host.endsWith('facebook.com') ||
      host.endsWith('twitter.com') ||
      host.endsWith('x.com') ||
      host.endsWith('t.me') ||
      host.endsWith('linkedin.com') ||
      host.endsWith('google.com') ||
      host.endsWith('wikipedia.org') ||
      host.endsWith('news.google.com')
    ) {
      return null;
    }
    return host;
  } catch {
    return null;
  }
}

export function YouTubeInspector({
  dossier,
  language,
  onYouTubeInspected,
  onDomainIntelAdded,
}: YouTubeInspectorProps) {
  const isMr = language === 'mr';

  const discoveredYouTubeUrls = useMemo(() => {
    const seen = new Set<string>();
    const addCandidate = (candidate: string | undefined | null) => {
      if (!candidate) return;
      const about = buildYouTubeAboutUrl(candidate);
      if (about) seen.add(about);
    };
    for (const f of dossier.digitalFootprint || []) {
      if (/youtube/i.test(f.platform) || /youtube\.com/i.test(f.url)) {
        addCandidate(f.url);
      }
      if (f.handle?.startsWith('@') && /youtube/i.test(f.platform)) {
        addCandidate(f.handle);
      }
    }
    for (const s of dossier.allSources || []) {
      if (/youtube\.com\/(@|channel\/|c\/|user\/)/i.test(s.url)) {
        addCandidate(s.url);
      }
    }
    for (const h of dossier.extractedClues?.handles || []) {
      if (h.startsWith('@')) addCandidate(h);
    }
    return Array.from(seen).slice(0, 6);
  }, [dossier]);

  const discoveredDomains = useMemo(() => {
    const seen = new Set<string>();
    const add = (val?: string | null) => {
      if (!val) return;
      const d = extractDomainFromUrl(val);
      if (d) seen.add(d);
    };
    add(dossier.organizationInfo?.officialWebsite);
    for (const c of dossier.publicContacts || []) {
      if (c.type === 'website') add(c.value);
      if (c.type === 'email' && c.value.includes('@')) {
        const domainPart = c.value.split('@')[1];
        if (
          domainPart &&
          !/^(gmail|yahoo|hotmail|outlook|icloud|proton|rediffmail)\./i.test(
            domainPart
          )
        ) {
          add(domainPart);
        }
      }
    }
    for (const u of dossier.extractedClues?.urls || []) {
      add(u);
    }
    for (const f of dossier.digitalFootprint || []) {
      add(f.url);
    }
    return Array.from(seen).slice(0, 6);
  }, [dossier]);

  const [ytInput, setYtInput] = useState(discoveredYouTubeUrls[0] || '');
  const [manualPasteText, setManualPasteText] = useState('');
  const [ytLoading, setYtLoading] = useState(false);
  const [ytError, setYtError] = useState('');
  const [copiedValue, setCopiedValue] = useState('');

  const [domainInput, setDomainInput] = useState(discoveredDomains[0] || '');
  const [domainLoading, setDomainLoading] = useState(false);
  const [domainError, setDomainError] = useState('');

  const previewAboutUrl = useMemo(() => buildYouTubeAboutUrl(ytInput), [ytInput]);

  const handleCopy = async (val: string) => {
    try {
      await navigator.clipboard.writeText(val);
      setCopiedValue(val);
      setTimeout(() => setCopiedValue(''), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleYouTubeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ytInput.trim() || ytLoading) return;
    setYtError('');
    setYtLoading(true);
    try {
      const resp = await fetch('/api/youtube-inspect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channelUrlOrHandle: ytInput.trim(),
          manualPasteText: manualPasteText.trim(),
          targetChannelName: dossier.channelProfile.name || dossier.queryInput,
          targetInviteLink: dossier.channelProfile.inviteLink || '',
          knownHandles: dossier.extractedClues?.handles || [],
          language,
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        throw new Error(
          data?.error ||
            (isMr
              ? 'YouTube तपासणी करता आली नाही.'
              : 'YouTube inspection failed.')
        );
      }
      onYouTubeInspected(dossier.id, data as YouTubeInspectionResult);
      setManualPasteText('');
    } catch (err) {
      setYtError(
        err instanceof Error
          ? err.message
          : isMr
            ? 'YouTube तपासणीदरम्यान त्रुटी आली.'
            : 'Error inspecting YouTube channel.'
      );
    } finally {
      setYtLoading(false);
    }
  };

  const handleDomainSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!domainInput.trim() || domainLoading) return;
    setDomainError('');
    setDomainLoading(true);
    try {
      const resp = await fetch('/api/domain-intel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          domain: domainInput.trim(),
          language,
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        throw new Error(
          data?.error ||
            (isMr
              ? 'डोमेन माहिती मिळवता आली नाही.'
              : 'Domain intelligence lookup failed.')
        );
      }
      onDomainIntelAdded(dossier.id, data as DomainIntelResult);
    } catch (err) {
      setDomainError(
        err instanceof Error
          ? err.message
          : isMr
            ? 'डोमेन तपासणीदरम्यान त्रुटी आली.'
            : 'Error checking domain.'
      );
    } finally {
      setDomainLoading(false);
    }
  };

  const ytResults = dossier.youtubeInspections || [];
  const domainResults = dossier.domainIntel || [];

  return (
    <div className="space-y-6">
      {/* Section 1: YouTube 'More about this channel' Manual Inspection */}
      <section className="bg-white border border-[#E2E8F0] rounded-xl p-6 space-y-5">
        <div className="flex items-start gap-3">
          <Youtube
            className="w-5 h-5 text-[#BE123C] mt-0.5 shrink-0"
            aria-hidden="true"
          />
          <div className="space-y-1">
            <h2 className="text-base font-bold text-[#0F172A]">
              {isMr
                ? "YouTube 'More about this channel' मॅन्युअल तपासणी"
                : "YouTube 'More about this channel' Manual Inspection"}
            </h2>
            <p className="text-xs text-[#475569] leading-relaxed">
              {isMr
                ? 'YouTube वरील व्यवसायिक ईमेल व काही बाह्य दुवे मानवी पडताळणीमागे (CAPTCHA) असतात. ते सुरक्षित व कायदेशीररीत्या तपासण्यासाठी खालील बटणाने About पृष्ठ उघडा, मजकूर कॉपी करून पेस्ट करा — अ‍ॅप त्यातील ईमेल, फोन, WhatsApp लिंक व जुळणारी टक्केवारी (Match %) ताबडतोब काढेल.'
                : 'YouTube hides business emails behind human verification (CAPTCHA). Open the /about page manually, copy the visible text after completing verification, and paste it below to extract emails, phones, WhatsApp links, and compute a transparent match score.'}
            </p>
          </div>
        </div>

        {discoveredYouTubeUrls.length > 0 && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
            <span className="text-[#64748B] font-medium">
              {isMr ? 'सापडलेली YouTube चॅनेल्स:' : 'Discovered channels:'}
            </span>
            {discoveredYouTubeUrls.map((url) => {
              const label = url
                .replace(/^https:\/\/www\.youtube\.com\//, '')
                .replace(/\/about$/, '');
              return (
                <button
                  key={url}
                  type="button"
                  onClick={() => setYtInput(url)}
                  className="font-mono text-[#0F766E] hover:underline cursor-pointer whitespace-nowrap"
                >
                  {label}
                </button>
              );
            })}
          </div>
        )}

        <form onSubmit={handleYouTubeSubmit} className="space-y-4">
          <div className="flex flex-col sm:flex-row gap-3">
            <input
              type="text"
              value={ytInput}
              onChange={(e) => setYtInput(e.target.value)}
              placeholder="उदा. @Lokmat किंवा https://www.youtube.com/@Lokmat"
              disabled={ytLoading}
              className="flex-1 px-4 py-2.5 text-sm font-mono text-[#0F172A] bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg placeholder:text-[#94A3B8] placeholder:font-sans focus:bg-white focus:border-[#0F766E]"
            />
            {previewAboutUrl && (
              <a
                href={previewAboutUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="px-4 py-2.5 text-xs font-semibold text-[#0F766E] border border-[#0F766E]/30 hover:bg-[#F0FDFA] rounded-lg inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
              >
                {isMr ? 'About पृष्ठ उघडा' : 'Open About Page'}
                <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
              </a>
            )}
          </div>

          <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg px-4 py-3 text-xs text-[#475569] leading-relaxed">
            <p className="font-semibold text-[#0F172A] mb-1">
              {isMr ? 'तपासणीची सोपी पद्धत:' : 'How to inspect safely:'}
            </p>
            <ol className="list-decimal list-inside space-y-0.5">
              <li>
                {isMr
                  ? 'वरील "About पृष्ठ उघडा" बटणावर क्लिक करा आणि "More about this channel" विभागात जा.'
                  : 'Click "Open About Page" above and navigate to "More about this channel".'}
              </li>
              <li>
                {isMr
                  ? 'व्यवसायिक ईमेल पाहण्यासाठी आवश्यक असल्यास YouTube ची मानवी पडताळणी (CAPTCHA) स्वतः पूर्ण करा.'
                  : 'If prompted, complete YouTube’s human verification (CAPTCHA) to reveal the business email.'}
              </li>
              <li>
                {isMr
                  ? 'दिसणारे वर्णन, ईमेल व बाह्य दुवे कॉपी करून खालील बॉक्समध्ये पेस्ट करा (किंवा फक्त सार्वजनिक माहिती तपासण्यासाठी थेट बटण दाबा).'
                  : 'Copy the visible description, email, and external links into the box below (or run directly for public metadata only).'}
              </li>
            </ol>
          </div>

          <div>
            <label
              htmlFor="yt-manual-paste"
              className="block text-xs font-semibold text-[#334155] mb-1.5"
            >
              {isMr
                ? 'कॉपी केलेला YouTube About मजकूर (ऐच्छिक पण सर्वात अचूक)'
                : 'Pasted YouTube About text (optional, highest accuracy)'}
            </label>
            <textarea
              id="yt-manual-paste"
              rows={4}
              value={manualPasteText}
              onChange={(e) => setManualPasteText(e.target.value)}
              disabled={ytLoading}
              placeholder={
                isMr
                  ? 'उदा. Business inquiries: contact@example.com | WhatsApp: https://whatsapp.com/channel/... | Instagram: instagram.com/...'
                  : 'e.g. Business inquiries: contact@example.com | WhatsApp: https://whatsapp.com/channel/... | Instagram: instagram.com/...'
              }
              className="w-full px-4 py-2.5 text-sm text-[#0F172A] bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg placeholder:text-[#94A3B8] focus:bg-white focus:border-[#0F766E] resize-y"
            />
          </div>

          {ytError && (
            <p className="text-xs text-[#BE123C]" role="alert">
              {ytError}
            </p>
          )}

          <button
            type="submit"
            disabled={ytLoading || !ytInput.trim()}
            className="px-5 py-2.5 text-sm font-semibold text-white bg-[#0F766E] hover:bg-[#0D5F59] rounded-lg inline-flex items-center gap-2 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {ytLoading && (
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            )}
            {ytLoading
              ? isMr
                ? 'तपासत आहे...'
                : 'Inspecting...'
              : isMr
                ? 'तपासा व जुळणारी टक्केवारी काढा'
                : 'Inspect & Compute Match %'}
          </button>
        </form>

        {/* Saved YouTube Inspection Results */}
        {ytResults.length > 0 && (
          <div className="pt-4 border-t border-[#E2E8F0] space-y-5">
            {ytResults.map((yt, idx) => (
              <div
                key={`${yt.aboutUrl}-${idx}`}
                className="border border-[#E2E8F0] rounded-lg p-5 space-y-4 bg-[#F8FAFC]/60"
              >
                <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <h3 className="text-base font-bold text-[#0F172A] break-words">
                      {yt.title || yt.handle || yt.aboutUrl}
                    </h3>
                    <p className="text-xs text-[#64748B] font-mono break-all">
                      {[
                        yt.handle,
                        yt.subscribers,
                        yt.country,
                        yt.joined,
                        formatTimestamp(yt.inspectedAt, language),
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  </div>
                  <div className="text-left sm:text-right shrink-0">
                    <p className="text-xs text-[#64748B]">
                      {isMr ? 'जुळण्याची टक्केवारी' : 'Match Score'}
                    </p>
                    <p
                      className={`text-2xl font-bold font-mono tabular-nums ${matchScoreColor(
                        yt.matchScore
                      )}`}
                    >
                      {yt.matchScore}%
                    </p>
                  </div>
                </div>

                {/* Progress bar */}
                <div className="w-full h-2 bg-[#E2E8F0] rounded-full overflow-hidden">
                  <div
                    className={`h-full transition-all ${matchBarColor(yt.matchScore)}`}
                    style={{ width: `${Math.max(2, Math.min(100, yt.matchScore))}%` }}
                  />
                </div>

                {/* 5-Signal Breakdown */}
                {yt.matchBreakdown && yt.matchBreakdown.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-2 text-xs pt-1">
                    {yt.matchBreakdown.map((sig) => (
                      <div key={sig.key} className="space-y-0.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-[#334155]">
                            {isMr ? sig.labelMr : sig.labelEn}
                          </span>
                          <span
                            className={`font-mono tabular-nums font-semibold ${
                              sig.matched ? 'text-[#0F766E]' : 'text-[#94A3B8]'
                            }`}
                          >
                            {sig.points}/{sig.maxPoints}
                          </span>
                        </div>
                        {sig.detail && (
                          <p className="text-[#64748B] truncate" title={sig.detail}>
                            {sig.detail}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {yt.note && (
                  <p className="text-xs text-[#475569] leading-relaxed">{yt.note}</p>
                )}

                {/* Extracted Contact Data */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-[#E2E8F0] text-xs">
                  {yt.extractedEmails.length > 0 && (
                    <div className="space-y-1">
                      <p className="font-semibold text-[#0F172A]">
                        {isMr ? 'सापडलेले ईमेल' : 'Extracted Emails'}
                      </p>
                      {yt.extractedEmails.map((em) => (
                        <div key={em} className="flex items-center gap-2">
                          <span className="font-mono text-[#0F766E] break-all">
                            {em}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleCopy(em)}
                            className="text-[#64748B] hover:text-[#0F172A] cursor-pointer shrink-0"
                            aria-label="Copy email"
                          >
                            {copiedValue === em ? (
                              <Check className="w-3.5 h-3.5 text-[#0F766E]" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  {yt.extractedPhones.length > 0 && (
                    <div className="space-y-1">
                      <p className="font-semibold text-[#0F172A]">
                        {isMr ? 'सार्वजनिक फोन नंबर' : 'Extracted Phones'}
                      </p>
                      {yt.extractedPhones.map((ph) => (
                        <p key={ph} className="font-mono tabular-nums text-[#0F172A]">
                          {ph}
                        </p>
                      ))}
                    </div>
                  )}

                  {yt.whatsappLinks.length > 0 && (
                    <div className="space-y-1 sm:col-span-2">
                      <p className="font-semibold text-[#0F766E]">
                        {isMr
                          ? 'परस्पर WhatsApp लिंक (भक्कम पुरावा)'
                          : 'Reciprocal WhatsApp Links'}
                      </p>
                      <div className="flex flex-wrap gap-x-4 gap-y-1">
                        {yt.whatsappLinks
                          .filter((u) => isSafeHttpUrl(u))
                          .map((u) => (
                            <a
                              key={u}
                              href={u}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="font-mono text-[#0F766E] hover:underline inline-flex items-center gap-1 break-all"
                            >
                              {u}
                              <ExternalLink className="w-3 h-3 shrink-0" />
                            </a>
                          ))}
                      </div>
                    </div>
                  )}

                  {(yt.socialLinks.length > 0 || yt.externalLinks.length > 0) && (
                    <div className="space-y-1 sm:col-span-2">
                      <p className="font-semibold text-[#0F172A]">
                        {isMr ? 'बाह्य व सोशल मीडिया दुवे' : 'External & Social Links'}
                      </p>
                      <div className="flex flex-wrap gap-x-4 gap-y-1">
                        {Array.from(
                          new Set([...yt.socialLinks, ...yt.externalLinks])
                        )
                          .filter((u) => isSafeHttpUrl(u))
                          .slice(0, 14)
                          .map((u) => (
                            <a
                              key={u}
                              href={u}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="font-mono text-[#475569] hover:text-[#0F766E] hover:underline inline-flex items-center gap-1 break-all"
                            >
                              {u.replace(/^https?:\/\/(www\.)?/, '').slice(0, 52)}
                              <ExternalLink className="w-3 h-3 shrink-0" />
                            </a>
                          ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Section 2: Domain Public RDAP & SSL Certificate Transparency (crt.sh) */}
      <section className="bg-white border border-[#E2E8F0] rounded-xl p-6 space-y-5">
        <div className="flex items-start gap-3">
          <Globe
            className="w-5 h-5 text-[#0F766E] mt-0.5 shrink-0"
            aria-hidden="true"
          />
          <div className="space-y-1">
            <h2 className="text-base font-bold text-[#0F172A]">
              {isMr
                ? 'डोमेन नोंदणी (RDAP) व SSL उप-डोमेन (crt.sh) तपासणी'
                : 'Domain Registration (RDAP) & SSL Transparency (crt.sh)'}
            </h2>
            <p className="text-xs text-[#475569] leading-relaxed">
              {isMr
                ? 'संबंधित वेबसाइटची सार्वजनिक ICANN RDAP नोंदणी तारीख, रजिस्ट्रार, संस्था नाव, SSL प्रमाणपत्रांमधील उप-डोमेन्स आणि IT Rules 2021 अंतर्गत तक्रार/संपर्क पृष्ठे एका क्लिकवर तपासा.'
                : 'Inspect public ICANN RDAP registration dates, registrar, organization, SSL Certificate Transparency subdomains, and statutory IT Rules 2021 contact/grievance pages.'}
            </p>
          </div>
        </div>

        {discoveredDomains.length > 0 && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
            <span className="text-[#64748B] font-medium">
              {isMr ? 'सापडलेली डोमेन्स:' : 'Discovered domains:'}
            </span>
            {discoveredDomains.map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDomainInput(d)}
                className="font-mono text-[#0F766E] hover:underline cursor-pointer whitespace-nowrap"
              >
                {d}
              </button>
            ))}
          </div>
        )}

        <form onSubmit={handleDomainSubmit} className="flex flex-col sm:flex-row gap-3">
          <input
            type="text"
            value={domainInput}
            onChange={(e) => setDomainInput(e.target.value)}
            placeholder="उदा. lokmat.com"
            disabled={domainLoading}
            className="flex-1 px-4 py-2.5 text-sm font-mono text-[#0F172A] bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg placeholder:text-[#94A3B8] placeholder:font-sans focus:bg-white focus:border-[#0F766E]"
          />
          <button
            type="submit"
            disabled={domainLoading || !domainInput.trim()}
            className="px-5 py-2.5 text-sm font-semibold text-white bg-[#0F766E] hover:bg-[#0D5F59] rounded-lg inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {domainLoading && (
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            )}
            {domainLoading
              ? isMr
                ? 'शोध घेत आहे...'
                : 'Looking up...'
              : isMr
                ? 'डोमेन तपासा'
                : 'Lookup Domain'}
          </button>
        </form>

        {domainError && (
          <p className="text-xs text-[#BE123C]" role="alert">
            {domainError}
          </p>
        )}

        {domainResults.length > 0 && (
          <div className="pt-4 border-t border-[#E2E8F0] space-y-5">
            {domainResults.map((dom) => (
              <div
                key={dom.domain}
                className="border border-[#E2E8F0] rounded-lg p-5 space-y-4 bg-[#F8FAFC]/60"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="text-base font-bold font-mono text-[#0F172A]">
                    {dom.domain}
                  </h3>
                  <span className="text-xs text-[#64748B]">
                    {formatTimestamp(dom.inspectedAt, language)}
                  </span>
                </div>

                <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-3 text-xs">
                  <div>
                    <dt className="text-[#64748B]">
                      {isMr ? 'रजिस्ट्रार' : 'Registrar'}
                    </dt>
                    <dd className="text-[#0F172A] font-medium mt-0.5">
                      {dom.registrar || '-'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#64748B]">
                      {isMr ? 'संस्था (RDAP)' : 'Registrant Org'}
                    </dt>
                    <dd className="text-[#0F172A] font-medium mt-0.5">
                      {dom.registrantOrg || (isMr ? 'गोपनीय / सार्वजनिक नाही' : 'Redacted / Private')}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#64748B]">
                      {isMr ? 'नोंदणी तारीख' : 'Created Date'}
                    </dt>
                    <dd className="font-mono tabular-nums text-[#0F172A] mt-0.5">
                      {dom.createdDate || '-'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#64748B]">
                      {isMr ? 'कालबाह्यता तारीख' : 'Expiry Date'}
                    </dt>
                    <dd className="font-mono tabular-nums text-[#0F172A] mt-0.5">
                      {dom.expiryDate || '-'}
                    </dd>
                  </div>
                  {dom.nameservers.length > 0 && (
                    <div className="sm:col-span-2">
                      <dt className="text-[#64748B]">Nameservers</dt>
                      <dd className="font-mono text-[#334155] mt-0.5 break-all">
                        {dom.nameservers.slice(0, 4).join(' · ')}
                      </dd>
                    </div>
                  )}
                </dl>

                {dom.subdomains.length > 0 && (
                  <div className="pt-3 border-t border-[#E2E8F0] space-y-1.5">
                    <p className="text-xs font-semibold text-[#0F172A]">
                      {isMr
                        ? `SSL प्रमाणपत्रांमधील उप-डोमेन्स (${dom.subdomains.length})`
                        : `SSL Transparency Subdomains (${dom.subdomains.length})`}
                    </p>
                    <p className="text-xs font-mono text-[#475569] leading-relaxed break-words">
                      {dom.subdomains.slice(0, 24).join(' · ')}
                    </p>
                  </div>
                )}

                {dom.complianceLinks?.length > 0 && (
                  <div className="pt-3 border-t border-[#E2E8F0] space-y-1.5">
                    <p className="text-xs font-semibold text-[#0F172A] inline-flex items-center gap-1.5">
                      <ShieldCheck className="w-3.5 h-3.5 text-[#0F766E]" />
                      {isMr
                        ? 'थेट तपासा (IT Rules 2021 संपर्क व मालकी पृष्ठे)'
                        : 'Direct Statutory Check Links (IT Rules 2021)'}
                    </p>
                    <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs">
                      {dom.complianceLinks
                        .filter((l) => isSafeHttpUrl(l.url))
                        .map((l) => (
                          <a
                            key={l.url}
                            href={l.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-[#0F766E] hover:underline font-medium inline-flex items-center gap-1"
                          >
                            {l.label}
                            <ExternalLink className="w-3 h-3" aria-hidden="true" />
                          </a>
                        ))}
                    </div>
                  </div>
                )}

                {dom.note && (
                  <p className="text-xs text-[#64748B] leading-relaxed">{dom.note}</p>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
