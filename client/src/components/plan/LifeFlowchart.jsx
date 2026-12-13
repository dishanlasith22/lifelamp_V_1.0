import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Background, Controls, Handle, MarkerType, Position, ReactFlow } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { Circle } from 'lucide-react';
import { STATUS_ICON } from './statusIcons.js';
import { pickLabel } from '../../lib/languages.js';
import { COLUMNS, DIM_STYLE, DIMENSION_ORDER, columnOf, sortNodes } from './dimensions.js';

const COL_W = 250;
const ROW_H = 92;
const TOP = 56;

function PlanNode({ data }) {
  const Icon = STATUS_ICON[data.status] ?? Circle;
  return (
    <div
      className={`w-[220px] rounded-xl border border-line border-s-4 bg-card p-2.5 text-start shadow-sm ${DIM_STYLE[data.dimension]?.border} ${
        data.status === 'skipped' ? 'opacity-60' : ''
      } ${data.status === 'active' ? 'ring-2 ring-brand-500/40' : ''}`}
    >
      <Handle type="target" position={Position.Left} className="!opacity-0" />
      <p className="flex items-start gap-1.5 text-sm font-semibold leading-snug text-ink">
        <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
        <span className="line-clamp-2">{data.title}</span>
      </p>
      <p className="mt-0.5 ps-5.5 text-xs text-muted">{data.dimensionLabel}</p>
      <Handle type="source" position={Position.Right} className="!opacity-0" />
    </div>
  );
}

function ColumnLabel({ data }) {
  return <p className="w-[220px] text-xs font-bold uppercase tracking-wide text-muted">{data.label}</p>;
}

const nodeTypes = { plan: PlanNode, column: ColumnLabel };

/**
 * Interactive life-story flowchart (Objective 4, React Flow): done → now → next → horizon.
 * Each dimension is a chain; all chains lead to the horizon.
 */
export function LifeFlowchart({ nodes, dimensions, filter, onSelect }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;

  const { flowNodes, flowEdges } = useMemo(() => {
    const dimLabel = Object.fromEntries(dimensions.map((d) => [d.key, pickLabel(d.labels, lang)]));
    const visible = nodes.filter((n) => !filter || n.dimension === filter || n.status === 'horizon');
    const flowNodes = COLUMNS.map((c, i) => ({
      id: `col-${c}`,
      type: 'column',
      position: { x: i * COL_W, y: 0 },
      data: { label: t(`plan.columns.${c}`) },
      draggable: false,
      selectable: false,
      focusable: false,
    }));
    for (const [ci, col] of COLUMNS.entries()) {
      sortNodes(visible.filter((n) => columnOf(n.status) === col)).forEach((n, row) => {
        flowNodes.push({
          id: n.id,
          type: 'plan',
          position: { x: ci * COL_W, y: TOP + row * ROW_H },
          data: {
            title: pickLabel(n.title, lang),
            dimension: n.dimension,
            dimensionLabel: dimLabel[n.dimension],
            status: n.status,
            ariaLabel: `${pickLabel(n.title, lang)}, ${t(`plan.status.${n.status}`)}`,
          },
          ariaLabel: `${pickLabel(n.title, lang)}, ${t(`plan.status.${n.status}`)}`,
          draggable: false,
        });
      });
    }

    const rank = (n) => COLUMNS.indexOf(columnOf(n.status)) * 1000 + n.sortOrder;
    const flowEdges = [];
    const edge = (a, b) =>
      flowEdges.push({
        id: `${a.id}-${b.id}`,
        source: a.id,
        target: b.id,
        animated: b.status === 'active',
        style: { stroke: DIM_STYLE[a.dimension]?.hex, strokeWidth: 1.5 },
        markerEnd: { type: MarkerType.ArrowClosed, color: DIM_STYLE[a.dimension]?.hex },
      });
    const horizon = visible.filter((n) => n.status === 'horizon');
    for (const dim of DIMENSION_ORDER) {
      const chain = visible
        .filter((n) => n.dimension === dim && n.status !== 'horizon')
        .sort((a, b) => rank(a) - rank(b));
      chain.forEach((n, i) => {
        // An explicit parent from the template wins over the default chain.
        const parent = n.parentId && visible.find((p) => p.id === n.parentId);
        if (parent) edge(parent, n);
        else if (i > 0) edge(chain[i - 1], n);
      });
      if (chain.length) horizon.forEach((h) => edge(chain[chain.length - 1], h));
    }
    return { flowNodes, flowEdges };
  }, [nodes, dimensions, filter, lang, t]);

  return (
    // DECISION: the timeline always reads left → right (also in RTL languages); the list view follows the page direction.
    <div className="h-[520px] overflow-hidden rounded-2xl border border-line bg-subtle" dir="ltr">
      <ReactFlow
        nodes={flowNodes}
        edges={flowEdges}
        nodeTypes={nodeTypes}
        onNodeClick={(_e, n) => n.type === 'plan' && onSelect(n.id)}
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable
        fitView
        fitViewOptions={{ padding: 0.15 }}
        minZoom={0.3}
        maxZoom={1.5}
      >
        <Background gap={24} />
        <Controls showInteractive={false} />
      </ReactFlow>
    </div>
  );
}
