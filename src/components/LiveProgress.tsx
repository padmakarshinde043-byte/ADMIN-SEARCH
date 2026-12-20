import {
  Check,
  ExternalLink,
  Loader2,
  Minus,
  AlertCircle,
} from 'lucide-react';
import type {
  ExtractedClues,
  GroundedSource,
  Language,
  ProgressStage,
} from '../types/research';
import { COPY } from '../utils/i18n';
import { isSafeHttpUrl } from '../utils/helpers';

interface LiveProgressProps {
  language: Language;
  stages: ProgressStage[];
  clues: ExtractedClues | null;
  queries: string[];
  sources: GroundedSource[];
}

export function LiveProgress({
  language,
  stages,
  clues,
  queries,
  sources,
}: LiveProgressProps) {
  const t = COPY[language];

  return (
    <section className="max-w-3xl mx-auto w-full space-y-6">
      <div className="bg-white border border-[#E2E8F0] rounded-xl p-6">
        <div className="flex items-center justify-between gap-4 pb-5 border-b border-[#E2E8F0]">
          <h2 className="text-lg font-bold text-[#0F172A]">{t.liveTitle}</h2>
          <span className="text-xs font-mono tabular-nums text-[#64748B]">
            {queries.length} {language === 'mr' ? 'क्वेरी' : 'queries'} ·{' '}
            {sources.length} {language === 'mr' ? 'स्रोत' : 'sources'}
          </span>
        </div>

        <ol className="divide-y divide-[#F1F5F9]">
          {stages.map((stage) => (
            <li key={stage.key} className="py-4 flex items-start gap-3.5">
              <span className="mt-0.5 shrink-0">
                {stage.status === 'active' && (
                  <Loader2
                    className="w-4 h-4 text-[#0F766E] animate-spin"
                    aria-hidden="true"
                  />
                )}
                {stage.status === 'done' && (
                  <Check
                    className="w-4 h-4 text-[#0F766E]"
                    aria-hidden="true"
                  />
                )}
                {stage.status === 'skipped' && (
                  <Minus
                    className="w-4 h-4 text-[#94A3B8]"
                    aria-hidden="true"
                  />
                )}
                {stage.status === 'error' && (
                  <AlertCircle
                    className="w-4 h-4 text-[#BE123C]"
                    aria-hidden="true"
                  />
                )}
                {stage.status === 'pending' && (
                  <span className="block w-4 h-4 rounded-full border border-[#CBD5E1]" />
                )}
              </span>
              <div className="min-w-0 flex-1">
                <p
                  className={`text-sm font-semibold ${
                    stage.status === 'active'
                      ? 'text-[#0F766E]'
                      : stage.status === 'skipped' || stage.status === 'pending'
                        ? 'text-[#64748B]'
                        : 'text-[#0F172A]'
                  }`}
                >
                  {stage.label}
                </p>
                {stage.detail && (
                  <p className="text-xs text-[#64748B] mt-1 leading-relaxed">
                    {stage.detail}
                  </p>
                )}
              </div>
            </li>
          ))}
        </ol>
      </div>

      {/* Extracted Screenshot Clues */}
      {clues && (
        <div className="bg-white border border-[#E2E8F0] rounded-xl p-6 space-y-3">
          <h3 className="text-sm font-bold text-[#0F172A]">
            {t.liveCluesTitle}
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2.5 text-sm">
            <div>
              <span className="text-xs text-[#64748B] block">
                {language === 'mr' ? 'चॅनेलचे नाव' : 'Channel Name'}
              </span>
              <span className="font-semibold text-[#0F172A]">
                {clues.channelName || '-'}
              </span>
            </div>
            {clues.followerCount && (
              <div>
                <span className="text-xs text-[#64748B] block">
                  {language === 'mr' ? 'फॉलोअर्स' : 'Followers'}
                </span>
                <span className="font-mono tabular-nums text-[#0F172A]">
                  {clues.followerCount}
                </span>
              </div>
            )}
            {clues.handles.length > 0 && (
              <div>
                <span className="text-xs text-[#64748B] block">Handles</span>
                <span className="font-mono text-xs text-[#0F172A]">
                  {clues.handles.join(', ')}
                </span>
              </div>
            )}
            {clues.urls.length > 0 && (
              <div>
                <span className="text-xs text-[#64748B] block">URLs</span>
                <span className="font-mono text-xs text-[#0F766E] break-all">
                  {clues.urls.join(', ')}
                </span>
              </div>
            )}
          </div>
          {clues.description && (
            <p className="text-xs text-[#475569] pt-2 border-t border-[#F1F5F9] leading-relaxed">
              {clues.description}
            </p>
          )}
        </div>
      )}

      {/* Executed Queries */}
      {queries.length > 0 && (
        <div className="bg-white border border-[#E2E8F0] rounded-xl p-6 space-y-3">
          <h3 className="text-sm font-bold text-[#0F172A]">
            {t.liveQueriesTitle}
          </h3>
          <ul className="space-y-1.5">
            {queries.slice(-10).map((q, idx) => (
              <li
                key={`${q}-${idx}`}
                className="text-xs font-mono text-[#334155] break-words"
              >
                {idx + 1}. {q}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Discovered Public Sources */}
      {sources.length > 0 && (
        <div className="bg-white border border-[#E2E8F0] rounded-xl p-6 space-y-3">
          <h3 className="text-sm font-bold text-[#0F172A]">
            {t.liveSourcesTitle}
          </h3>
          <ul className="divide-y divide-[#F1F5F9] max-h-64 overflow-y-auto">
            {sources.map((src) => (
              <li
                key={src.url}
                className="py-2 flex items-center justify-between gap-3 text-xs"
              >
                <div className="min-w-0">
                  <p className="font-medium text-[#0F172A] truncate">
                    {src.title}
                  </p>
                  <p className="font-mono text-[#64748B] truncate">
                    {src.domain}
                  </p>
                </div>
                {isSafeHttpUrl(src.url) && (
                  <a
                    href={src.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[#0F766E] hover:underline shrink-0 flex items-center gap-1"
                  >
                    <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                  </a>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
