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
  lines.push('## Candidate Admins / Owners / Editors');
  if (d.adminCandidates.length === 0) {
    lines.push('No publicly disclosed individual admin identified.');
  } else {
    for (const a of d.adminCandidates) {
      lines.push(`### ${a.name} (${a.confidence.toUpperCase()})`);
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
