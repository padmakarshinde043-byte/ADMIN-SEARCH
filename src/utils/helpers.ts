import type { ConfidenceLevel, Language, ResearchDossier } from '../types/research';

export function isSafeHttpUrl(url: string | undefined | null): boolean {
  if (!url || typeof url !== 'string') return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function formatTimestamp(iso: string, lang: Language): string {
  try {
    const d = new Date(iso);
    return d.toLocaleString(lang === 'mr' ? 'mr-IN' : 'en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export function confidenceColorClass(level: ConfidenceLevel): string {
  switch (level) {
    case 'high':
      return 'text-[#0F766E]';
    case 'medium':
      return 'text-[#B45309]';
    case 'low':
      return 'text-[#64748B]';
    default:
      return 'text-[#94A3B8]';
  }
}

export function dossierToMarkdown(d: ResearchDossier): string {
  const lines: string[] = [];
  lines.push(`# ${d.channelProfile.name || d.queryInput}`);
  lines.push(`- Date: ${d.createdAt}`);
  lines.push(`- Mode: ${d.depth}`);
  lines.push(`- Verified Sources: ${d.allSources.length}`);
  lines.push('');
  lines.push('## Executive Summary');
  lines.push(d.executiveSummary || 'N/A');
  lines.push('');
  lines.push('## Channel Profile');
  lines.push(`- Category: ${d.channelProfile.category || '-'}`);
  lines.push(`- Followers: ${d.channelProfile.followers || '-'}`);
  lines.push(`- Origin: ${d.channelProfile.estimatedOrigin || '-'}`);
  if (d.channelProfile.inviteLink) {
    lines.push(`- Invite Link: ${d.channelProfile.inviteLink}`);
  }
  lines.push(`- Description: ${d.channelProfile.description || '-'}`);
  lines.push('');
  if (d.evidenceRecord) {
    lines.push('## Evidence Preservation Record');
    lines.push(`- File: ${d.evidenceRecord.fileName} (${d.evidenceRecord.width}x${d.evidenceRecord.height}, ${d.evidenceRecord.sizeBytes} bytes)`);
    lines.push(`- Captured At: ${d.evidenceRecord.capturedAt}`);
    lines.push(`- SHA-256: \`${d.evidenceRecord.sha256}\``);
    lines.push('');
  }
  lines.push('## Candidate Admins / Owners / Editors');
  if (d.adminCandidates.length === 0) {
    lines.push('No publicly disclosed individual admin identified.');
  } else {
    for (const a of d.adminCandidates) {
      const scoreText = typeof a.matchScore === 'number' ? ` · Match: ${a.matchScore}%` : '';
      lines.push(`### ${a.name} (${a.confidence.toUpperCase()}${scoreText})`);
      lines.push(`- Role: ${a.role || '-'}`);
      lines.push(`- Organization: ${a.organization || '-'}`);
      lines.push(`- Location: ${a.location || '-'}`);
      if (a.publicEmail) lines.push(`- Public Email: ${a.publicEmail}`);
      if (a.publicPhone) lines.push(`- Public Phone: ${a.publicPhone}`);
      lines.push(`- Reasoning: ${a.confidenceReason || '-'}`);
      if (a.supportingEvidence.length > 0) {
        lines.push('- Evidence:');
        for (const ev of a.supportingEvidence) {
          lines.push(`  - ${ev}`);
        }
      }
      lines.push('');
    }
  }
  if (d.youtubeInspections && d.youtubeInspections.length > 0) {
    lines.push('## YouTube About Inspections');
    for (const yt of d.youtubeInspections) {
      lines.push(`### ${yt.title || yt.handle} (Match: ${yt.matchScore}%)`);
      lines.push(`- About URL: ${yt.aboutUrl}`);
      if (yt.extractedEmails.length) lines.push(`- Emails: ${yt.extractedEmails.join(', ')}`);
      if (yt.externalLinks.length) lines.push(`- External Links: ${yt.externalLinks.join(', ')}`);
      if (yt.whatsappLinks.length) lines.push(`- WhatsApp Links: ${yt.whatsappLinks.join(', ')}`);
      lines.push('');
    }
  }
  if (d.domainIntel && d.domainIntel.length > 0) {
    lines.push('## Domain RDAP & SSL Subdomains');
    for (const dom of d.domainIntel) {
      lines.push(`### ${dom.domain}`);
      if (dom.registrar) lines.push(`- Registrar: ${dom.registrar}`);
      if (dom.registrantOrg) lines.push(`- Organization: ${dom.registrantOrg}`);
      if (dom.createdDate) lines.push(`- Created: ${dom.createdDate}`);
      if (dom.subdomains.length) lines.push(`- Subdomains: ${dom.subdomains.slice(0, 12).join(', ')}`);
      lines.push('');
    }
  }
  lines.push('## Public Contacts');
  if (d.publicContacts.length === 0) {
    lines.push('None found.');
  } else {
    for (const c of d.publicContacts) {
      lines.push(`- **${c.type}**: ${c.value} (${c.context})${c.sourceUrl ? ` — ${c.sourceUrl}` : ''}`);
    }
  }
  lines.push('');
  lines.push('## Digital Footprint');
  for (const f of d.digitalFootprint) {
    lines.push(`- **${f.platform}**: ${f.title}${f.handle ? ` (${f.handle})` : ''} — ${f.url || 'N/A'}`);
  }
  lines.push('');
  lines.push('## All Verified Sources');
  for (const s of d.allSources) {
    lines.push(`- [${s.title}](${s.url}) (${s.domain})`);
  }
  lines.push('');
  lines.push('## Privacy Notice');
  lines.push(d.privacyNotice);
  return lines.join('\n');
}

export function generateStructuredDorks(
  dossier: ResearchDossier,
  lang: Language
): Array<{ category: string; title: string; query: string }> {
  const rawName = (dossier.channelProfile.name || dossier.queryInput)
    .replace(/whatsapp\s*channel/gi, '')
    .trim();
  const safeName = rawName.replace(/"/g, '').slice(0, 80);
  if (!safeName) return [];

  const samplePhrase = dossier.extractedClues?.samplePostText?.[0]
    ?.replace(/"/g, '')
    .trim()
    .slice(0, 65);
  const inviteIdMatch = dossier.channelProfile.inviteLink?.match(
    /whatsapp\.com\/channel\/([A-Za-z0-9_-]+)/i
  );
  const inviteId = inviteIdMatch?.[1] || '';

  const list: Array<{ category: string; title: string; query: string }> = [
    {
      category: 'WhatsApp',
      title:
        lang === 'mr'
          ? 'इतर साइट्सवर शेअर केलेल्या WhatsApp लिंक'
          : 'WhatsApp Invite Links Across Web',
      query: inviteId
        ? `"${inviteId}" OR "whatsapp.com/channel/${inviteId}"`
        : `"whatsapp.com/channel/" "${safeName}"`,
    },
    {
      category: 'Ownership',
      title:
        lang === 'mr'
          ? 'संस्थापक, संपादक व Grievance Officer'
          : 'Founder, Editor & Grievance Officer',
      query: `"${safeName}" ("founder" OR "owner" OR "editor" OR "grievance" OR "संस्थापक" OR "संपादक" OR "अ‍ॅडमिन")`,
    },
    {
      category: 'YouTube',
      title:
        lang === 'mr'
          ? 'YouTube चॅनेल व About संदर्भ'
          : 'YouTube Channels & Descriptions',
      query: `site:youtube.com "${safeName}" ("whatsapp" OR "email" OR "contact")`,
    },
    {
      category: 'Social',
      title:
        lang === 'mr'
          ? 'Instagram व Facebook क्रॉस-सर्च'
          : 'Instagram & Facebook Cross-Match',
      query: `(site:instagram.com OR site:facebook.com) "${safeName}"`,
    },
    {
      category: 'Telegram',
      title:
        lang === 'mr'
          ? 'Telegram व X (Twitter) समान ओळख'
          : 'Telegram & X Linked Profiles',
      query: `(site:t.me OR site:x.com OR site:twitter.com) "${safeName}"`,
    },
    {
      category: 'Contact',
      title:
        lang === 'mr'
          ? 'सार्वजनिक ईमेल किंवा संपर्क पृष्ठे'
          : 'Public Email & Contact Mentions',
      query: `"${safeName}" ("@gmail.com" OR "contact us" OR "privacy policy" OR "संपर्क")`,
    },
  ];

  if (samplePhrase && samplePhrase.length > 15) {
    list.unshift({
      category: 'Attribution',
      title:
        lang === 'mr'
          ? 'स्क्रीनशॉटमधील अचूक पोस्ट वाक्याचा शोध'
          : 'Exact Post Text Attribution',
      query: `"${samplePhrase}"`,
    });
  }

  return list;
}

export function matchScoreColor(score: number): string {
  if (score >= 70) return 'text-[#0F766E]';
  if (score >= 40) return 'text-[#B45309]';
  return 'text-[#64748B]';
}

export function matchBarColor(score: number): string {
  if (score >= 70) return 'bg-[#0F766E]';
  if (score >= 40) return 'bg-[#D97706]';
  return 'bg-[#94A3B8]';
}

export function triggerDownload(content: string, filename: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
