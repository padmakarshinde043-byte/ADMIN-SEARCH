import "dotenv/config";
import express from "express";
import path from "path";
import { fileURLToPath } from "url";
import { GoogleGenAI } from "@google/genai";
import crypto from "crypto";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === "production";

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "10mb" }));

// Shared server-side Gemini client
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { "User-Agent": "aistudio-build" } },
});

const MODEL = "gemini-helium";
const ALLOWED_IMAGE_MIME = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
]);

interface SourceItem {
  title: string;
  url: string;
  domain: string;
  stage: string;
  snippet?: string;
}

function safeUrl(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.toString();
    }
    return "";
  } catch {
    return "";
  }
}

function getDomain(urlStr: string): string {
  try {
    return new URL(urlStr).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

function truncateText(val: unknown, maxLen: number): string {
  if (typeof val !== "string") return "";
  return val.trim().slice(0, maxLen);
}

function sanitizeBase64(dataUrlOrBase64: unknown): {
  base64: string;
  mimeType: string;
} | null {
  if (typeof dataUrlOrBase64 !== "string" || !dataUrlOrBase64.trim()) {
    return null;
  }
  const trimmed = dataUrlOrBase64.trim();
  const dataUrlMatch = trimmed.match(
    /^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=\s]+)$/i
  );
  if (dataUrlMatch) {
    let mime = dataUrlMatch[1].toLowerCase();
    if (mime === "image/jpg") mime = "image/jpeg";
    if (!ALLOWED_IMAGE_MIME.has(mime)) return null;
    const base64 = dataUrlMatch[2].replace(/\s+/g, "");
    // Max ~6MB decoded image size (~8MB base64)
    if (base64.length > 8_500_000) return null;
    return { base64, mimeType: mime };
  }
  return null;
}

function extractQueriesAndSources(
  interaction: unknown,
  stage: string
): { queries: string[]; sources: SourceItem[]; text: string } {
  const queries: string[] = [];
  const sourcesMap = new Map<string, SourceItem>();
  let text = "";

  const rec = interaction as {
    output_text?: string;
    steps?: Array<Record<string, unknown>>;
  };

  if (typeof rec?.output_text === "string") {
    text = rec.output_text;
  }

  const steps = Array.isArray(rec?.steps) ? rec.steps : [];
  for (const step of steps) {
    const stepType = typeof step.type === "string" ? step.type : "";

    // Google search call queries
    if (stepType === "google_search_call") {
      const args = step.arguments as Record<string, unknown> | undefined;
      const rawQueries = args?.queries ?? step.queries;
      if (Array.isArray(rawQueries)) {
        for (const q of rawQueries) {
          if (typeof q === "string" && q.trim()) {
            queries.push(q.trim());
          }
        }
      } else if (typeof rawQueries === "string" && rawQueries.trim()) {
        queries.push(rawQueries.trim());
      }
    }

    // Google search results
    if (stepType === "google_search_result") {
      const result = step.result;
      const items = Array.isArray(result)
        ? result
        : result && typeof result === "object"
          ? [result]
          : [];
      for (const item of items) {
        if (!item || typeof item !== "object") continue;
        const entry = item as Record<string, unknown>;
        const url = safeUrl(entry.url ?? entry.uri ?? entry.link);
        if (url && !sourcesMap.has(url)) {
          sourcesMap.set(url, {
            title:
              truncateText(entry.title, 140) ||
              getDomain(url) ||
              "Web Source",
            url,
            domain: getDomain(url),
            stage,
            snippet: truncateText(
              entry.rendered_content ?? entry.snippet ?? entry.description,
              260
            ),
          });
        }
      }
    }

    // URL context results
    if (stepType === "url_context_result") {
      const result = step.result;
      const items = Array.isArray(result)
        ? result
        : result && typeof result === "object"
          ? [result]
          : [];
      for (const item of items) {
        if (!item || typeof item !== "object") continue;
        const entry = item as Record<string, unknown>;
        const url = safeUrl(entry.url ?? entry.retrieved_url);
        if (url && !sourcesMap.has(url)) {
          sourcesMap.set(url, {
            title: truncateText(entry.title, 140) || getDomain(url),
            url,
            domain: getDomain(url),
            stage: `${stage}-url`,
          });
        }
      }
    }

    // Text annotations (url_citation) inside model_output
    if (stepType === "model_output" && Array.isArray(step.content)) {
      const stepTexts: string[] = [];
      for (const block of step.content) {
        if (!block || typeof block !== "object") continue;
        const b = block as Record<string, unknown>;
        if (b.type === "text" && typeof b.text === "string") {
          stepTexts.push(b.text);
        }
        if (Array.isArray(b.annotations)) {
          for (const ann of b.annotations) {
            if (!ann || typeof ann !== "object") continue;
            const a = ann as Record<string, unknown>;
            const url = safeUrl(a.url ?? a.uri ?? a.source);
            if (url && !sourcesMap.has(url)) {
              sourcesMap.set(url, {
                title:
                  truncateText(a.title, 140) || getDomain(url) || "Citation",
                url,
                domain: getDomain(url),
                stage,
              });
            }
          }
        }
      }
      if (!text && stepTexts.length > 0) {
        text = stepTexts.join("\n");
      }
    }
  }

  return {
    queries: Array.from(new Set(queries)),
    sources: Array.from(sourcesMap.values()),
    text,
  };
}

function extractRawErrorInfo(err: unknown): {
  statusCode: number | null;
  message: string;
} {
  if (!err || typeof err !== "object") {
    return { statusCode: null, message: String(err ?? "") };
  }
  const obj = err as Record<string, unknown>;
  const dataDollar = obj["data$"] as Record<string, unknown> | undefined;
  const httpMeta = dataDollar?.httpMeta as Record<string, unknown> | undefined;
  const response = httpMeta?.response as Record<string, unknown> | undefined;
  const innerErr = dataDollar?.error;

  const statusCode =
    typeof obj.statusCode === "number"
      ? obj.statusCode
      : typeof obj.status === "number"
        ? obj.status
        : typeof response?.status === "number"
          ? response.status
          : null;

  let message = "";
  if (typeof innerErr === "string" && innerErr.trim()) {
    message = innerErr.trim();
  } else if (innerErr && typeof innerErr === "object") {
    const ie = innerErr as Record<string, unknown>;
    if (typeof ie.message === "string" && ie.message.trim()) {
      message = ie.message.trim();
    } else {
      try {
        message = JSON.stringify(innerErr);
      } catch {
        message = "";
      }
    }
  }
  if (!message && typeof obj.message === "string") {
    message = obj.message.trim();
  }
  return { statusCode, message };
}

function isQuotaError(err: unknown): boolean {
  const { statusCode, message } = extractRawErrorInfo(err);
  const lower = message.toLowerCase();
  return (
    statusCode === 429 ||
    lower.includes("resource_exhausted") ||
    lower.includes("429") ||
    lower.includes("exceeded your current quota") ||
    lower.includes("rate limit")
  );
}

function isTransientError(err: unknown): boolean {
  const { statusCode, message } = extractRawErrorInfo(err);
  const lower = message.toLowerCase();
  return (
    statusCode === 503 ||
    statusCode === 502 ||
    statusCode === 504 ||
    lower.includes("unavailable") ||
    lower.includes("overloaded") ||
    lower.includes("deadline")
  );
}

function extractUrlsFromText(text: string): string[] {
  const matches = text.match(/https?:\/\/[^\s"'<>)\]]+/gi) || [];
  const out = new Set<string>();
  for (const m of matches) {
    const clean = safeUrl(m.replace(/[.,;!?]+$/, ""));
    if (clean) out.add(clean);
  }
  return Array.from(out);
}

async function callWithRetry<T>(
  fn: () => Promise<T>,
  attempts = 2,
  delayMs = 1200
): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (i < attempts - 1 && isTransientError(err)) {
        await new Promise((r) => setTimeout(r, delayMs * (i + 1)));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

// Track brief cooldown when Gemini's built-in google_search tool returns 429
let googleSearchCooldownUntil = 0;

function decodeXmlEntities(str: string): string {
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, code) => String.fromCharCode(Number(code)))
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function cleanSearchTerm(raw: string): string {
  return raw
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/whatsapp\s*channel/gi, "")
    .replace(/व्हाट्सअ‍ॅप\s*चॅनेल|व्हॉट्सअॅप\s*चॅनेल/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

async function fetchGoogleNewsRss(
  query: string,
  lang: "mr" | "en"
): Promise<SourceItem[]> {
  if (!query) return [];
  const params =
    lang === "mr"
      ? `q=${encodeURIComponent(query)}&hl=mr&gl=IN&ceid=IN:mr`
      : `q=${encodeURIComponent(query)}&hl=en-IN&gl=IN&ceid=IN:en`;
  const url = `https://news.google.com/rss/search?${params}`;
  try {
    const r = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
      },
      signal: AbortSignal.timeout(7000),
    });
    if (!r.ok) return [];
    const xml = await r.text();
    const items: SourceItem[] = [];
    const matches = xml.match(/<item>[\s\S]*?<\/item>/g) || [];
    for (const itemXml of matches.slice(0, 6)) {
      const title = decodeXmlEntities(
        itemXml.match(/<title>([\s\S]*?)<\/title>/)?.[1] || ""
      );
      const link = safeUrl(
        decodeXmlEntities(itemXml.match(/<link>([\s\S]*?)<\/link>/)?.[1] || "")
      );
      const sourceName = decodeXmlEntities(
        itemXml.match(/<source[^>]*>([\s\S]*?)<\/source>/)?.[1] || ""
      );
      const pubDate = decodeXmlEntities(
        itemXml.match(/<pubDate>([\s\S]*?)<\/pubDate>/)?.[1] || ""
      );
      if (title && link) {
        items.push({
          title: truncateText(title, 140),
          url: link,
          domain: sourceName || getDomain(link) || "news.google.com",
          stage: `open-news-${lang}`,
          snippet: truncateText(
            [sourceName, pubDate].filter(Boolean).join(" · "),
            160
          ),
        });
      }
    }
    return items;
  } catch {
    return [];
  }
}

async function fetchWikipedia(query: string): Promise<{
  sources: SourceItem[];
  notes: string[];
}> {
  if (!query) return { sources: [], notes: [] };
  const url = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
    query
  )}&format=json&srlimit=4`;
  try {
    const r = await fetch(url, {
      headers: { "User-Agent": "ShodhakOSINTResearch/1.0" },
      signal: AbortSignal.timeout(7000),
    });
    if (!r.ok) return { sources: [], notes: [] };
    const data = (await r.json()) as {
      query?: {
        search?: Array<{ title?: string; snippet?: string }>;
      };
    };
    const results = data?.query?.search || [];
    const sources: SourceItem[] = [];
    const notes: string[] = [];
    for (const item of results) {
      const title = truncateText(item.title, 120);
      if (!title) continue;
      const snippet = decodeXmlEntities(String(item.snippet || ""));
      const pageUrl = `https://en.wikipedia.org/wiki/${encodeURIComponent(
        title.replace(/\s+/g, "_")
      )}`;
      sources.push({
        title: `${title} — Wikipedia`,
        url: pageUrl,
        domain: "en.wikipedia.org",
        stage: "open-wiki",
        snippet: truncateText(snippet, 240),
      });
      notes.push(`Wikipedia [${title}] (${pageUrl}): ${snippet}`);
    }
    return { sources, notes };
  } catch {
    return { sources: [], notes: [] };
  }
}

async function fetchDuckDuckGoInstant(query: string): Promise<{
  sources: SourceItem[];
  notes: string[];
}> {
  if (!query) return { sources: [], notes: [] };
  const url = `https://api.duckduckgo.com/?q=${encodeURIComponent(
    query
  )}&format=json&no_html=1&skip_disambig=0`;
  try {
    const r = await fetch(url, {
      headers: { "User-Agent": "ShodhakOSINTResearch/1.0" },
      signal: AbortSignal.timeout(7000),
    });
    if (!r.ok) return { sources: [], notes: [] };
    const data = (await r.json()) as {
      Heading?: string;
      AbstractText?: string;
      AbstractURL?: string;
      OfficialWebsite?: string;
      RelatedTopics?: Array<{ Text?: string; FirstURL?: string }>;
    };
    const sources: SourceItem[] = [];
    const notes: string[] = [];
    const absUrl = safeUrl(data.AbstractURL);
    if (data.AbstractText && absUrl) {
      sources.push({
        title: truncateText(data.Heading || query, 120),
        url: absUrl,
        domain: getDomain(absUrl),
        stage: "open-ddg",
        snippet: truncateText(data.AbstractText, 240),
      });
      notes.push(`DuckDuckGo Summary (${absUrl}): ${data.AbstractText}`);
    }
    const official = safeUrl(data.OfficialWebsite);
    if (official) {
      sources.push({
        title: `${data.Heading || query} — Official Website`,
        url: official,
        domain: getDomain(official),
        stage: "open-ddg",
      });
      notes.push(`Official Website: ${official}`);
    }
    for (const topic of (data.RelatedTopics || []).slice(0, 4)) {
      const tUrl = safeUrl(topic?.FirstURL);
      if (tUrl && topic?.Text) {
        sources.push({
          title: truncateText(topic.Text.split(" - ")[0], 110),
          url: tUrl,
          domain: getDomain(tUrl),
          stage: "open-ddg",
          snippet: truncateText(topic.Text, 200),
        });
      }
    }
    return { sources, notes };
  } catch {
    return { sources: [], notes: [] };
  }
}

async function fetchWikidata(query: string): Promise<{
  sources: SourceItem[];
  notes: string[];
}> {
  if (!query) return { sources: [], notes: [] };
  const url = `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(
    query
  )}&language=en&format=json&limit=3`;
  try {
    const r = await fetch(url, {
      headers: { "User-Agent": "ShodhakOSINTResearch/1.0" },
      signal: AbortSignal.timeout(6000),
    });
    if (!r.ok) return { sources: [], notes: [] };
    const data = (await r.json()) as {
      search?: Array<{
        id?: string;
        label?: string;
        description?: string;
        concepturi?: string;
      }>;
    };
    const sources: SourceItem[] = [];
    const notes: string[] = [];
    for (const item of data.search || []) {
      const entityId = truncateText(item.id, 30);
      if (!entityId) continue;
      const entityUrl = `https://www.wikidata.org/wiki/${encodeURIComponent(entityId)}`;
      const desc = truncateText(item.description, 180);
      const label = truncateText(item.label || entityId, 120);
      sources.push({
        title: `${label} (${entityId}) — Wikidata`,
        url: entityUrl,
        domain: "www.wikidata.org",
        stage: "open-wikidata",
        snippet: desc,
      });
      notes.push(`Wikidata [${label} / ${entityId}]: ${desc}`);
    }
    return { sources, notes };
  } catch {
    return { sources: [], notes: [] };
  }
}

async function fetchYouTubeChannels(query: string): Promise<{
  sources: SourceItem[];
  notes: string[];
}> {
  if (!query) return { sources: [], notes: [] };
  const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(
    query
  )}`;
  try {
    const r = await fetch(url, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0 Safari/537.36",
      },
      signal: AbortSignal.timeout(7000),
    });
    if (!r.ok) return { sources: [], notes: [] };
    const html = await r.text();
    const handleSet = new Set<string>();
    for (const m of html.matchAll(/"canonicalBaseUrl":"(\/@[A-Za-z0-9_.-]+)"/g)) {
      if (m[1]) handleSet.add(m[1]);
      if (handleSet.size >= 5) break;
    }
    const sources: SourceItem[] = [];
    const notes: string[] = [];
    for (const h of handleSet) {
      const chUrl = `https://www.youtube.com${h}`;
      const handle = h.slice(1);
      sources.push({
        title: `YouTube Channel: ${handle}`,
        url: chUrl,
        domain: "youtube.com",
        stage: "open-youtube",
        snippet: `Discovered YouTube handle matching "${query}"`,
      });
      notes.push(`YouTube channel handle discovered: ${handle} (${chUrl})`);
    }
    return { sources, notes };
  } catch {
    return { sources: [], notes: [] };
  }
}

async function runOpenWebOSINT(
  rawTarget: string,
  extraKeywords: string[]
): Promise<{
  queries: string[];
  sources: SourceItem[];
  summaryText: string;
}> {
  const baseTerm = cleanSearchTerm(rawTarget) || rawTarget.trim();
  const kwHint = extraKeywords.find((k) => cleanSearchTerm(k).length >= 2) || "";
  const primaryQuery = baseTerm || kwHint;
  const queries = Array.from(
    new Set(
      [
        primaryQuery,
        `${primaryQuery} WhatsApp channel`,
        `${primaryQuery} founder owner editor`,
        kwHint ? cleanSearchTerm(kwHint) : "",
      ].filter((q) => q.length >= 2)
    )
  );

  const [newsMr, newsEn, newsOwner, wiki, ddg, wikidata, youtube] =
    await Promise.all([
      fetchGoogleNewsRss(primaryQuery, "mr"),
      fetchGoogleNewsRss(`${primaryQuery} WhatsApp channel`, "en"),
      fetchGoogleNewsRss(`${primaryQuery} founder OR owner OR editor`, "en"),
      fetchWikipedia(primaryQuery),
      fetchDuckDuckGoInstant(primaryQuery),
      fetchWikidata(primaryQuery),
      fetchYouTubeChannels(primaryQuery),
    ]);

  const map = new Map<string, SourceItem>();
  for (const s of [
    ...wiki.sources,
    ...ddg.sources,
    ...wikidata.sources,
    ...youtube.sources,
    ...newsEn,
    ...newsOwner,
    ...newsMr,
  ]) {
    if (s.url && !map.has(s.url)) {
      map.set(s.url, s);
    }
  }

  const lines: string[] = [];
  if (ddg.notes.length > 0) {
    lines.push("### DuckDuckGo Entity Summary", ...ddg.notes, "");
  }
  if (wiki.notes.length > 0) {
    lines.push("### Wikipedia Findings", ...wiki.notes, "");
  }
  if (wikidata.notes.length > 0) {
    lines.push("### Wikidata Entities", ...wikidata.notes, "");
  }
  if (youtube.notes.length > 0) {
    lines.push("### YouTube Channels Found", ...youtube.notes, "");
  }
  const allNews = [...newsEn, ...newsOwner, ...newsMr].slice(0, 14);
  if (allNews.length > 0) {
    lines.push(
      "### Google News Articles (Marathi & English)",
      ...allNews.map(
        (n) => `- ${n.title} (${n.domain}${n.snippet ? ` · ${n.snippet}` : ""}) — ${n.url}`
      ),
      ""
    );
  }

  return {
    queries,
    sources: Array.from(map.values()),
    summaryText: lines.join("\n") || "No matching open-web records returned.",
  };
}

function parseApiError(err: unknown, lang: string): {
  status: number;
  message: string;
} {
  const { statusCode, message: rawMsg } = extractRawErrorInfo(err);
  const lower = rawMsg.toLowerCase();

  if (
    statusCode === 403 ||
    lower.includes("api_key_invalid") ||
    lower.includes("permission_denied") ||
    lower.includes("api key")
  ) {
    return {
      status: 403,
      message:
        lang === "mr"
          ? "Gemini API की अवैध आहे किंवा उपलब्ध नाही. कृपया Settings > Secrets मध्ये API की तपासा."
          : "Gemini API key is missing or invalid. Please check your key in Settings > Secrets.",
    };
  }
  if (isQuotaError(err)) {
    return {
      status: 429,
      message:
        lang === "mr"
          ? "सध्याच्या API की वर Google Search कोटा मर्यादा (429) पूर्ण झाली आहे. थेट वेब शोधासाठी Settings > Secrets मध्ये बिलिंग-सक्षम (Paid) API की निवडा, किंवा तात्पुरते थेट चॅनेलचा स्क्रीनशॉट / वेबसाइट लिंक देऊन तपासणी करा."
          : "Google Search grounding quota limit (429) was reached on the current API key. Select a billing-enabled API key in Settings > Secrets for live web search, or upload a screenshot / paste a direct URL to analyze immediately.",
    };
  }
  if (lower.includes("timeout") || lower.includes("aborted")) {
    return {
      status: 504,
      message:
        lang === "mr"
          ? "तपासणीस जास्त वेळ लागला. कृपया पुन्हा प्रयत्न करा किंवा 'मानक तपासणी' निवडा."
          : "Research timed out. Please try again or switch to Standard mode.",
    };
  }
  return {
    status: 500,
    message:
      lang === "mr"
        ? `तपासणीदरम्यान तांत्रिक अडचण आली: ${truncateText(rawMsg, 220)}`
        : `Research failed due to a technical error: ${truncateText(rawMsg, 220)}`,
  };
}

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, hasApiKey: Boolean(process.env.GEMINI_API_KEY) });
});

interface ResearchJobStage {
  key: "extract" | "discover" | "correlate" | "synthesize";
  status: "pending" | "active" | "done" | "error" | "skipped";
  label: string;
  detail: string;
}

interface ResearchJob {
  id: string;
  status: "running" | "completed" | "failed" | "cancelled";
  createdAt: number;
  updatedAt: number;
  stages: ResearchJobStage[];
  clues: Record<string, unknown> | null;
  queries: string[];
  sources: SourceItem[];
  warnings: string[];
  dossier: Record<string, unknown> | null;
  error: string;
}

const researchJobs = new Map<string, ResearchJob>();
const JOB_TTL_MS = 30 * 60 * 1000;

function pruneOldJobs() {
  const now = Date.now();
  for (const [id, job] of researchJobs.entries()) {
    if (now - job.updatedAt > JOB_TTL_MS) {
      researchJobs.delete(id);
    }
  }
  while (researchJobs.size > 30) {
    const oldestKey = researchJobs.keys().next().value;
    if (!oldestKey) break;
    researchJobs.delete(oldestKey);
  }
}

function makeInitialStages(language: "mr" | "en"): ResearchJobStage[] {
  if (language === "mr") {
    return [
      { key: "extract", status: "pending", label: "टप्पा १: स्क्रीनशॉटचे सूक्ष्म विश्लेषण", detail: "" },
      { key: "discover", status: "pending", label: "टप्पा २: संपूर्ण वेब व सोशल मीडिया शोध", detail: "" },
      { key: "correlate", status: "pending", label: "टप्पा ३: सखोल परस्पर-पडताळणी व पृष्ठ तपासणी", detail: "" },
      { key: "synthesize", status: "pending", label: "टप्पा ४: सविस्तर तपासणी अहवाल तयार करत आहे", detail: "" },
    ];
  }
  return [
    { key: "extract", status: "pending", label: "Stage 1: Visual Screenshot Analysis", detail: "" },
    { key: "discover", status: "pending", label: "Stage 2: Broad Web & Social Discovery", detail: "" },
    { key: "correlate", status: "pending", label: "Stage 3: Deep Entity Correlation & Page Inspection", detail: "" },
    { key: "synthesize", status: "pending", label: "Stage 4: Compiling Structured Intelligence Dossier", detail: "" },
  ];
}

app.get("/api/research/:jobId", (req, res) => {
  const jobId = String(req.params.jobId || "").trim();
  const job = researchJobs.get(jobId);
  if (!job) {
    res.status(404).json({ error: "Research job not found or expired." });
    return;
  }
  res.setHeader("Cache-Control", "no-store");
  res.json(job);
});

app.delete("/api/research/:jobId", (req, res) => {
  const jobId = String(req.params.jobId || "").trim();
  const job = researchJobs.get(jobId);
  if (job && job.status === "running") {
    job.status = "cancelled";
    job.updatedAt = Date.now();
  }
  res.json({ ok: true });
});

app.post("/api/research", (req, res) => {
  const body = req.body as Record<string, unknown> | undefined;
  const channelQuery = truncateText(body?.channelQuery, 400);
  const extraHints = truncateText(body?.extraHints, 600);
  const region = truncateText(body?.region, 100);
  const language: "mr" | "en" = body?.language === "mr" ? "mr" : "en";
  const depth: "standard" | "deep" =
    body?.depth === "standard" ? "standard" : "deep";
  const screenshot = sanitizeBase64(body?.screenshot);

  if (!channelQuery && !screenshot) {
    res.status(400).json({
      error:
        language === "mr"
          ? "कृपया WhatsApp चॅनेलचे नाव, लिंक किंवा स्क्रीनशॉट द्या."
          : "Please provide a WhatsApp channel name, link, or screenshot.",
    });
    return;
  }

  if (body?.screenshot && !screenshot) {
    res.status(400).json({
      error:
        language === "mr"
          ? "फक्त वैध PNG, JPEG, WebP किंवा GIF स्क्रीनशॉट (कमाल 6MB) स्वीकारले जातात."
          : "Only valid PNG, JPEG, WebP, or GIF screenshots (max 6MB) are supported.",
    });
    return;
  }

  if (!process.env.GEMINI_API_KEY) {
    res.status(500).json({
      error:
        language === "mr"
          ? "सर्व्हरवर GEMINI_API_KEY कॉन्फिगर केलेली नाही. कृपया Settings > Secrets तपासा."
          : "GEMINI_API_KEY is not configured on the server. Please check Settings > Secrets.",
    });
    return;
  }

  pruneOldJobs();

  const jobId = crypto.randomUUID();
  const job: ResearchJob = {
    id: jobId,
    status: "running",
    createdAt: Date.now(),
    updatedAt: Date.now(),
    stages: makeInitialStages(language),
    clues: null,
    queries: [],
    sources: [],
    warnings: [],
    dossier: null,
    error: "",
  };
  researchJobs.set(jobId, job);

  // Immediately respond with 202 so proxy never times out waiting for long research
  res.status(202).json({ jobId, status: "running" });

  let clientClosed = false;

  const emit = (payload: Record<string, unknown>) => {
    if (job.status === "cancelled") {
      clientClosed = true;
      return;
    }
    job.updatedAt = Date.now();
    const t = payload.type;
    if (t === "stage" && typeof payload.stage === "string") {
      job.stages = job.stages.map((s) =>
        s.key === payload.stage
          ? {
              ...s,
              status: (payload.status as ResearchJobStage["status"]) ?? s.status,
              label: typeof payload.label === "string" ? payload.label : s.label,
              detail: typeof payload.detail === "string" ? payload.detail : s.detail,
            }
          : s
      );
    } else if (t === "clues" && payload.clues && typeof payload.clues === "object") {
      job.clues = payload.clues as Record<string, unknown>;
    } else if (t === "query" && typeof payload.query === "string") {
      if (!job.queries.includes(payload.query)) {
        job.queries.push(payload.query);
      }
    } else if (t === "source" && payload.source && typeof payload.source === "object") {
      const src = payload.source as SourceItem;
      if (!job.sources.some((x) => x.url === src.url)) {
        job.sources.push(src);
      }
    } else if (t === "warning" && typeof payload.warning === "string") {
      if (!job.warnings.includes(payload.warning)) {
        job.warnings.push(payload.warning);
      }
    } else if (t === "complete" && payload.dossier && typeof payload.dossier === "object") {
      job.dossier = payload.dossier as Record<string, unknown>;
      job.status = "completed";
    } else if (t === "error" && typeof payload.error === "string") {
      job.error = payload.error;
      job.status = "failed";
    }
  };

  const allQueries = new Set<string>();
  const allSourcesMap = new Map<string, SourceItem>();

  const registerFindings = (queries: string[], sources: SourceItem[]) => {
    for (const q of queries) {
      if (!allQueries.has(q)) {
        allQueries.add(q);
        emit({ type: "query", query: q });
      }
    }
    for (const s of sources) {
      if (!allSourcesMap.has(s.url)) {
        allSourcesMap.set(s.url, s);
        emit({ type: "source", source: s });
      }
    }
  };

  void (async () => {
  try {
    let extractedClues: Record<string, unknown> | null = null;

    // ------------------------------------------------------------------
    // STAGE 1: Screenshot Multimodal Extraction & Entity Normalization
    // ------------------------------------------------------------------
    if (screenshot) {
      emit({
        type: "stage",
        stage: "extract",
        status: "active",
        label:
          language === "mr"
            ? "टप्पा १: स्क्रीनशॉटचे सूक्ष्म विश्लेषण"
            : "Stage 1: Visual Screenshot Analysis",
        detail:
          language === "mr"
            ? "चॅनेलचे नाव, बायो, लिंक, वॉटरमार्क, लोकेशन व इतर बारीक संकेत वाचत आहे..."
            : "Reading channel name, bio, links, watermarks, location hints, and credits...",
      });

      const extractInteraction = await ai.interactions.create({
        model: MODEL,
        store: false,
        system_instruction:
          "You are a precision OSINT visual analyst. Extract every visible factual clue from the uploaded WhatsApp Channel screenshot. Do not invent or guess anything that is not visibly present. Read Devanagari/Marathi, Hindi, and English text carefully. Provide both exact original text and English transliteration if applicable.",
        input: [
          {
            type: "image",
            mime_type: screenshot.mimeType,
            data: screenshot.base64,
          },
          {
            type: "text",
            text: `Analyze this WhatsApp Channel screenshot exhaustively for OSINT investigation clues.
Additional user input/channel hint: "${channelQuery || "None"}"
Extra context: "${extraHints || "None"}"
Target region: "${region || "Unknown (likely India/Maharashtra if Marathi)"}"

Extract exact visible channel name, alternate transliterations, full description/bio, any invite URL (whatsapp.com/channel/...), @handles, external websites, visible phone numbers or email addresses, follower count, verification checkmark status, city/location hints, logo/banner watermark text or branding credits, sample post text snippets, and strong search keywords to locate the admin/owner/publisher online.`,
          },
        ],
        generation_config: { thinking_level: "medium" },
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: {
            type: "object",
            properties: {
              channelName: { type: "string" },
              alternateNames: { type: "array", items: { type: "string" } },
              description: { type: "string" },
              inviteLink: { type: "string" },
              handles: { type: "array", items: { type: "string" } },
              urls: { type: "array", items: { type: "string" } },
              publicPhones: { type: "array", items: { type: "string" } },
              publicEmails: { type: "array", items: { type: "string" } },
              followerCount: { type: "string" },
              isVerified: { type: "boolean" },
              locationHints: { type: "array", items: { type: "string" } },
              watermarksOrCredits: { type: "array", items: { type: "string" } },
              samplePostText: { type: "array", items: { type: "string" } },
              visualSummary: { type: "string" },
              searchKeywords: { type: "array", items: { type: "string" } },
            },
            required: [
              "channelName",
              "alternateNames",
              "description",
              "inviteLink",
              "handles",
              "urls",
              "publicPhones",
              "publicEmails",
              "followerCount",
              "isVerified",
              "locationHints",
              "watermarksOrCredits",
              "samplePostText",
              "visualSummary",
              "searchKeywords",
            ],
          },
        },
      });

      const rawExtract = extractInteraction.output_text?.trim() || "{}";
      try {
        extractedClues = JSON.parse(rawExtract);
      } catch {
        extractedClues = {
          channelName: channelQuery || "Unknown Channel",
          alternateNames: [],
          description: "",
          inviteLink: "",
          handles: [],
          urls: [],
          publicPhones: [],
          publicEmails: [],
          followerCount: "",
          isVerified: false,
          locationHints: [],
          watermarksOrCredits: [],
          samplePostText: [],
          visualSummary: rawExtract.slice(0, 400),
          searchKeywords: channelQuery ? [channelQuery] : [],
        };
      }

      emit({ type: "clues", clues: extractedClues });
      emit({
        type: "stage",
        stage: "extract",
        status: "done",
        label:
          language === "mr"
            ? "टप्पा १ पूर्ण: स्क्रीनशॉट संकेत मिळाले"
            : "Stage 1 Complete: Screenshot Clues Extracted",
        detail: String(
          extractedClues?.channelName || channelQuery || "Extracted"
        ),
      });
    } else {
      emit({
        type: "stage",
        stage: "extract",
        status: "skipped",
        label:
          language === "mr"
            ? "टप्पा १: स्क्रीनशॉट दिलेला नाही"
            : "Stage 1: No Screenshot Uploaded",
        detail:
          language === "mr"
            ? "दिलेल्या नावावरून/लिंकवरून थेट वेब शोध सुरू करत आहे."
            : "Proceeding directly with web discovery from channel name/link.",
      });
    }

    if (clientClosed) return;

    const primaryTarget =
      truncateText(extractedClues?.channelName, 160) || channelQuery;

    // ------------------------------------------------------------------
    // STAGE 2: Broad Web & Social Footprint Discovery (Google Search)
    // ------------------------------------------------------------------
    emit({
      type: "stage",
      stage: "discover",
      status: "active",
      label:
        language === "mr"
          ? "टप्पा २: संपूर्ण वेब व सोशल मीडिया शोध"
          : "Stage 2: Broad Web & Social Discovery",
      detail:
        language === "mr"
          ? "Google Search द्वारे चॅनेल, लिंक, संस्था, YouTube, Instagram, Facebook, Telegram, बातम्या व संचालकांचा शोध..."
          : "Searching Google for channel mentions, invite URLs, social profiles, publishers, news, and founders...",
    });

    const cluesSummary = extractedClues
      ? JSON.stringify(extractedClues, null, 2)
      : "None (text-only query)";

    const discoveryPrompt = `You are a senior Open-Source Intelligence (OSINT) investigator specializing in tracing publicly disclosed owners, founders, editors, publishers, and organizations behind WhatsApp Channels (including Marathi, Hindi, and English channels in India and globally).

IMPORTANT ETHICAL & ACCURACY RULE:
- Never invent, guess, or fabricate private phone numbers, private emails, or unverified names.
- WhatsApp hides admin phone numbers by design. Your job is to exhaustively search PUBLIC web sources to uncover who publicly owns, operates, edits, promotes, or runs this channel.

INVESTIGATION TARGET:
- User Query / Channel Name / Link: "${channelQuery || primaryTarget}"
- Primary Extracted Name: "${primaryTarget}"
- Extra Hints: "${extraHints || "None"}"
- Region / Context: "${region || "Infer from name/language"}"
- Screenshot Extracted Clues:
${cluesSummary}

PERFORM MULTI-ANGLE GOOGLE SEARCHES covering:
1. Exact channel name + "WhatsApp channel" / "whatsapp.com/channel"
2. Channel name + founder / owner / admin / editor / contact / about us / "संस्थापक" / "संपादक" / "संचालक" / "अ‍ॅडमिन"
3. Linked websites, domains, @handles, watermarks, or exact post phrases from screenshot clues
4. Cross-platform social footprint: YouTube channel, Instagram page, Facebook page, Telegram channel, X/Twitter, LinkedIn profiles linked to the same brand/name
5. News articles, press releases, directory listings (e.g., WhatsApp channel directories, media registries, business listings, JustDial, IndiaMART, Crunchbase, Wikipedia, government/news portals)
6. Public contact details posted openly on linked sites, YouTube About pages, Facebook Info, or Terms/Privacy policies.

Return a comprehensive, strictly evidence-backed research memorandum listing EVERY discovered URL, social profile, organization, candidate admin/founder/editor name, public contact detail, and exact evidence showing how each connects to the target WhatsApp channel.`;

    const warnings: string[] = [];
    let searchQuotaLimited = false;
    let discoveryData: { queries: string[]; sources: SourceItem[]; text: string } = {
      queries: [],
      sources: [],
      text: "",
    };

    // Collect explicit URLs provided by user or screenshot clues
    const explicitUrls = Array.from(
      new Set([
        ...extractUrlsFromText(channelQuery),
        ...extractUrlsFromText(extraHints),
        ...(Array.isArray(extractedClues?.urls)
          ? (extractedClues.urls as unknown[]).map((u) => safeUrl(u)).filter(Boolean)
          : []),
        ...(extractedClues?.inviteLink ? [safeUrl(extractedClues.inviteLink)].filter(Boolean) : []),
      ])
    );

    // Try Gemini's built-in Google Search grounding if not in 429 cooldown (fast 10s race!)
    let googleSearchSucceeded = false;
    if (Date.now() >= googleSearchCooldownUntil) {
      try {
        const timeoutErr = new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error("google_search_timeout")), 10000)
        );
        const discoverInteraction = await Promise.race([
          ai.interactions.create({
            model: MODEL,
            store: false,
            tools: [{ type: "google_search" }],
            generation_config: { thinking_level: "medium" },
            input: discoveryPrompt,
          }),
          timeoutErr,
        ]);
        discoveryData = extractQueriesAndSources(discoverInteraction, "discover");
        registerFindings(discoveryData.queries, discoveryData.sources);
        googleSearchSucceeded = true;
      } catch (searchErr) {
        const errInfo = extractRawErrorInfo(searchErr);
        if (isQuotaError(searchErr)) {
          googleSearchCooldownUntil = Date.now() + 5 * 60 * 1000;
        }
        console.error(
          `Stage 2 google_search fallback triggered (status=${errInfo.statusCode ?? "unknown"}): ${truncateText(errInfo.message, 140)}`
        );
      }
    }

    // Always run Multi-Source Open Web OSINT (Google News RSS mr/en, Wikipedia, DuckDuckGo, Wikidata, YouTube)
    // when google_search is unavailable/quota-limited OR in Deep Research mode for broader Marathi coverage!
    if (!googleSearchSucceeded || depth === "deep") {
      const extraKw = Array.isArray(extractedClues?.searchKeywords)
        ? (extractedClues.searchKeywords as unknown[]).map((k) => String(k || ""))
        : [];
      const openOsint = await runOpenWebOSINT(
        primaryTarget || channelQuery,
        extraKw
      );
      registerFindings(openOsint.queries, openOsint.sources);
      discoveryData.queries = Array.from(
        new Set([...discoveryData.queries, ...openOsint.queries])
      );
      discoveryData.sources = Array.from(allSourcesMap.values());
      discoveryData.text = [discoveryData.text, openOsint.summaryText]
        .filter(Boolean)
        .join("\n\n");

      if (!googleSearchSucceeded) {
        searchQuotaLimited = true;
        const warnMsg =
          language === "mr"
            ? "सध्याच्या API की वर Gemini Google Search कोटा मर्यादा (429) असल्यामुळे, हा अहवाल थेट Google News (मराठी/इंग्रजी), Wikipedia, Wikidata, DuckDuckGo, YouTube चॅनेल शोध आणि प्रत्यक्ष पृष्ठ तपासणी (URL Context) वरून तयार केला आहे."
            : "Gemini's built-in Google Search hit its quota limit (429), so this report was compiled using live Google News (Marathi/English), Wikipedia, Wikidata, DuckDuckGo, YouTube channel lookup, and direct URL inspection.";
        warnings.push(warnMsg);
        emit({ type: "warning", warning: warnMsg });
      }
    }

    emit({
      type: "stage",
      stage: "discover",
      status: "done",
      label:
        language === "mr"
          ? "टप्पा २ पूर्ण: वेब व सोशल दुवे सापडले"
          : "Stage 2 Complete: Web & Social Leads Found",
      detail:
        language === "mr"
          ? `${allQueries.size} शोध क्वेरी · ${allSourcesMap.size} सार्वजनिक स्रोत`
          : `${allQueries.size} search queries · ${allSourcesMap.size} public sources`,
      queries: Array.from(allQueries),
      sourcesFound: allSourcesMap.size,
    });

    if (clientClosed) return;

    // ------------------------------------------------------------------
    // STAGE 3: Direct URL Context Inspection & Entity Correlation
    // ------------------------------------------------------------------
    let correlationText = "";
    const urlsToInspect = Array.from(
      new Set([
        ...explicitUrls,
        ...Array.from(allSourcesMap.values()).map((s) => s.url),
      ])
    ).slice(0, 8);

    if ((depth === "deep" || searchQuotaLimited) && urlsToInspect.length > 0) {
      emit({
        type: "stage",
        stage: "correlate",
        status: "active",
        label:
          language === "mr"
            ? "टप्पा ३: सखोल परस्पर-पडताळणी व पृष्ठ तपासणी"
            : "Stage 3: Deep Entity Correlation & Page Inspection",
        detail:
          language === "mr"
            ? "सापडलेल्या अधिकृत लिंक व वेबसाइटची पृष्ठे थेट वाचून अ‍ॅडमिन/संस्था पडताळत आहे..."
            : "Inspecting discovered official URLs directly to verify ownership, editor credits, and public contacts...",
      });

      const candidateUrlsText = urlsToInspect
        .map((u) => `- ${u}`)
        .join("\n");

      const correlationPrompt = `You are conducting Phase 2 (Direct URL Verification & Entity Correlation) of an OSINT investigation for the WhatsApp Channel "${primaryTarget}".

Phase 1 Discovery Findings:
${discoveryData.text ? discoveryData.text.slice(0, 6500) : "Skipped due to search quota; rely strictly on URL Context below and Screenshot Clues."}

Screenshot Clues:
${cluesSummary}

URLs to inspect directly with URL Context:
${candidateUrlsText}

Extra user hints: "${extraHints || "None"}"

YOUR MISSION:
1. Use URL Context to inspect these URLs directly (checking About, Contact, Privacy Policy, bio, publisher/editor credits, linked social profiles, location, email, or phone publicly posted).
2. Double-check for false positives and distinguish exact matches vs. unrelated pages.
3. Suggest 4–6 actionable Google search queries ("Google Dorks") the user can run themselves for deeper follow-up.
Stay 100% factual and grounded. Clearly mark every claim with its supporting URL or state explicitly when no public admin identity exists.`;

      try {
        const correlateInteraction = await callWithRetry(() =>
          ai.interactions.create({
            model: MODEL,
            store: false,
            tools: [{ type: "url_context" }],
            generation_config: { thinking_level: "medium" },
            input: correlationPrompt,
          })
        );

        const correlateData = extractQueriesAndSources(
          correlateInteraction,
          "correlate"
        );
        correlationText = correlateData.text;
        registerFindings(correlateData.queries, correlateData.sources);

        emit({
          type: "stage",
          stage: "correlate",
          status: "done",
          label:
            language === "mr"
              ? "टप्पा ३ पूर्ण: पृष्ठ पडताळणी झाली"
              : "Stage 3 Complete: Direct Page Verification Done",
          detail:
            language === "mr"
              ? `${allSourcesMap.size} पडताळलेले स्रोत`
              : `${allSourcesMap.size} verified sources`,
          sourcesFound: allSourcesMap.size,
        });
      } catch (corrErr) {
        const errInfo = extractRawErrorInfo(corrErr);
        console.error(
          `Stage 3 url_context failed (status=${errInfo.statusCode ?? "unknown"}): ${truncateText(errInfo.message, 180)}`
        );
        emit({
          type: "stage",
          stage: "correlate",
          status: "skipped",
          label:
            language === "mr"
              ? "टप्पा ३: पृष्ठ तपासणी अपूर्ण"
              : "Stage 3: Direct Page Inspection Skipped",
          detail:
            language === "mr"
              ? "आतापर्यंत मिळालेल्या पुराव्यांवर आधारित अहवाल तयार करत आहे."
              : "Compiling dossier from clues and findings collected so far.",
        });
      }
    } else {
      emit({
        type: "stage",
        stage: "correlate",
        status: "skipped",
        label:
          language === "mr"
            ? "टप्पा ३: वगळला"
            : "Stage 3: Skipped",
        detail:
          language === "mr"
            ? depth === "standard"
              ? "अधिक सखोल पडताळणीसाठी 'सखोल डीप रिसर्च' निवडा."
              : "थेट तपासण्यासाठी कोणतीही बाह्य लिंक उपलब्ध नाही."
            : depth === "standard"
              ? "Select Deep Research mode for direct page inspection."
              : "No external URLs available to inspect directly.",
      });
    }

    if (clientClosed) return;

    // ------------------------------------------------------------------
    // STAGE 4: Structured Dossier Synthesis (Strict JSON Schema)
    // ------------------------------------------------------------------
    emit({
      type: "stage",
      stage: "synthesize",
      status: "active",
      label:
        language === "mr"
          ? "टप्पा ४: सविस्तर तपासणी अहवाल तयार करत आहे"
          : "Stage 4: Compiling Structured Intelligence Dossier",
      detail:
        language === "mr"
          ? "मिळालेले सर्व पुरावे, अ‍ॅडमिन माहिती, संपर्क आणि संबंध नकाशा एकत्रित करत आहे..."
          : "Organizing verified evidence, admin candidates, public contacts, and entity relationship map...",
    });

    const verifiedSourcesList = Array.from(allSourcesMap.values())
      .map(
        (s, idx) =>
          `[${idx + 1}] Title: ${s.title} | URL: ${s.url}${s.snippet ? ` | Snippet: ${s.snippet}` : ""}`
      )
      .join("\n");

    const langDirective =
      language === "mr"
        ? "Write all human-readable narrative fields (executiveSummary, descriptions, reasoning, roles, relevance, findings, privacyNotice, transparencyNote, nextInvestigationLeads purpose/title, graph relation labels) in clear, natural, professional **Marathi (Devanagari script)**. Keep proper nouns, URLs, emails, handles, phone numbers, and Google Dork query syntax accurate in their original script/English."
        : "Write all human-readable narrative fields in crisp, objective, professional **English**. Preserve original Marathi/Devanagari channel names alongside English transliterations where relevant.";

    const synthesisPrompt = `Synthesize the following verified OSINT investigation evidence into a strictly factual structured JSON dossier.

LANGUAGE REQUIREMENT:
${langDirective}

STRICT GROUNDING & HONESTY RULES:
- ONLY include names, emails, phone numbers, social URLs, organizations, and claims that explicitly appear in the collected evidence below.
- DO NOT invent, guess, mask, or fabricate any private phone number or fake email address.
- Only use URLs that appear in the Verified Sources list or Screenshot Clues below. Leave URL fields as "" if unavailable.
- Assign honest confidence levels:
  - "high": Explicitly confirmed on official channel/website/verified press as owner/admin/founder/editor.
  - "medium": Strongly linked via matching brand/bio/handle/social accounts, but admin role is inferred rather than explicitly stated as WhatsApp admin.
  - "low": Partial/possible match or ambiguous name similarity requiring manual verification.
  - "unknown": No public admin identity disclosed.
- Build a clean, accurate \`evidenceGraph\` with 4 to 14 nodes connecting the channel ("channel") to discovered organizations ("organization"), candidate admins ("admin"), websites ("website"), social profiles ("social"), and public contacts ("contact"). Every edge source/target MUST match an existing node id.
- In \`privacyNotice\`, clearly note in plain language that WhatsApp Channels hide admins' private phone numbers by design, so this report contains exclusively publicly available open-source web information.
- In \`transparencyNote\`, briefly summarize how strong the evidence is and whether any similarly named unrelated channels exist.

TARGET:
- Input Query: "${channelQuery}"
- Primary Channel Name: "${primaryTarget}"

SCREENSHOT CLUES:
${cluesSummary}

PHASE 1 WEB DISCOVERY REPORT:
${discoveryData.text.slice(0, 8500)}

PHASE 2 DEEP CORRELATION REPORT:
${correlationText ? correlationText.slice(0, 8500) : "Not run (Standard Mode)."}

VERIFIED GROUNDED SOURCES:
${verifiedSourcesList || "None found."}`;

    const synthInteraction = await ai.interactions.create({
      model: MODEL,
      store: false,
      generation_config: { thinking_level: "medium" },
      input: synthesisPrompt,
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: {
          type: "object",
          properties: {
            executiveSummary: { type: "string" },
            channelProfile: {
              type: "object",
              properties: {
                name: { type: "string" },
                alternateNames: { type: "array", items: { type: "string" } },
                category: { type: "string" },
                language: { type: "string" },
                followers: { type: "string" },
                verified: { type: "boolean" },
                inviteLink: { type: "string" },
                description: { type: "string" },
                estimatedOrigin: { type: "string" },
              },
              required: [
                "name",
                "alternateNames",
                "category",
                "language",
                "followers",
                "verified",
                "inviteLink",
                "description",
                "estimatedOrigin",
              ],
            },
            adminCandidates: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  name: { type: "string" },
                  role: { type: "string" },
                  organization: { type: "string" },
                  confidence: {
                    type: "string",
                    enum: ["high", "medium", "low", "unknown"],
                  },
                  confidenceReason: { type: "string" },
                  location: { type: "string" },
                  publicEmail: { type: "string" },
                  publicPhone: { type: "string" },
                  publicProfiles: {
                    type: "array",
                    items: {
                      type: "object",
                      properties: {
                        platform: { type: "string" },
                        url: { type: "string" },
                        handle: { type: "string" },
                      },
                      required: ["platform", "url", "handle"],
                    },
                  },
                  supportingEvidence: {
                    type: "array",
                    items: { type: "string" },
                  },
                  sourceUrls: { type: "array", items: { type: "string" } },
                },
                required: [
                  "name",
                  "role",
                  "organization",
                  "confidence",
                  "confidenceReason",
                  "location",
                  "publicEmail",
                  "publicPhone",
                  "publicProfiles",
                  "supportingEvidence",
                  "sourceUrls",
                ],
              },
            },
            publicContacts: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  type: {
                    type: "string",
                    enum: ["email", "phone", "website", "address", "other"],
                  },
                  value: { type: "string" },
                  context: { type: "string" },
                  sourceUrl: { type: "string" },
                },
                required: ["type", "value", "context", "sourceUrl"],
              },
            },
            digitalFootprint: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  platform: { type: "string" },
                  title: { type: "string" },
                  handle: { type: "string" },
                  url: { type: "string" },
                  snippet: { type: "string" },
                  relevance: { type: "string" },
                },
                required: [
                  "platform",
                  "title",
                  "handle",
                  "url",
                  "snippet",
                  "relevance",
                ],
              },
            },
            organizationInfo: {
              type: "object",
              properties: {
                name: { type: "string" },
                type: { type: "string" },
                location: { type: "string" },
                founderOrOwner: { type: "string" },
                details: { type: "string" },
                officialWebsite: { type: "string" },
              },
              required: [
                "name",
                "type",
                "location",
                "founderOrOwner",
                "details",
                "officialWebsite",
              ],
            },
            evidenceTimeline: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  finding: { type: "string" },
                  category: {
                    type: "string",
                    enum: [
                      "identity",
                      "contact",
                      "social",
                      "press",
                      "domain",
                      "channel",
                    ],
                  },
                  sourceTitle: { type: "string" },
                  sourceUrl: { type: "string" },
                  confidence: {
                    type: "string",
                    enum: ["high", "medium", "low", "unknown"],
                  },
                },
                required: [
                  "finding",
                  "category",
                  "sourceTitle",
                  "sourceUrl",
                  "confidence",
                ],
              },
            },
            evidenceGraph: {
              type: "object",
              properties: {
                nodes: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: {
                      id: { type: "string" },
                      label: { type: "string" },
                      type: {
                        type: "string",
                        enum: [
                          "channel",
                          "admin",
                          "organization",
                          "website",
                          "social",
                          "contact",
                        ],
                      },
                      subtitle: { type: "string" },
                    },
                    required: ["id", "label", "type"],
                  },
                },
                edges: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: {
                      source: { type: "string" },
                      target: { type: "string" },
                      relation: { type: "string" },
                    },
                    required: ["source", "target", "relation"],
                  },
                },
              },
              required: ["nodes", "edges"],
            },
            nextInvestigationLeads: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  title: { type: "string" },
                  query: { type: "string" },
                  purpose: { type: "string" },
                },
                required: ["title", "query", "purpose"],
              },
            },
            privacyNotice: { type: "string" },
            transparencyNote: { type: "string" },
          },
          required: [
            "executiveSummary",
            "channelProfile",
            "adminCandidates",
            "publicContacts",
            "digitalFootprint",
            "organizationInfo",
            "evidenceTimeline",
            "evidenceGraph",
            "nextInvestigationLeads",
            "privacyNotice",
            "transparencyNote",
          ],
        },
      },
    });

    const parsedRaw = JSON.parse(
      synthInteraction.output_text?.trim() || "{}"
    ) as Record<string, unknown>;

    // Sanitize all URLs in the dossier strictly to http/https
    const sanitizeNodeGraph = (rawGraph: unknown) => {
      const g = rawGraph as {
        nodes?: Array<{
          id: string;
          label: string;
          type: string;
          subtitle?: string;
        }>;
        edges?: Array<{ source: string; target: string; relation: string }>;
      };
      const nodes = Array.isArray(g?.nodes)
        ? g.nodes.slice(0, 16).filter((n) => n && n.id && n.label)
        : [];
      const ids = new Set(nodes.map((n) => n.id));
      const edges = Array.isArray(g?.edges)
        ? g.edges.filter(
            (e) => e && ids.has(e.source) && ids.has(e.target) && e.source !== e.target
          )
        : [];
      return { nodes, edges };
    };

    const rawAdmins = Array.isArray(parsedRaw.adminCandidates)
      ? parsedRaw.adminCandidates
      : [];
    const targetNameNorm = cleanSearchTerm(primaryTarget || channelQuery).toLowerCase();
    const targetHandlesNorm = Array.isArray(extractedClues?.handles)
      ? (extractedClues.handles as unknown[]).map((h) =>
          String(h || "").toLowerCase().replace(/^@/, "")
        )
      : [];
    const targetInviteMatch = String(
      (parsedRaw.channelProfile as Record<string, unknown> | undefined)?.inviteLink ||
        extractedClues?.inviteLink ||
        ""
    ).match(/whatsapp\.com\/channel\/([A-Za-z0-9_-]+)/i);
    const targetInviteId = targetInviteMatch?.[1]?.toLowerCase() || "";

    const adminCandidates = rawAdmins.map((a: Record<string, unknown>) => {
      const profiles = Array.isArray(a.publicProfiles)
        ? a.publicProfiles.map((p: Record<string, unknown>) => ({
            platform: String(p.platform || ""),
            handle: String(p.handle || ""),
            url: safeUrl(p.url),
          }))
        : [];
      const srcUrls = Array.isArray(a.sourceUrls)
        ? a.sourceUrls.map((u) => safeUrl(u)).filter(Boolean)
        : [];
      const evidenceList = Array.isArray(a.supportingEvidence)
        ? a.supportingEvidence.map((e) => String(e || ""))
        : [];
      const combinedText = [
        a.name,
        a.role,
        a.organization,
        a.confidenceReason,
        a.publicEmail,
        a.publicPhone,
        a.location,
        ...evidenceList,
        ...profiles.map((p) => `${p.handle} ${p.url}`),
        ...srcUrls,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();

      const targetTokens = targetNameNorm.split(/\s+/).filter((t) => t.length >= 3);
      const tokenHits = targetTokens.filter((tok) => combinedText.includes(tok));
      const nameMatched =
        (targetNameNorm.length >= 3 && combinedText.includes(targetNameNorm)) ||
        tokenHits.length >= Math.max(1, Math.ceil(targetTokens.length * 0.5));
      const handleMatched =
        profiles.some((p) => p.handle.replace(/^@/, "").length >= 2) &&
        (targetHandlesNorm.some((h) => h && combinedText.includes(h)) ||
          (tokenHits.length > 0 &&
            profiles.some((p) =>
              tokenHits.some((t) => p.handle.toLowerCase().includes(t))
            )));
      const reciprocalMatched =
        (targetInviteId && combinedText.includes(targetInviteId)) ||
        (combinedText.includes("whatsapp.com/channel") && nameMatched);
      const bioContactMatched = Boolean(
        String(a.publicEmail || "").trim() ||
          String(a.publicPhone || "").trim() ||
          String(a.location || "").trim()
      );
      const corroborationMatched = srcUrls.length >= 2 || a.confidence === "high";

      const breakdown = [
        {
          key: "name",
          labelMr: "नाव व संस्थेची जुळणी",
          labelEn: "Name & Organization Match",
          points: nameMatched ? 25 : tokenHits.length > 0 ? 12 : 0,
          maxPoints: 25,
          matched: nameMatched,
          detail: nameMatched
            ? tokenHits.join(", ") || targetNameNorm
            : "-",
        },
        {
          key: "handle",
          labelMr: "समान @handle / ओळख",
          labelEn: "Shared @handle / Identity",
          points: handleMatched ? 25 : 0,
          maxPoints: 25,
          matched: handleMatched,
          detail: handleMatched ? profiles.map((p) => p.handle).filter(Boolean).join(", ") : "-",
        },
        {
          key: "reciprocal_link",
          labelMr: "WhatsApp चॅनेल परस्पर दुवा",
          labelEn: "Reciprocal WhatsApp Link",
          points: reciprocalMatched ? 25 : 0,
          maxPoints: 25,
          matched: reciprocalMatched,
          detail: reciprocalMatched ? "WhatsApp link cross-referenced" : "-",
        },
        {
          key: "bio_contact",
          labelMr: "सार्वजनिक संपर्क व स्थान",
          labelEn: "Public Contact / Location",
          points: bioContactMatched ? 15 : 0,
          maxPoints: 15,
          matched: bioContactMatched,
          detail:
            [a.publicEmail, a.publicPhone, a.location].filter(Boolean).join(" · ") ||
            "-",
        },
        {
          key: "corroboration",
          labelMr: "स्वतंत्र स्रोतांचा दुजोरा",
          labelEn: "Independent Source Corroboration",
          points: corroborationMatched ? 10 : srcUrls.length === 1 ? 5 : 0,
          maxPoints: 10,
          matched: corroborationMatched,
          detail: `${srcUrls.length} source URLs`,
        },
      ];
      const matchScore = breakdown.reduce((sum, s) => sum + s.points, 0);

      return {
        ...a,
        matchScore,
        matchBreakdown: breakdown,
        publicProfiles: profiles,
        sourceUrls: srcUrls,
      };
    });
    adminCandidates.sort((a, b) => (b.matchScore || 0) - (a.matchScore || 0));

    const rawContacts = Array.isArray(parsedRaw.publicContacts)
      ? parsedRaw.publicContacts
      : [];
    const publicContacts = rawContacts.map((c: Record<string, unknown>) => ({
      ...c,
      sourceUrl: safeUrl(c.sourceUrl),
    }));

    const rawFootprint = Array.isArray(parsedRaw.digitalFootprint)
      ? parsedRaw.digitalFootprint
      : [];
    const digitalFootprint = rawFootprint.map((f: Record<string, unknown>) => ({
      ...f,
      url: safeUrl(f.url),
    }));

    const rawTimeline = Array.isArray(parsedRaw.evidenceTimeline)
      ? parsedRaw.evidenceTimeline
      : [];
    const evidenceTimeline = rawTimeline.map((t: Record<string, unknown>) => ({
      ...t,
      sourceUrl: safeUrl(t.sourceUrl),
    }));

    const org = (parsedRaw.organizationInfo || {}) as Record<string, unknown>;
    const cp = (parsedRaw.channelProfile || {}) as Record<string, unknown>;

    const dossier = {
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
      language,
      depth,
      queryInput: channelQuery || primaryTarget,
      hadScreenshot: Boolean(screenshot),
      executiveSummary: String(parsedRaw.executiveSummary || ""),
      channelProfile: {
        ...cp,
        inviteLink: safeUrl(cp.inviteLink),
      },
      extractedClues,
      adminCandidates,
      publicContacts,
      digitalFootprint,
      organizationInfo: {
        ...org,
        officialWebsite: safeUrl(org.officialWebsite),
      },
      evidenceTimeline,
      evidenceGraph: sanitizeNodeGraph(parsedRaw.evidenceGraph),
      nextInvestigationLeads: Array.isArray(parsedRaw.nextInvestigationLeads)
        ? parsedRaw.nextInvestigationLeads
        : [],
      privacyNotice: String(parsedRaw.privacyNotice || ""),
      transparencyNote: String(parsedRaw.transparencyNote || ""),
      searchQueries: Array.from(allQueries),
      allSources: Array.from(allSourcesMap.values()),
      followUps: [],
      warnings,
    };

    emit({
      type: "stage",
      stage: "synthesize",
      status: "done",
      label:
        language === "mr"
          ? "तपासणी अहवाल तयार झाला"
          : "Intelligence Dossier Ready",
      detail:
        language === "mr"
          ? `${adminCandidates.length} संभाव्य संदर्भ · ${allSourcesMap.size} सार्वजनिक स्रोत`
          : `${adminCandidates.length} candidate leads · ${allSourcesMap.size} public sources`,
    });

    emit({ type: "complete", dossier });
  } catch (err) {
    const info = extractRawErrorInfo(err);
    console.error(
      `Research pipeline error (status=${info.statusCode ?? "unknown"}): ${truncateText(info.message, 220)}`
    );
    const parsed = parseApiError(err, language);
    emit({ type: "error", error: parsed.message });
  }
  })();
});

app.post("/api/followup", async (req, res) => {
  const body = req.body as Record<string, unknown> | undefined;
  const question = truncateText(body?.question, 500);
  const channelName = truncateText(body?.channelName, 160);
  const contextSummary = truncateText(body?.contextSummary, 3000);
  const language: "mr" | "en" = body?.language === "mr" ? "mr" : "en";

  if (!question) {
    res.status(400).json({
      error:
        language === "mr"
          ? "कृपया पुढील प्रश्न लिहा."
          : "Please enter a follow-up question.",
    });
    return;
  }

  if (!process.env.GEMINI_API_KEY) {
    res.status(500).json({
      error:
        language === "mr"
          ? "सर्व्हरवर GEMINI_API_KEY उपलब्ध नाही."
          : "GEMINI_API_KEY is not configured on the server.",
    });
    return;
  }

  try {
    const langHint =
      language === "mr"
        ? "Respond in clear, professional Marathi (Devanagari). Keep names, URLs, emails, and handles exact."
        : "Respond in crisp, objective English.";

    const questionUrls = extractUrlsFromText(question);
    let interaction;
    let extraSources: SourceItem[] = [];

    if (Date.now() >= googleSearchCooldownUntil) {
      try {
        interaction = await Promise.race([
          ai.interactions.create({
            model: MODEL,
            store: false,
            tools: [{ type: "google_search" }],
            generation_config: { thinking_level: "medium" },
            input: `You are continuing an OSINT web investigation for the WhatsApp Channel "${channelName}".

Existing investigation context:
${contextSummary}

User's follow-up investigation question:
"${question}"

Search the web thoroughly to answer using strictly verified, publicly available information. Never fabricate private phone numbers, emails, or identities. Cite the source websites clearly in your explanation.
${langHint}`,
          }),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error("google_search_timeout")), 10000)
          ),
        ]);
      } catch (searchErr) {
        if (isQuotaError(searchErr)) {
          googleSearchCooldownUntil = Date.now() + 5 * 60 * 1000;
        }
      }
    }

    if (!interaction) {
      const openData = await runOpenWebOSINT(`${channelName} ${question}`, [channelName]);
      extraSources = openData.sources.slice(0, 8);
      interaction = await callWithRetry(() =>
        ai.interactions.create({
          model: MODEL,
          store: false,
          ...(questionUrls.length > 0 ? { tools: [{ type: "url_context" }] } : {}),
          generation_config: { thinking_level: "medium" },
          input: `You are continuing an OSINT investigation for the WhatsApp Channel "${channelName}".

Existing investigation context:
${contextSummary}

Live Public Web Findings (Google News, Wikipedia, DuckDuckGo, Wikidata, YouTube):
${openData.summaryText.slice(0, 5000)}

${questionUrls.length > 0 ? `Also inspect these URLs directly: ${questionUrls.join(", ")}` : ""}

User's follow-up investigation question:
"${question}"

Answer strictly based on verified, publicly available evidence above. Never fabricate private phone numbers, emails, or identities. Mention the exact source URLs/sites supporting each claim.
${langHint}`,
        })
      );
    }

    const data = extractQueriesAndSources(interaction, "followup");
    const mergedMap = new Map<string, SourceItem>();
    for (const s of [...data.sources, ...extraSources]) {
      if (s.url && !mergedMap.has(s.url)) mergedMap.set(s.url, s);
    }

    res.json({
      id: crypto.randomUUID(),
      question,
      answer:
        data.text.trim() ||
        (language === "mr"
          ? "या प्रश्नासाठी सार्वजनिक वेबवर कोणतीही खात्रीशीर माहिती सापडली नाही."
          : "No verified public information was found on the web for this follow-up question."),
      sources: Array.from(mergedMap.values()),
      createdAt: new Date().toISOString(),
    });
  } catch (err) {
    const info = extractRawErrorInfo(err);
    console.error(
      `Follow-up error (status=${info.statusCode ?? "unknown"}): ${truncateText(info.message, 220)}`
    );
    const parsed = parseApiError(err, language);
    res.status(parsed.status).json({ error: parsed.message });
  }
});

// ------------------------------------------------------------------
// YouTube Public About Metadata Inspector + Manual Paste Analyzer
// ------------------------------------------------------------------
function normalizeYouTubeUrl(rawInput: string): {
  channelUrl: string;
  aboutUrl: string;
  handle: string;
} | null {
  const input = rawInput.trim();
  if (!input) return null;

  // Bare @handle
  if (/^@[A-Za-z0-9_.-]{2,60}$/.test(input)) {
    const h = input;
    return {
      channelUrl: `https://www.youtube.com/${h}`,
      aboutUrl: `https://www.youtube.com/${h}/about`,
      handle: h,
    };
  }

  // Full YouTube URL only (strict host allowlist to block SSRF)
  let parsed: URL;
  try {
    parsed = new URL(input.startsWith("http") ? input : `https://${input}`);
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host !== "youtube.com" &&
    host !== "www.youtube.com" &&
    host !== "m.youtube.com"
  ) {
    return null;
  }
  const cleanedPath = parsed.pathname
    .replace(/\/(about|videos|shorts|streams|community|playlists|channels)\/?$/i, "")
    .replace(/\/+$/, "");
  if (!cleanedPath || cleanedPath === "/") return null;
  const handleMatch = cleanedPath.match(/^\/(@[A-Za-z0-9_.-]+)/);
  return {
    channelUrl: `https://www.youtube.com${cleanedPath}`,
    aboutUrl: `https://www.youtube.com${cleanedPath}/about`,
    handle: handleMatch?.[1] || "",
  };
}

function extractRegexUnique(text: string, regex: RegExp, limit = 20): string[] {
  const set = new Set<string>();
  for (const m of text.matchAll(regex)) {
    const val = (m[0] || "").trim().replace(/[.,;)>\]"']+$/, "");
    if (val) set.add(val);
    if (set.size >= limit) break;
  }
  return Array.from(set);
}

function decodeYouTubeRedirectUrls(htmlOrText: string): string[] {
  const urls = new Set<string>();
  for (const m of htmlOrText.matchAll(/https?:\/\/(?:www\.)?youtube\.com\/redirect\?[^"'\\\s<>]+/gi)) {
    try {
      const u = new URL(m[0].replace(/\\u0026/g, "&"));
      const q = u.searchParams.get("q");
      const safe = safeUrl(q);
      if (safe) urls.add(safe);
    } catch {
      // ignore malformed
    }
  }
  for (const raw of extractUrlsFromText(htmlOrText)) {
    const lower = raw.toLowerCase();
    if (
      !lower.includes("youtube.com/redirect") &&
      !lower.includes("ytimg.com") &&
      !lower.includes("googlevideo.com") &&
      !lower.includes("gstatic.com") &&
      !lower.includes("googleusercontent.com") &&
      !lower.includes("googleapis.com") &&
      !lower.includes("w3.org") &&
      !lower.includes("schema.org")
    ) {
      urls.add(raw);
    }
  }
  return Array.from(urls).slice(0, 25);
}

function computeYouTubeMatch(params: {
  targetName: string;
  targetHandles: string[];
  targetInviteLink: string;
  targetDescription: string;
  ytTitle: string;
  ytHandle: string;
  ytDescription: string;
  externalLinks: string[];
  extractedEmails: string[];
  whatsappLinks: string[];
  country: string;
}) {
  const tName = cleanSearchTerm(params.targetName).toLowerCase();
  const tTokens = tName.split(/\s+/).filter((t) => t.length >= 3);
  const ytHaystack = [
    params.ytTitle,
    params.ytHandle,
    params.ytDescription,
    ...params.externalLinks,
    ...params.extractedEmails,
    ...params.whatsappLinks,
  ]
    .join(" ")
    .toLowerCase();

  const tokenHits = tTokens.filter((tok) => ytHaystack.includes(tok));
  const fullExact = tName.length >= 3 && params.ytTitle.toLowerCase().includes(tName);
  const namePoints = fullExact
    ? 25
    : tTokens.length > 0 && tokenHits.length === tTokens.length
      ? 22
      : tokenHits.length > 0
        ? Math.min(18, Math.round((tokenHits.length / Math.max(1, tTokens.length)) * 20))
        : 0;

  const cleanYtHandle = params.ytHandle.toLowerCase().replace(/^@/, "");
  const normTargetHandles = params.targetHandles
    .map((h) => h.toLowerCase().replace(/^@/, ""))
    .filter((h) => h.length >= 2);
  const handleExact = Boolean(
    cleanYtHandle && normTargetHandles.some((th) => th === cleanYtHandle)
  );
  const handleTokenMatch = Boolean(
    cleanYtHandle && tTokens.some((tok) => cleanYtHandle.includes(tok))
  );
  const handlePoints = handleExact ? 25 : handleTokenMatch ? 15 : 0;

  const inviteId = params.targetInviteLink
    .match(/whatsapp\.com\/channel\/([A-Za-z0-9_-]+)/i)?.[1]
    ?.toLowerCase();
  const hasExactWaInvite = Boolean(
    inviteId &&
      params.whatsappLinks.some((l) => l.toLowerCase().includes(inviteId))
  );
  const hasAnyWaLink = params.whatsappLinks.length > 0;
  const reciprocalPoints = hasExactWaInvite ? 25 : hasAnyWaLink ? 15 : 0;

  const hasBioOverlap =
    params.extractedEmails.length > 0 ||
    params.externalLinks.length > 0 ||
    Boolean(params.country);
  const bioPoints =
    (params.extractedEmails.length > 0 ? 7 : 0) +
    (params.externalLinks.length > 0 ? 5 : 0) +
    (params.country ? 3 : 0);

  const hasCorroboration =
    params.externalLinks.some(
      (l) =>
        !l.toLowerCase().includes("youtube.com") &&
        (l.toLowerCase().includes("instagram.com") ||
          l.toLowerCase().includes("facebook.com") ||
          l.toLowerCase().includes("t.me") ||
          tTokens.some((tok) => l.toLowerCase().includes(tok)))
    );
  const corrPoints = hasCorroboration ? 10 : 0;

  const breakdown = [
    {
      key: "name",
      labelMr: "नाव व शब्दांची समानता",
      labelEn: "Channel Name Similarity",
      points: namePoints,
      maxPoints: 25,
      matched: namePoints >= 15,
      detail: fullExact
        ? params.ytTitle
        : tokenHits.length > 0
          ? tokenHits.join(", ")
          : "-",
    },
    {
      key: "handle",
      labelMr: "समान @handle जुळणी",
      labelEn: "Shared @handle Match",
      points: handlePoints,
      maxPoints: 25,
      matched: handlePoints >= 15,
      detail: params.ytHandle || "-",
    },
    {
      key: "reciprocal_link",
      labelMr: "WhatsApp चॅनेल परस्पर लिंक",
      labelEn: "Reciprocal WhatsApp Link",
      points: reciprocalPoints,
      maxPoints: 25,
      matched: reciprocalPoints > 0,
      detail: hasExactWaInvite
        ? "Exact invite link matched"
        : hasAnyWaLink
          ? `${params.whatsappLinks.length} WhatsApp link(s) found`
          : "-",
    },
    {
      key: "bio_contact",
      labelMr: "ईमेल, बाह्य लिंक्स व देश",
      labelEn: "Emails, External Links & Country",
      points: Math.min(15, bioPoints),
      maxPoints: 15,
      matched: hasBioOverlap,
      detail: `${params.extractedEmails.length} email · ${params.externalLinks.length} links${params.country ? ` · ${params.country}` : ""}`,
    },
    {
      key: "corroboration",
      labelMr: "समान डोमेन / सोशल दुवे",
      labelEn: "Linked Domain / Social Proof",
      points: corrPoints,
      maxPoints: 10,
      matched: hasCorroboration,
      detail: hasCorroboration ? "Cross-platform links detected" : "-",
    },
  ];
  const matchScore = Math.min(
    100,
    breakdown.reduce((sum, s) => sum + s.points, 0)
  );
  return { matchScore, matchBreakdown: breakdown };
}

app.post("/api/youtube-inspect", async (req, res) => {
  const body = req.body as Record<string, unknown> | undefined;
  const rawChannel = truncateText(body?.channelUrlOrHandle, 300);
  const manualPasteText = truncateText(body?.manualPasteText, 12000);
  const targetChannelName = truncateText(body?.targetChannelName, 200);
  const targetInviteLink = safeUrl(body?.targetInviteLink);
  const targetDescription = truncateText(body?.targetDescription, 800);
  const targetHandles = Array.isArray(body?.targetHandles)
    ? body.targetHandles.map((h) => truncateText(h, 80)).filter(Boolean)
    : [];
  const language: "mr" | "en" = body?.language === "mr" ? "mr" : "en";

  const normalized = normalizeYouTubeUrl(rawChannel);
  if (!normalized && !manualPasteText) {
    res.status(400).json({
      error:
        language === "mr"
          ? "कृपया वैध YouTube चॅनेल लिंक (youtube.com/@...) किंवा @handle द्या, किंवा About विभागातील मजकूर पेस्ट करा."
          : "Please enter a valid YouTube channel URL (youtube.com/@...) or @handle, or paste text from the About section.",
    });
    return;
  }

  let title = "";
  let description = "";
  let subscribers = "";
  let country = "";
  let joined = "";
  let fetchedLinks: string[] = [];
  let fetchedSucceeded = false;

  if (normalized) {
    try {
      const resp = await fetch(normalized.aboutUrl, {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0 Safari/537.36",
          "Accept-Language": "en-US,en;q=0.9,mr;q=0.8",
        },
        signal: AbortSignal.timeout(8000),
      });
      if (resp.ok) {
        const html = await resp.text();
        fetchedSucceeded = true;

        const ogTitle = decodeXmlEntities(
          html.match(/<meta\s+property="og:title"\s+content="([^"]+)"/i)?.[1] ||
            html.match(/<title>([^<]+)<\/title>/i)?.[1] ||
            ""
        ).replace(/\s*-\s*YouTube$/i, "");
        title = truncateText(ogTitle, 140);

        const descMatch =
          html.match(/"description"\s*:\s*"((?:\\.|[^"\\]){0,2000})"/)?.[1] ||
          html.match(/<meta\s+name="description"\s+content="([^"]+)"/i)?.[1] ||
          "";
        if (descMatch) {
          description = truncateText(
            descMatch
              .replace(/\\n/g, "\n")
              .replace(/\\"/g, '"')
              .replace(/\\\\/g, "\\"),
            1500
          );
        }

        const subMatch = html.match(
          /"subscriberCountText"\s*:\s*"([^"]{1,60})"/i
        )?.[1];
        if (subMatch) subscribers = truncateText(subMatch, 60);

        const countryMatch = html.match(/"country"\s*:\s*"([^"]{2,60})"/)?.[1];
        if (countryMatch) country = truncateText(countryMatch, 60);

        const joinedMatch = html.match(/Joined\s+[A-Z][a-z]{2,8}\s+\d{1,2},\s+\d{4}/);
        if (joinedMatch) joined = joinedMatch[0];

        // Extract public redirect external links exposed on YouTube About
        const redirectMatches = decodeYouTubeRedirectUrls(html).filter(
          (u) =>
            !u.toLowerCase().includes("youtube.com") &&
            !u.toLowerCase().includes("google.com/intl") &&
            !u.toLowerCase().includes("policies.google.com") &&
            !u.toLowerCase().includes("support.google.com") &&
            !u.toLowerCase().includes("accounts.google.com")
        );
        fetchedLinks = redirectMatches;
      }
    } catch {
      fetchedSucceeded = false;
    }
  }

  // Parse pasted About text (from user's manual browser inspection after CAPTCHA!)
  const combinedSourceText = [description, manualPasteText].filter(Boolean).join("\n");
  const emailRegex = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
  const phoneRegex = /(?:\+?\d{1,3}[\s.-]?)?(?:\(?\d{2,5}\)?[\s.-]?)?\d{3,5}[\s.-]?\d{4,6}/g;

  const extractedEmails = extractRegexUnique(combinedSourceText, emailRegex, 15).filter(
    (e) => !e.toLowerCase().includes("example.com") && !e.toLowerCase().endsWith(".png")
  );
  const extractedPhones = extractRegexUnique(
    manualPasteText || description,
    phoneRegex,
    10
  ).filter((p) => p.replace(/\D/g, "").length >= 10 && p.replace(/\D/g, "").length <= 13);

  const manualUrls = manualPasteText ? decodeYouTubeRedirectUrls(manualPasteText) : [];
  const allExternalLinks = Array.from(new Set([...manualUrls, ...fetchedLinks])).slice(0, 25);

  const whatsappLinks = allExternalLinks.filter(
    (u) =>
      u.toLowerCase().includes("whatsapp.com/channel") ||
      u.toLowerCase().includes("chat.whatsapp.com") ||
      u.toLowerCase().includes("wa.me/")
  );
  const socialLinks = allExternalLinks.filter((u) => {
    const l = u.toLowerCase();
    return (
      l.includes("instagram.com") ||
      l.includes("facebook.com") ||
      l.includes("fb.com") ||
      l.includes("t.me/") ||
      l.includes("telegram.me") ||
      l.includes("x.com/") ||
      l.includes("twitter.com/") ||
      l.includes("linkedin.com/")
    );
  });

  if (!country && manualPasteText) {
    const indiaMatch = manualPasteText.match(/\b(India|Maharashtra|Pune|Mumbai|Nagpur|Nashik|Thane|भारत)\b/i);
    if (indiaMatch) country = indiaMatch[1];
  }

  const { matchScore, matchBreakdown } = computeYouTubeMatch({
    targetName: targetChannelName,
    targetHandles,
    targetInviteLink,
    targetDescription,
    ytTitle: title || normalized?.handle || "",
    ytHandle: normalized?.handle || "",
    ytDescription: combinedSourceText,
    externalLinks: allExternalLinks,
    extractedEmails,
    whatsappLinks,
    country,
  });

  const source =
    fetchedSucceeded && manualPasteText
      ? "combined"
      : manualPasteText
        ? "manual_paste"
        : "public_fetch";

  const note =
    language === "mr"
      ? fetchedSucceeded && !manualPasteText
        ? "सार्वजनिक YouTube About पृष्ठ तपासले. व्यवसायिक ईमेल YouTube ने मानवी पडताळणी (CAPTCHA) मागे ठेवला असल्याने, वरील 'About पृष्ठ उघडा' बटणावरून पाहून मजकूर खाली पेस्ट केल्यास अचूकता आणखी वाढेल."
        : manualPasteText
          ? "तुम्ही पेस्ट केलेल्या About मजकुरातील ईमेल, फोन, WhatsApp लिंक व सोशल दुवे यशस्वीपणे विश्लेषित केले आहेत."
          : "YouTube ने स्वयंचलित वाचन मर्यादित केले. कृपया 'About पृष्ठ उघडा' वर क्लिक करून माहिती कॉपी करा व खाली पेस्ट करा."
      : fetchedSucceeded && !manualPasteText
        ? "Fetched public YouTube About metadata. Business emails sit behind Google's human CAPTCHA — click 'Open About Page', verify manually, and paste the text below to boost match accuracy."
        : manualPasteText
          ? "Analyzed your pasted About text and extracted emails, public phones, WhatsApp links, and social profiles."
          : "YouTube limited automated metadata fetching. Open the About page in your browser, copy the details, and paste them below.";

  res.json({
    channelUrl: normalized?.channelUrl || "",
    aboutUrl: normalized?.aboutUrl || "",
    title: title || normalized?.handle || "YouTube Channel",
    handle: normalized?.handle || "",
    description: description.slice(0, 1000),
    subscribers,
    country,
    joined,
    externalLinks: allExternalLinks,
    extractedEmails,
    extractedPhones,
    whatsappLinks,
    socialLinks,
    matchScore,
    matchBreakdown,
    source,
    inspectedAt: new Date().toISOString(),
    note,
  });
});

// ------------------------------------------------------------------
// Domain Public RDAP & SSL Certificate Transparency (crt.sh) Lookup
// ------------------------------------------------------------------
function normalizePublicDomain(rawInput: string): string | null {
  const input = rawInput.trim().toLowerCase();
  if (!input) return null;
  let host = input;
  if (input.includes("://")) {
    try {
      host = new URL(input).hostname.toLowerCase();
    } catch {
      return null;
    }
  } else {
    host = input.split("/")[0].split(":")[0];
  }
  host = host.replace(/^www\./, "");

  // Reject IP addresses, localhost, internal TLDs (SSRF prevention)
  if (
    /^[\d.]+$/.test(host) ||
    host.includes(":") ||
    host === "localhost" ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".localhost")
  ) {
    return null;
  }
  if (
    !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(
      host
    )
  ) {
    return null;
  }
  return host;
}

app.post("/api/domain-intel", async (req, res) => {
  const body = req.body as Record<string, unknown> | undefined;
  const domain = normalizePublicDomain(truncateText(body?.domain, 200));
  const language: "mr" | "en" = body?.language === "mr" ? "mr" : "en";

  if (!domain) {
    res.status(400).json({
      error:
        language === "mr"
          ? "कृपया वैध सार्वजनिक डोमेन नाव किंवा वेबसाइट लिंक द्या (उदा. lokmat.com)."
          : "Please enter a valid public domain name or website URL (e.g. lokmat.com).",
    });
    return;
  }

  let registrar = "";
  let createdDate = "";
  let expiryDate = "";
  let updatedDate = "";
  let status: string[] = [];
  let nameservers: string[] = [];
  let registrantOrg = "";
  let subdomains: string[] = [];

  // Pick authoritative public RDAP server by TLD (avoids Cloudflare challenges on rdap.org)
  const tld = domain.split(".").pop()?.toLowerCase() || "";
  const rdapCandidates: string[] = [];
  if (tld === "com") rdapCandidates.push(`https://rdap.verisign.com/com/v1/domain/${encodeURIComponent(domain)}`);
  else if (tld === "net") rdapCandidates.push(`https://rdap.verisign.com/net/v1/domain/${encodeURIComponent(domain)}`);
  else if (tld === "org") rdapCandidates.push(`https://rdap.publicinterestregistry.org/rdap/domain/${encodeURIComponent(domain)}`);
  else if (tld === "in") rdapCandidates.push(`https://rdap.nixiregistry.in/rdap/domain/${encodeURIComponent(domain)}`);
  else if (["info", "news", "media", "live", "today"].includes(tld)) {
    rdapCandidates.push(`https://rdap.identitydigital.services/rdap/domain/${encodeURIComponent(domain)}`);
  }
  rdapCandidates.push(`https://rdap.org/domain/${encodeURIComponent(domain)}`);

  const fetchRdap = async () => {
    for (const url of rdapCandidates) {
      try {
        const resp = await fetch(url, {
          headers: { Accept: "application/rdap+json, application/json" },
          signal: AbortSignal.timeout(7000),
        });
        if (resp.ok && (resp.headers.get("content-type") || "").includes("json")) {
          return await resp.json();
        }
      } catch {
        // try next RDAP endpoint
      }
    }
    return null;
  };

  // Parallel public RDAP + Google DoH NS + Certspotter CT + HackerTarget hostsearch + crt.sh
  const [rdapRes, nsRes, certspotterRes, htRes, crtRes] = await Promise.allSettled([
    fetchRdap(),
    fetch(`https://dns.google/resolve?name=${encodeURIComponent(domain)}&type=NS`, {
      signal: AbortSignal.timeout(5000),
    }),
    fetch(
      `https://api.certspotter.com/v1/issuances?domain=${encodeURIComponent(domain)}&include_subdomains=true&expand=dns_names`,
      {
        headers: { "User-Agent": "ShodhakOSINTResearch/1.0" },
        signal: AbortSignal.timeout(6500),
      }
    ),
    fetch(
      `https://api.hackertarget.com/hostsearch/?q=${encodeURIComponent(domain)}`,
      {
        headers: { "User-Agent": "ShodhakOSINTResearch/1.0" },
        signal: AbortSignal.timeout(6500),
      }
    ),
    fetch(
      `https://crt.sh/?q=${encodeURIComponent(`%.${domain}`)}&output=json`,
      {
        headers: { "User-Agent": "ShodhakOSINTResearch/1.0" },
        signal: AbortSignal.timeout(6500),
      }
    ),
  ]);

  if (rdapRes.status === "fulfilled" && rdapRes.value) {
    try {
      const rdap = rdapRes.value as {
        status?: string[];
        nameservers?: Array<{ ldhName?: string }>;
        events?: Array<{ eventAction?: string; eventDate?: string }>;
        entities?: Array<{
          roles?: string[];
          vcardArray?: unknown[];
        }>;
      };
      status = Array.isArray(rdap.status) ? rdap.status.slice(0, 6) : [];
      nameservers = Array.isArray(rdap.nameservers)
        ? rdap.nameservers
            .map((ns) => String(ns?.ldhName || "").toLowerCase().replace(/\.$/, ""))
            .filter(Boolean)
            .slice(0, 6)
        : [];
      for (const ev of rdap.events || []) {
        if (ev.eventAction === "registration" && ev.eventDate) {
          createdDate = ev.eventDate.slice(0, 10);
        } else if (ev.eventAction === "expiration" && ev.eventDate) {
          expiryDate = ev.eventDate.slice(0, 10);
        } else if (ev.eventAction === "last changed" && ev.eventDate) {
          updatedDate = ev.eventDate.slice(0, 10);
        }
      }
      for (const ent of rdap.entities || []) {
        const roles = Array.isArray(ent.roles) ? ent.roles : [];
        const vcard = Array.isArray(ent.vcardArray?.[1])
          ? (ent.vcardArray[1] as Array<unknown[]>)
          : [];
        const fnRow = vcard.find((row) => row?.[0] === "fn");
        const orgRow = vcard.find((row) => row?.[0] === "org");
        const label = String(orgRow?.[3] || fnRow?.[3] || "").trim();
        if (roles.includes("registrar") && label && !registrar) {
          registrar = truncateText(label, 120);
        }
        if (roles.includes("registrant") && label && !registrantOrg) {
          registrantOrg = truncateText(label, 120);
        }
      }
    } catch {
      // ignore RDAP parse issue
    }
  }

  // Fallback NS records via Google DoH if RDAP omitted them
  if (nameservers.length === 0 && nsRes.status === "fulfilled" && nsRes.value.ok) {
    try {
      const dnsData = (await nsRes.value.json()) as {
        Answer?: Array<{ data?: string }>;
      };
      nameservers = (dnsData.Answer || [])
        .map((a) => String(a?.data || "").toLowerCase().replace(/\.$/, ""))
        .filter(Boolean)
        .slice(0, 6);
    } catch {
      // ignore DoH parse issue
    }
  }

  const subSet = new Set<string>();
  const addSub = (raw: string) => {
    const clean = raw.trim().toLowerCase().replace(/^\*\./, "");
    if (clean.endsWith(`.${domain}`) && clean !== domain && /^[a-z0-9.-]+$/.test(clean)) {
      subSet.add(clean);
    }
  };

  if (certspotterRes.status === "fulfilled" && certspotterRes.value.ok) {
    try {
      const certs = (await certspotterRes.value.json()) as Array<{
        dns_names?: string[];
      }>;
      for (const c of Array.isArray(certs) ? certs.slice(0, 200) : []) {
        for (const n of c?.dns_names || []) {
          addSub(String(n));
          if (subSet.size >= 25) break;
        }
        if (subSet.size >= 25) break;
      }
    } catch {
      // ignore certspotter parse issue
    }
  }

  if (htRes.status === "fulfilled" && htRes.value.ok) {
    try {
      const text = await htRes.value.text();
      if (!/error|API count exceeded/i.test(text)) {
        for (const line of text.split(/\r?\n/)) {
          const host = line.split(",")[0];
          if (host) addSub(host);
          if (subSet.size >= 25) break;
        }
      }
    } catch {
      // ignore hostsearch parse issue
    }
  }

  if (subSet.size < 25 && crtRes.status === "fulfilled" && crtRes.value.ok) {
    try {
      const certs = (await crtRes.value.json()) as Array<{
        name_value?: string;
      }>;
      for (const c of Array.isArray(certs) ? certs.slice(0, 300) : []) {
        const rawNames = String(c?.name_value || "").split("\n");
        for (const n of rawNames) {
          addSub(n);
          if (subSet.size >= 25) break;
        }
        if (subSet.size >= 25) break;
      }
    } catch {
      // ignore crt.sh parse issue
    }
  }

  subdomains = Array.from(subSet).sort().slice(0, 25);

  const complianceLinks = [
    { label: "About Us", url: `https://${domain}/about` },
    { label: "Contact Us", url: `https://${domain}/contact` },
    { label: "Privacy Policy", url: `https://${domain}/privacy-policy` },
    { label: "Grievance / Legal", url: `https://${domain}/grievance` },
  ];

  const note =
    language === "mr"
      ? "RDAP ही अधिकृत सार्वजनिक डोमेन नोंदणी प्रणाली आहे आणि crt.sh सार्वजनिक SSL प्रमाणपत्रांवरून सबडोमेन्स दर्शवते. खाजगी मालकाचे नाव बहुतांश वेळा गोपनीयता धोरणामुळे (GDPR/Privacy) लपवलेले असते; अशावेळी 'Grievance / Contact Us' पृष्ठ तपासा."
      : "RDAP is the official public domain registry protocol and crt.sh lists subdomains from public SSL Certificate Transparency logs. Registrant names are often redacted by domain privacy; check the Contact / Grievance Officer links for publisher disclosures.";

  res.json({
    domain,
    registrar,
    createdDate,
    expiryDate,
    updatedDate,
    status,
    nameservers,
    registrantOrg,
    subdomains,
    complianceLinks,
    inspectedAt: new Date().toISOString(),
    note,
  });
});

async function startServer() {
  if (!isProduction) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, "dist");
    app.use(express.static(distDir));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
