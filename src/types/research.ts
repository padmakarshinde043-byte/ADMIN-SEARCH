export type Language = 'mr' | 'en';
export type ResearchDepth = 'standard' | 'deep';
export type ConfidenceLevel = 'high' | 'medium' | 'low' | 'unknown';

export interface ExtractedClues {
  channelName: string;
  alternateNames: string[];
  description: string;
  inviteLink: string;
  handles: string[];
  urls: string[];
  publicPhones: string[];
  publicEmails: string[];
  followerCount: string;
  isVerified: boolean;
  locationHints: string[];
  watermarksOrCredits: string[];
  samplePostText: string[];
  visualSummary: string;
  searchKeywords: string[];
}

export interface GroundedSource {
  title: string;
  url: string;
  domain: string;
  stage: string;
  snippet?: string;
}

export interface MatchSignal {
  key: 'name' | 'handle' | 'reciprocal_link' | 'bio_contact' | 'corroboration';
  labelMr: string;
  labelEn: string;
  points: number;
  maxPoints: number;
  matched: boolean;
  detail: string;
}

export interface EvidenceRecord {
  sha256: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  width: number;
  height: number;
  capturedAt: string;
}

export interface YouTubeInspectionResult {
  channelUrl: string;
  aboutUrl: string;
  title: string;
  handle: string;
  description: string;
  subscribers: string;
  country: string;
  joined: string;
  externalLinks: string[];
  extractedEmails: string[];
  extractedPhones: string[];
  whatsappLinks: string[];
  socialLinks: string[];
  matchScore: number;
  matchBreakdown: MatchSignal[];
  rawPastedAnalysis?: string;
  source: 'public_fetch' | 'manual_paste' | 'combined';
  inspectedAt: string;
  note: string;
}

export interface DomainIntelResult {
  domain: string;
  registrar: string;
  createdDate: string;
  expiryDate: string;
  updatedDate: string;
  status: string[];
  nameservers: string[];
  registrantOrg: string;
  subdomains: string[];
  complianceLinks: { label: string; url: string }[];
  inspectedAt: string;
  note: string;
}

export interface AdminCandidate {
  name: string;
  role: string;
  organization: string;
  confidence: ConfidenceLevel;
  confidenceReason: string;
  matchScore?: number;
  matchBreakdown?: MatchSignal[];
  location: string;
  publicEmail: string;
  publicPhone: string;
  publicProfiles: {
    platform: string;
    url: string;
    handle: string;
  }[];
  supportingEvidence: string[];
  sourceUrls: string[];
}

export interface PublicContact {
  type: 'email' | 'phone' | 'website' | 'address' | 'other';
  value: string;
  context: string;
  sourceUrl: string;
}

export interface FootprintItem {
  platform: string;
  title: string;
  handle: string;
  url: string;
  snippet: string;
  relevance: string;
}

export interface OrganizationInfo {
  name: string;
  type: string;
  location: string;
  founderOrOwner: string;
  details: string;
  officialWebsite: string;
}

export interface TimelineEvidence {
  finding: string;
  category: 'identity' | 'contact' | 'social' | 'press' | 'domain' | 'channel';
  sourceTitle: string;
  sourceUrl: string;
  confidence: ConfidenceLevel;
}

export interface GraphNode {
  id: string;
  label: string;
  type: 'channel' | 'admin' | 'organization' | 'website' | 'social' | 'contact';
  subtitle?: string;
}

export interface GraphEdge {
  source: string;
  target: string;
  relation: string;
}

export interface NextLead {
  title: string;
  query: string;
  purpose: string;
}

export interface ResearchDossier {
  id: string;
  createdAt: string;
  language: Language;
  depth: ResearchDepth;
  queryInput: string;
  hadScreenshot: boolean;
  evidenceRecord?: EvidenceRecord | null;
  executiveSummary: string;
  channelProfile: {
    name: string;
    alternateNames: string[];
    category: string;
    language: string;
    followers: string;
    verified: boolean;
    inviteLink: string;
    description: string;
    estimatedOrigin: string;
  };
  extractedClues: ExtractedClues | null;
  adminCandidates: AdminCandidate[];
  publicContacts: PublicContact[];
  digitalFootprint: FootprintItem[];
  organizationInfo: OrganizationInfo;
  evidenceTimeline: TimelineEvidence[];
  evidenceGraph: {
    nodes: GraphNode[];
    edges: GraphEdge[];
  };
  nextInvestigationLeads: NextLead[];
  privacyNotice: string;
  transparencyNote: string;
  searchQueries: string[];
  allSources: GroundedSource[];
  followUps?: FollowUpEntry[];
  warnings?: string[];
  youtubeInspections?: YouTubeInspectionResult[];
  domainIntel?: DomainIntelResult[];
}

export interface FollowUpEntry {
  id: string;
  question: string;
  answer: string;
  sources: GroundedSource[];
  createdAt: string;
}

export interface ProgressStage {
  key: 'extract' | 'discover' | 'correlate' | 'synthesize';
  status: 'pending' | 'active' | 'done' | 'error' | 'skipped';
  label: string;
  detail: string;
  queries?: string[];
  sourcesFound?: number;
}

export interface ResearchSSEEvent {
  type:
    | 'stage'
    | 'clues'
    | 'query'
    | 'source'
    | 'warning'
    | 'complete'
    | 'error';
  stage?: ProgressStage['key'];
  status?: ProgressStage['status'];
  label?: string;
  detail?: string;
  clues?: ExtractedClues;
  query?: string;
  source?: GroundedSource;
  warning?: string;
  dossier?: ResearchDossier;
  error?: string;
}
