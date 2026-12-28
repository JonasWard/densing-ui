import { useEditor } from '../editor';
import { pathKey, type NodePath } from '../model/paths';
import type { BitNode } from '../model/ribbon';
import { blockSummary, blockView, itemTitle } from '../model/state-tree';
import { useCollapse } from '../ui-state';

/** Blocks this deep below the outermost ones start folded */
const OPEN_DEPTH = 3;
/** Blocks with at most this many plain values, and nothing else, are drawn on one line */
const ONE_LINE = 6;

interface BlockProps {
  node: BitNode;
  /** bits of the block around it, for the cost bar */
  of: number;
  depth: number;
  onZoom: (path: string) => void;
}

/** The encoded data as blocks nested like the data: what each part holds, costs, and where the schema defines it */
export const NestedBits = ({ root, onZoom }: { root: BitNode; onZoom: (path: string) => void }) => {
  const { hover, setHover } = useEditor();
  const over = (e: React.SyntheticEvent) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-path]');
    const { path, node } = el?.dataset ?? {};
    if (path !== hover.dataPath || node !== hover.nodeKey) setHover(path ? { dataPath: path, nodeKey: node } : {});
  };
  return (
    <div
      className="nested-root"
      onMouseOver={over}
      onMouseLeave={() => setHover({})}
      onFocus={over}
      onBlur={() => setHover({})}
    >
      {root.dataPath ? (
        <Parts nodes={[root]} of={root.bits} depth={0} onZoom={onZoom} />
      ) : (
        <Parts nodes={root.children} of={root.bits} depth={0} onZoom={onZoom} />
      )}
    </div>
  );
};

/** Parts in encoder order; plain values next to each other share a line */
const Parts = ({ nodes, ...rest }: Omit<BlockProps, 'node'> & { nodes: BitNode[] }) => {
  const { analysis } = useEditor();
  const rows: BitNode[][] = [];
  let line: BitNode[] | null = null;
  for (const n of nodes) {
    if (blockView(analysis.schema!, n).text === null) {
      rows.push([n]);
      line = null;
    } else if (line) line.push(n);
    else rows.push((line = [n]));
  }
  return rows.map((row) =>
    blockView(analysis.schema!, row[0]).text === null ? (
      <Block key={row[0].dataPath} node={row[0]} {...rest} />
    ) : (
      <div key={row[0].dataPath} className="nested-line">
        {row.map((n) => (
          <Leaf key={n.dataPath} node={n} />
        ))}
      </div>
    )
  );
};

/** Text that selects a schema node, which opens it in the Inspector */
const NodeButton = ({ node, className, children }: { node: NodePath; className: string; children: string }) => {
  const { state, dispatch } = useEditor();
  if (!node.length) return <span className={className}>{children}</span>;
  const selected = !!state.selected && pathKey(state.selected) === pathKey(node);
  return (
    <button
      type="button"
      className={`${className} ${selected ? 'selected' : ''}`}
      title={`Show ${children} in the schema`}
      onClick={() => dispatch({ type: 'select', path: node })}
    >
      {children}
    </button>
  );
};

const Heading = ({ node }: { node: BitNode }) => {
  const { analysis } = useEditor();
  const { crumbs, text } = blockView(analysis.schema!, node);
  const title = itemTitle(node);
  return (
    <>
      <NodeButton node={node.declared} className="nested-label">
        {title ? `${node.label} ${title}` : node.label}
      </NodeButton>
      {crumbs.map((c, i) => (
        <span key={i} className="nested-crumb">
          {i > 0 && <span className="muted">›</span>}
          <NodeButton node={c.node} className="nested-tag">
            {c.text}
          </NodeButton>
        </span>
      ))}
      {text && <span className="nested-value">{text}</span>}
    </>
  );
};

const bitsTitle = (n: BitNode) =>
  `${n.dataPath}\nbits ${n.start}–${n.start + n.bits - 1}: ${n.bits - n.overhead} for values, ${n.overhead} for tags, lengths, presence and presets`;

const usePart = (n: BitNode) => {
  const { hover } = useEditor();
  return {
    'data-path': n.dataPath,
    'data-node': n.declared.length ? pathKey(n.declared) : undefined,
    lit: hover.dataPath === n.dataPath ? 'lit' : ''
  };
};

const Leaf = ({ node }: { node: BitNode }) => {
  const { lit, ...data } = usePart(node);
  return (
    <span className={`nested-leaf ${lit}`} {...data}>
      <Heading node={node} />
      <span className="nested-bits" title={node.bits ? bitsTitle(node) : undefined}>
        {node.bits}
      </span>
    </span>
  );
};

const Block = ({ node, of, depth, onZoom }: BlockProps) => {
  const { analysis } = useEditor();
  const fold = useCollapse();
  const { lit, ...data } = usePart(node);
  const schema = analysis.schema!;
  const { body } = blockView(schema, node);
  const oneLine = body.length <= ONE_LINE && body.every((c) => blockView(schema, c).text !== null);
  // the shared state only knows what is folded, so a block that starts folded stores that it was opened
  const startsOpen = depth < OPEN_DEPTH;
  const closed =
    !oneLine &&
    (startsOpen ? fold.isCollapsed(`state:${node.dataPath}`) : !fold.isCollapsed(`state-open:${node.dataPath}`));
  const setOpen = (open: boolean) => {
    fold.setMany([`state:${node.dataPath}`], !open);
    fold.setMany([`state-open:${node.dataPath}`], open);
  };
  const name = itemTitle(node) ?? node.label;
  const share = of ? (node.bits / of) * 100 : 0;
  return (
    <div className={`nested-block ${lit}`} {...data}>
      <div className="nested-head">
        {oneLine ? (
          <span className="nested-chev" />
        ) : (
          <button
            type="button"
            className="nested-chev"
            aria-expanded={!closed}
            aria-label={`${closed ? 'Expand' : 'Collapse'} ${name}`}
            onClick={() => setOpen(closed)}
          >
            {closed ? '▸' : '▾'}
          </button>
        )}
        <div className="nested-title">
          <Heading node={node} />
          {oneLine && body.map((c) => <Leaf key={c.dataPath} node={c} />)}
          {closed && <span className="nested-summary muted small">{blockSummary(schema, node)}</span>}
        </div>
        <span className="nested-bits" title={bitsTitle(node)}>
          {node.bits} b
        </span>
        <span className="nested-bar" title={`${Math.round(share)}% of the part around it`} aria-hidden>
          <span style={{ width: `${share}%` }}>
            <i className="overhead" style={{ flex: node.overhead }} />
            <i style={{ flex: node.bits - node.overhead }} />
          </span>
        </span>
        <button
          type="button"
          className="nested-zoom"
          aria-label={`Zoom in on ${name}`}
          title={`Show only ${name}`}
          onClick={() => {
            setOpen(true);
            onZoom(node.dataPath);
          }}
        >
          ⤢
        </button>
      </div>
      {!closed && !oneLine && (
        <div className="nested-body">
          <Parts nodes={body} of={node.bits} depth={depth + 1} onZoom={onZoom} />
        </div>
      )}
    </div>
  );
};
