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
  const language: "mr" | "en" = body?.language === "en" ? "en" : "mr";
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

    try {
      const discoverInteraction = await callWithRetry(() =>
        ai.interactions.create({
          model: MODEL,
          store: false,
          tools: [{ type: "google_search" }],
          generation_config: { thinking_level: "medium" },
          input: discoveryPrompt,
        })
      );

      discoveryData = extractQueriesAndSources(discoverInteraction, "discover");
      registerFindings(discoveryData.queries, discoveryData.sources);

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
            ? `${discoveryData.queries.length} शोध क्वेरी · ${discoveryData.sources.length} सार्वजनिक स्रोत`
            : `${discoveryData.queries.length} search queries · ${discoveryData.sources.length} public sources`,
        queries: discoveryData.queries,
        sourcesFound: discoveryData.sources.length,
      });
    } catch (searchErr) {
      const errInfo = extractRawErrorInfo(searchErr);
      console.error(
        `Stage 2 google_search failed (status=${errInfo.statusCode ?? "unknown"}): ${truncateText(errInfo.message, 180)}`
      );

      if (isQuotaError(searchErr) && (screenshot || explicitUrls.length > 0)) {
        searchQuotaLimited = true;
        const warnMsg =
          language === "mr"
            ? "सध्याच्या API की वर Google Search कोटा मर्यादा (429) पूर्ण झाल्यामुळे थेट वेब सर्च उपलब्ध नाही. त्यामुळे हा अहवाल तुमच्या स्क्रीनशॉटमधील संकेत आणि दिलेल्या लिंकच्या प्रत्यक्ष पृष्ठ तपासणीवर आधारित आहे. संपूर्ण वेब शोधासाठी Settings > Secrets मध्ये बिलिंग-सक्षम API की निवडा."
            : "Google Search grounding hit its quota limit (429) on the current API key. This report uses verified clues from your screenshot and direct URL inspection instead. Select a billing-enabled API key in Settings > Secrets for full live web search.";
        warnings.push(warnMsg);
        emit({ type: "warning", warning: warnMsg });
        emit({
          type: "stage",
          stage: "discover",
          status: "skipped",
          label:
            language === "mr"
              ? "टप्पा २: Google Search कोटा मर्यादा (429)"
              : "Stage 2: Google Search Quota Reached (429)",
          detail:
            language === "mr"
              ? "उपलब्ध स्क्रीनशॉट संकेत व थेट लिंक तपासणीकडे पुढे जात आहे."
              : "Continuing with extracted screenshot clues and direct URL inspection.",
        });
      } else {
        throw searchErr;
      }
    }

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
    const adminCandidates = rawAdmins.map((a: Record<string, unknown>) => ({
      ...a,
      publicProfiles: Array.isArray(a.publicProfiles)
        ? a.publicProfiles.map((p: Record<string, unknown>) => ({
            platform: String(p.platform || ""),
            handle: String(p.handle || ""),
            url: safeUrl(p.url),
          }))
        : [],
      sourceUrls: Array.isArray(a.sourceUrls)
        ? a.sourceUrls.map((u) => safeUrl(u)).filter(Boolean)
        : [],
    }));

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
  const language: "mr" | "en" = body?.language === "en" ? "en" : "mr";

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

    try {
      interaction = await callWithRetry(() =>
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
        })
      );
    } catch (searchErr) {
      if (isQuotaError(searchErr) && questionUrls.length > 0) {
        interaction = await callWithRetry(() =>
          ai.interactions.create({
            model: MODEL,
            store: false,
            tools: [{ type: "url_context" }],
            generation_config: { thinking_level: "medium" },
            input: `Inspect the provided URLs (${questionUrls.join(", ")}) to answer this follow-up OSINT question for "${channelName}": "${question}".
Context: ${contextSummary}
Stay strictly factual and grounded. ${langHint}`,
          })
        );
      } else {
        throw searchErr;
      }
    }

    const data = extractQueriesAndSources(interaction, "followup");
    res.json({
      id: crypto.randomUUID(),
      question,
      answer:
        data.text.trim() ||
        (language === "mr"
          ? "या प्रश्नासाठी सार्वजनिक वेबवर कोणतीही खात्रीशीर माहिती सापडली नाही."
          : "No verified public information was found on the web for this follow-up question."),
      sources: data.sources,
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
