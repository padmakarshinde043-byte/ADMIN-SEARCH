import { Plus, Trash2, X } from 'lucide-react';
import type { Language, ResearchDossier } from '../types/research';
import { COPY } from '../utils/i18n';
import { formatTimestamp } from '../utils/helpers';

interface HistorySidebarProps {
  language: Language;
  history: ResearchDossier[];
  activeId: string | null;
  open: boolean;
  onClose: () => void;
  onSelect: (dossier: ResearchDossier) => void;
  onNew: () => void;
  onDelete: (id: string) => void;
  onClearAll: () => void;
}

export function HistorySidebar({
  language,
  history,
  activeId,
  open,
  onClose,
  onSelect,
  onNew,
  onDelete,
  onClearAll,
}: HistorySidebarProps) {
  const t = COPY[language];

  const sidebarContent = (
    <div className="flex flex-col h-full">
      <div className="p-4 border-b border-[#E2E8F0] flex items-center justify-between gap-2">
        <h2 className="text-sm font-bold text-[#0F172A]">{t.sidebarTitle}</h2>
        <button
          type="button"
          onClick={onClose}
          className="lg:hidden p-1.5 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
          aria-label={t.closeMenu}
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      <div className="p-3 border-b border-[#F1F5F9]">
        <button
          type="button"
          onClick={() => {
            onNew();
            onClose();
          }}
          className="w-full px-3.5 py-2.5 text-xs font-semibold text-[#0F766E] bg-[#F0FDFA] hover:bg-[#CCFBF1] rounded-lg inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
          {t.newResearch}
        </button>
      </div>

      <div className="flex-1 overflow-y-auto divide-y divide-[#F1F5F9]">
        {history.length === 0 ? (
          <p className="p-4 text-xs text-[#64748B] leading-relaxed">
            {t.emptyHistory}
          </p>
        ) : (
          history.map((item) => {
            const isSelected = activeId === item.id;
            return (
              <div
                key={item.id}
                className={`group flex items-start justify-between gap-2 px-3.5 py-3 transition-colors ${
                  isSelected ? 'bg-[#F0FDFA]' : 'hover:bg-[#F8FAFC]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    onSelect(item);
                    onClose();
                  }}
                  className="text-left min-w-0 flex-1 cursor-pointer"
                >
                  <p
                    className={`text-sm font-semibold truncate ${
                      isSelected ? 'text-[#0F766E]' : 'text-[#0F172A]'
                    }`}
                  >
                    {item.channelProfile.name || item.queryInput}
                  </p>
                  <p className="text-[11px] text-[#64748B] mt-0.5 tabular-nums">
                    {formatTimestamp(item.createdAt, language)} ·{' '}
                    {item.allSources.length}{' '}
                    {language === 'mr' ? 'स्रोत' : 'sources'}
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => onDelete(item.id)}
                  className="p-1 text-[#94A3B8] hover:text-[#BE123C] cursor-pointer shrink-0"
                  aria-label={t.deleteItem}
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            );
          })
        )}
      </div>

      {history.length > 0 && (
        <div className="p-3 border-t border-[#E2E8F0]">
          <button
            type="button"
            onClick={onClearAll}
            className="w-full py-2 text-xs font-medium text-[#64748B] hover:text-[#BE123C] transition-colors cursor-pointer"
          >
            {t.clearHistory}
          </button>
        </div>
      )}
    </div>
  );

  return (
    <>
      {/* Desktop Static Sidebar */}
      <aside className="hidden lg:block w-[272px] shrink-0 bg-white border-r border-[#E2E8F0] min-h-[calc(100vh-61px)]">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {open && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div
            className="fixed inset-0 bg-[#0F172A]/40"
            onClick={onClose}
            aria-hidden="true"
          />
          <aside className="relative w-[280px] max-w-[85vw] bg-white h-full shadow-xl z-10">
            {sidebarContent}
          </aside>
        </div>
      )}
    </>
  );
}
