import { useMemo, useState } from 'react';
import type { GraphEdge, GraphNode, Language } from '../types/research';

interface EntityGraphProps {
  nodes: GraphNode[];
  edges: GraphEdge[];
  language: Language;
}

const NODE_STYLE: Record<
  GraphNode['type'],
  { stroke: string; fill: string; text: string; mr: string; en: string }
> = {
  channel: {
    stroke: '#0F766E',
    fill: '#F0FDFA',
    text: '#0F766E',
    mr: 'चॅनेल',
    en: 'Channel',
  },
  admin: {
    stroke: '#0F172A',
    fill: '#F8FAFC',
    text: '#0F172A',
    mr: 'संभाव्य अ‍ॅडमिन',
    en: 'Candidate Admin',
  },
  organization: {
    stroke: '#1D4ED8',
    fill: '#EFF6FF',
    text: '#1D4ED8',
    mr: 'संस्था',
    en: 'Organization',
  },
  website: {
    stroke: '#475569',
    fill: '#FFFFFF',
    text: '#334155',
    mr: 'वेबसाइट',
    en: 'Website',
  },
  social: {
    stroke: '#0369A1',
    fill: '#F0F9FF',
    text: '#0369A1',
    mr: 'सोशल प्रोफाइल',
    en: 'Social Profile',
  },
  contact: {
    stroke: '#B45309',
    fill: '#FFFBEB',
    text: '#B45309',
    mr: 'सार्वजनिक संपर्क',
    en: 'Public Contact',
  },
};

function shortLabel(str: string, max = 20): string {
  return str.length > max ? `${str.slice(0, max - 1)}…` : str;
}

export function EntityGraph({ nodes, edges, language }: EntityGraphProps) {
  const [selectedId, setSelectedId] = useState<string | null>(
    nodes[0]?.id ?? null
  );

  const width = 820;
  const height = 460;
  const cx = width / 2;
  const cy = height / 2;

  const positioned = useMemo(() => {
    const channelNode = nodes.find((n) => n.type === 'channel') ?? nodes[0];
    const others = nodes.filter((n) => n.id !== channelNode?.id);
    const map = new Map<string, GraphNode & { x: number; y: number }>();

    if (channelNode) {
      map.set(channelNode.id, { ...channelNode, x: cx, y: cy });
    }

    const rx = 285;
    const ry = 165;
    others.forEach((n, idx) => {
      const angle = (2 * Math.PI * idx) / Math.max(1, others.length) - Math.PI / 2;
      map.set(n.id, {
        ...n,
        x: cx + Math.cos(angle) * rx,
        y: cy + Math.sin(angle) * ry,
      });
    });

    return map;
  }, [nodes, cx, cy]);

  const selectedNode = selectedId ? positioned.get(selectedId) : null;
  const connectedEdges = useMemo(() => {
    if (!selectedId) return [];
    return edges.filter(
      (e) => e.source === selectedId || e.target === selectedId
    );
  }, [edges, selectedId]);

  if (nodes.length === 0) {
    return (
      <div className="bg-white border border-[#E2E8F0] rounded-xl p-8 text-center text-sm text-[#64748B]">
        {language === 'mr'
          ? 'परस्परसंबंध नकाशा तयार करण्यासाठी पुरेसे सार्वजनिक दुवे उपलब्ध नाहीत.'
          : 'Not enough linked public entities were found to render a relationship map.'}
      </div>
    );
  }

  return (
    <div className="bg-white border border-[#E2E8F0] rounded-xl p-5 sm:p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-sm font-bold text-[#0F172A]">
          {language === 'mr'
            ? 'संबंध नकाशा (घटकावर क्लिक करून तपशील पहा)'
            : 'Entity Relationship Map (click a node to inspect)'}
        </h3>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#64748B]">
          {(['channel', 'admin', 'organization', 'social', 'website', 'contact'] as const).map(
            (type) => (
              <span key={type} className="inline-flex items-center gap-1.5">
                <span
                  className="w-2.5 h-2.5 rounded-sm border"
                  style={{
                    borderColor: NODE_STYLE[type].stroke,
                    backgroundColor: NODE_STYLE[type].fill,
                  }}
                />
                {language === 'mr' ? NODE_STYLE[type].mr : NODE_STYLE[type].en}
              </span>
            )
          )}
        </div>
      </div>

      <div className="w-full overflow-x-auto border border-[#F1F5F9] rounded-lg bg-[#F8FAFC]">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full min-w-[640px] h-auto block"
          role="img"
          aria-label={
            language === 'mr'
              ? 'WhatsApp चॅनेल व अ‍ॅडमिन संबंध नकाशा'
              : 'WhatsApp channel entity relationship map'
          }
        >
          {/* Edges */}
          {edges.map((edge, idx) => {
            const src = positioned.get(edge.source);
            const tgt = positioned.get(edge.target);
            if (!src || !tgt) return null;
            const isHighlighted =
              selectedId &&
              (edge.source === selectedId || edge.target === selectedId);
            const mx = (src.x + tgt.x) / 2;
            const my = (src.y + tgt.y) / 2;
            return (
              <g key={`${edge.source}-${edge.target}-${idx}`}>
                <line
                  x1={src.x}
                  y1={src.y}
                  x2={tgt.x}
                  y2={tgt.y}
                  stroke={isHighlighted ? '#0F766E' : '#CBD5E1'}
                  strokeWidth={isHighlighted ? 2 : 1.2}
                />
                {isHighlighted && edge.relation && (
                  <g>
                    <rect
                      x={mx - 48}
                      y={my - 10}
                      width={96}
                      height={20}
                      rx={4}
                      fill="#FFFFFF"
                      stroke="#CBD5E1"
                      strokeWidth={0.8}
                    />
                    <text
                      x={mx}
                      y={my + 4}
                      textAnchor="middle"
                      fill="#334155"
                      fontSize="10"
                      fontWeight="500"
                    >
                      {shortLabel(edge.relation, 16)}
                    </text>
                  </g>
                )}
              </g>
            );
          })}

          {/* Nodes */}
          {Array.from(positioned.values()).map((node) => {
            const st = NODE_STYLE[node.type] ?? NODE_STYLE.website;
            const isSelected = selectedId === node.id;
            const nodeW = node.type === 'channel' ? 168 : 148;
            const nodeH = node.type === 'channel' ? 54 : 46;
            return (
              <g
                key={node.id}
                transform={`translate(${node.x - nodeW / 2}, ${node.y - nodeH / 2})`}
                onClick={() => setSelectedId(node.id)}
                className="cursor-pointer"
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setSelectedId(node.id);
                  }
                }}
              >
                <rect
                  width={nodeW}
                  height={nodeH}
                  rx={8}
                  fill={st.fill}
                  stroke={st.stroke}
                  strokeWidth={isSelected ? 2.5 : 1.3}
                />
                <text
                  x={nodeW / 2}
                  y={nodeH / 2 - 4}
                  textAnchor="middle"
                  fill={st.text}
                  fontSize="11.5"
                  fontWeight="600"
                >
                  {shortLabel(node.label, 20)}
                </text>
                <text
                  x={nodeW / 2}
                  y={nodeH / 2 + 12}
                  textAnchor="middle"
                  fill="#64748B"
                  fontSize="9.5"
                >
                  {language === 'mr' ? st.mr : st.en}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {/* Selected Node Detail Bar */}
      {selectedNode && (
        <div className="pt-4 border-t border-[#E2E8F0] grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
          <div>
            <p className="text-xs text-[#64748B]">
              {language === 'mr'
                ? NODE_STYLE[selectedNode.type]?.mr
                : NODE_STYLE[selectedNode.type]?.en}
            </p>
            <p className="font-bold text-[#0F172A] mt-0.5 break-words">
              {selectedNode.label}
            </p>
            {selectedNode.subtitle && (
              <p className="text-xs text-[#475569] mt-1">
                {selectedNode.subtitle}
              </p>
            )}
          </div>
          <div>
            <p className="text-xs text-[#64748B] mb-1">
              {language === 'mr' ? 'संबंधित दुवे' : 'Connections'}
            </p>
            {connectedEdges.length === 0 ? (
              <p className="text-xs text-[#64748B]">-</p>
            ) : (
              <ul className="space-y-1 text-xs text-[#334155]">
                {connectedEdges.map((edge, idx) => {
                  const otherId =
                    edge.source === selectedNode.id ? edge.target : edge.source;
                  const other = positioned.get(otherId);
                  return (
                    <li key={idx}>
                      <span className="font-medium text-[#0F172A]">
                        {other?.label || otherId}
                      </span>{' '}
                      <span aria-hidden="true">·</span> {edge.relation}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
