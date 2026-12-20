import { useEffect, useRef, useState } from 'react';
import { Menu } from 'lucide-react';
import type {
  ExtractedClues,
  FollowUpEntry,
  GroundedSource,
  Language,
  ProgressStage,
  ResearchDepth,
  ResearchDossier,
  ResearchSSEEvent,
} from './types/research';
import { COPY, LIMIT_POINTS, METHOD_STEPS } from './utils/i18n';
import { ResearchForm } from './components/ResearchForm';
import { LiveProgress } from './components/LiveProgress';
import { DossierView } from './components/DossierView';
import { HistorySidebar } from './components/HistorySidebar';

const STORAGE_KEY = 'shodhak_history_v1';

type ViewMode = 'investigate' | 'method' | 'limits';

function createInitialStages(language: Language): ProgressStage[] {
  if (language === 'mr') {
    return [
      {
        key: 'extract',
        status: 'pending',
        label: 'टप्पा १: स्क्रीनशॉटचे सूक्ष्म विश्लेषण',
        detail: '',
      },
      {
        key: 'discover',
        status: 'pending',
        label: 'टप्पा २: संपूर्ण वेब व सोशल मीडिया शोध',
        detail: '',
      },
      {
        key: 'correlate',
        status: 'pending',
        label: 'टप्पा ३: सखोल परस्पर-पडताळणी व पृष्ठ तपासणी',
        detail: '',
      },
      {
        key: 'synthesize',
        status: 'pending',
        label: 'टप्पा ४: सविस्तर तपासणी अहवाल तयार करत आहे',
        detail: '',
      },
    ];
  }
  return [
    {
      key: 'extract',
      status: 'pending',
      label: 'Stage 1: Visual Screenshot Analysis',
      detail: '',
    },
    {
      key: 'discover',
      status: 'pending',
      label: 'Stage 2: Broad Web & Social Discovery',
      detail: '',
    },
    {
      key: 'correlate',
      status: 'pending',
      label: 'Stage 3: Deep Entity Correlation & Page Inspection',
      detail: '',
    },
    {
      key: 'synthesize',
      status: 'pending',
      label: 'Stage 4: Compiling Structured Intelligence Dossier',
      detail: '',
    },
  ];
}

function loadHistory(): ResearchDossier[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export default function App() {
  const [language, setLanguage] = useState<Language>('mr');
  const [viewMode, setViewMode] = useState<ViewMode>('investigate');
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const [history, setHistory] = useState<ResearchDossier[]>(() => loadHistory());
  const [activeDossier, setActiveDossier] = useState<ResearchDossier | null>(null);

  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [stages, setStages] = useState<ProgressStage[]>(() =>
    createInitialStages('mr')
  );
  const [liveClues, setLiveClues] = useState<ExtractedClues | null>(null);
  const [liveQueries, setLiveQueries] = useState<string[]>([]);
  const [liveSources, setLiveSources] = useState<GroundedSource[]>([]);

  const abortRef = useRef<AbortController | null>(null);
  const t = COPY[language];

  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(history.slice(0, 25)));
    } catch {
      // Ignore storage quota errors
    }
  }, [history]);

  const handleStartResearch = async (payload: {
    channelQuery: string;
    extraHints: string;
    region: string;
    depth: ResearchDepth;
    screenshot: string | null;
  }) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setViewMode('investigate');
    setActiveDossier(null);
    setErrorMsg('');
    setLiveClues(null);
    setLiveQueries([]);
    setLiveSources([]);
    setStages(createInitialStages(language));
    setIsLoading(true);

    try {
      const response = await fetch('/api/research', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          ...payload,
          language,
        }),
      });

      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(
          data?.error ||
            (language === 'mr'
              ? 'तपासणी सुरू करण्यात अडचण आली.'
              : 'Failed to start research.')
        );
      }

      if (!response.body) {
        throw new Error(
          language === 'mr'
            ? 'सर्व्हरकडून प्रतिसाद मिळाला नाही.'
            : 'No response stream received from server.'
        );
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const chunks = buffer.split('\n\n');
        buffer = chunks.pop() || '';

        for (const chunk of chunks) {
          const lines = chunk.split('\n');
          for (const line of lines) {
            if (!line.startsWith('data: ')) continue;
            const jsonStr = line.slice(6).trim();
            if (!jsonStr) continue;
            let event: ResearchSSEEvent;
            try {
              event = JSON.parse(jsonStr) as ResearchSSEEvent;
            } catch {
              continue;
            }

            if (event.type === 'stage' && event.stage) {
              setStages((prev) =>
                prev.map((s) =>
                  s.key === event.stage
                    ? {
                        ...s,
                        status: event.status ?? s.status,
                        label: event.label ?? s.label,
                        detail: event.detail ?? s.detail,
                      }
                    : s
                )
              );
            } else if (event.type === 'clues' && event.clues) {
              setLiveClues(event.clues);
            } else if (event.type === 'query' && event.query) {
              const q = event.query;
              setLiveQueries((prev) => (prev.includes(q) ? prev : [...prev, q]));
            } else if (event.type === 'source' && event.source) {
              const src = event.source;
              setLiveSources((prev) =>
                prev.some((item) => item.url === src.url) ? prev : [...prev, src]
              );
            } else if (event.type === 'warning' && event.warning) {
              setErrorMsg(event.warning);
            } else if (event.type === 'complete' && event.dossier) {
              const finished = event.dossier;
              if (finished.warnings && finished.warnings.length > 0) {
                setErrorMsg('');
              }
              setActiveDossier(finished);
              setHistory((prev) => [
                finished,
                ...prev.filter((h) => h.id !== finished.id),
              ]);
            } else if (event.type === 'error' && event.error) {
              setErrorMsg(event.error);
            }
          }
        }
      }
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        return;
      }
      setErrorMsg(
        err instanceof Error
          ? err.message
          : language === 'mr'
            ? 'तपासणीदरम्यान अडचण आली.'
            : 'Research failed.'
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleCancel = () => {
    abortRef.current?.abort();
    setIsLoading(false);
  };

  const handleNewResearch = () => {
    abortRef.current?.abort();
    setIsLoading(false);
    setActiveDossier(null);
    setErrorMsg('');
    setViewMode('investigate');
  };

  const handleFollowUpAdded = (dossierId: string, entry: FollowUpEntry) => {
    setActiveDossier((prev) =>
      prev && prev.id === dossierId
        ? { ...prev, followUps: [...(prev.followUps || []), entry] }
        : prev
    );
    setHistory((prev) =>
      prev.map((item) =>
        item.id === dossierId
          ? { ...item, followUps: [...(item.followUps || []), entry] }
          : item
      )
    );
  };

  const handleDeleteHistory = (id: string) => {
    setHistory((prev) => prev.filter((item) => item.id !== id));
    if (activeDossier?.id === id) {
      setActiveDossier(null);
    }
  };

  const handleClearHistory = () => {
    setHistory([]);
    setActiveDossier(null);
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F7F8FA] text-[#0F172A]">
      {/* Top Bar Contract: Zone 1 Brand — Zone 2 4 Nav Links — Zone 3 1 Action */}
      <header className="sticky top-0 z-40 h-[61px] bg-white border-b border-[#E2E8F0] px-4 sm:px-6 flex items-center justify-between gap-8">
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => setSidebarOpen(true)}
            className="lg:hidden p-1.5 text-[#475569] hover:text-[#0F172A] cursor-pointer"
            aria-label={t.openMenu}
          >
            <Menu className="w-5 h-5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => setViewMode('investigate')}
            className="text-lg font-bold tracking-tight text-[#0F172A] whitespace-nowrap shrink-0 cursor-pointer"
          >
            {t.brand}
          </button>
        </div>

        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-[#475569]">
          <button
            type="button"
            onClick={() => setViewMode('investigate')}
            className={`hover:text-[#0F172A] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              viewMode === 'investigate'
                ? 'text-[#0F766E] font-semibold'
                : ''
            }`}
          >
            {t.navInvestigate}
          </button>
          <button
            type="button"
            onClick={() => setSidebarOpen(true)}
            className="lg:hidden hover:text-[#0F172A] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {t.navHistory}
          </button>
          <button
            type="button"
            onClick={() => {
              setViewMode('investigate');
              if (history.length > 0 && !activeDossier && !isLoading) {
                setActiveDossier(history[0]);
              }
            }}
            className="hidden lg:inline hover:text-[#0F172A] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {t.navHistory}
          </button>
          <button
            type="button"
            onClick={() => setViewMode('method')}
            className={`hover:text-[#0F172A] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              viewMode === 'method' ? 'text-[#0F766E] font-semibold' : ''
            }`}
          >
            {t.navMethod}
          </button>
          <button
            type="button"
            onClick={() => setViewMode('limits')}
            className={`hover:text-[#0F172A] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              viewMode === 'limits' ? 'text-[#0F766E] font-semibold' : ''
            }`}
          >
            {t.navLimits}
          </button>
        </nav>

        <div className="shrink-0">
          <button
            type="button"
            onClick={() => setLanguage((l) => (l === 'mr' ? 'en' : 'mr'))}
            className="px-3.5 py-1.5 text-xs font-semibold text-[#0F172A] border border-[#CBD5E1] hover:bg-[#F8FAFC] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {t.langToggle}
          </button>
        </div>
      </header>

      {/* Main Workspace Split */}
      <div className="flex flex-1 min-h-[calc(100vh-61px)]">
        <HistorySidebar
          language={language}
          history={history}
          activeId={activeDossier?.id ?? null}
          open={sidebarOpen}
          onClose={() => setSidebarOpen(false)}
          onSelect={(item) => {
            setActiveDossier(item);
            setErrorMsg('');
            setViewMode('investigate');
          }}
          onNew={handleNewResearch}
          onDelete={handleDeleteHistory}
          onClearAll={handleClearHistory}
        />

        <main className="flex-1 min-w-0 px-4 sm:px-8 lg:px-12 py-8 sm:py-10">
          {viewMode === 'method' && (
            <section className="max-w-3xl mx-auto space-y-6">
              <div>
                <h1 className="text-2xl sm:text-3xl font-bold text-[#0F172A]">
                  {t.methodTitle}
                </h1>
              </div>
              <div className="bg-white border border-[#E2E8F0] rounded-xl divide-y divide-[#F1F5F9]">
                {METHOD_STEPS[language].map((step) => (
                  <div key={step.index} className="p-6 space-y-1.5">
                    <p className="text-xs font-mono text-[#0F766E] font-semibold">
                      {step.index}.
                    </p>
                    <h2 className="text-base font-bold text-[#0F172A]">
                      {step.title}
                    </h2>
                    <p className="text-sm text-[#475569] leading-relaxed">
                      {step.desc}
                    </p>
                  </div>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setViewMode('investigate')}
                className="px-5 py-2.5 text-sm font-semibold text-white bg-[#0F766E] hover:bg-[#0D5F59] rounded-lg cursor-pointer"
              >
                {t.navInvestigate}
              </button>
            </section>
          )}

          {viewMode === 'limits' && (
            <section className="max-w-3xl mx-auto space-y-6">
              <h1 className="text-2xl sm:text-3xl font-bold text-[#0F172A]">
                {t.limitsTitle}
              </h1>
              <div className="bg-white border border-[#E2E8F0] rounded-xl p-6 space-y-4">
                {LIMIT_POINTS[language].map((pt, idx) => (
                  <p
                    key={idx}
                    className="text-[15px] text-[#334155] leading-relaxed pb-4 last:pb-0 border-b last:border-b-0 border-[#F1F5F9]"
                  >
                    {pt}
                  </p>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setViewMode('investigate')}
                className="px-5 py-2.5 text-sm font-semibold text-white bg-[#0F766E] hover:bg-[#0D5F59] rounded-lg cursor-pointer"
              >
                {t.navInvestigate}
              </button>
            </section>
          )}

          {viewMode === 'investigate' && (
            <div className="space-y-8">
              {errorMsg && (
                <div
                  role="alert"
                  className="max-w-3xl mx-auto bg-[#FFF1F2] border border-[#FECDD3] text-[#BE123C] rounded-xl px-5 py-4 text-sm flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
                >
                  <span>{errorMsg}</span>
                  <button
                    type="button"
                    onClick={() => setErrorMsg('')}
                    className="text-xs font-semibold underline self-start sm:self-center cursor-pointer whitespace-nowrap"
                  >
                    {t.closeMenu}
                  </button>
                </div>
              )}

              {!isLoading && !activeDossier && (
                <ResearchForm
                  language={language}
                  isLoading={isLoading}
                  onSubmit={handleStartResearch}
                  onCancel={handleCancel}
                />
              )}

              {isLoading && (
                <div className="space-y-6">
                  <LiveProgress
                    language={language}
                    stages={stages}
                    clues={liveClues}
                    queries={liveQueries}
                    sources={liveSources}
                  />
                  <div className="flex justify-center">
                    <button
                      type="button"
                      onClick={handleCancel}
                      className="px-5 py-2.5 text-sm font-medium text-[#475569] border border-[#CBD5E1] bg-white hover:bg-[#F8FAFC] rounded-lg cursor-pointer"
                    >
                      {t.cancelBtn}
                    </button>
                  </div>
                </div>
              )}

              {!isLoading && activeDossier && (
                <DossierView
                  dossier={activeDossier}
                  language={language}
                  onNewResearch={handleNewResearch}
                  onFollowUpAdded={handleFollowUpAdded}
                />
              )}
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
