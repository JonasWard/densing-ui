import { useState } from 'react';
import { useEditor } from '../editor';
import { useEncoding } from '../encoding';
import { formatBits } from '../model/analyze';
import type { BitsView } from '../model/layout';
import { coversPath } from '../model/paths';
import { trailTo } from '../model/state-tree';
import { BitRibbon } from './BitRibbon';
import { NestedBits } from './NestedBits';
import { Segmented } from './ui';

const VIEWS: { value: BitsView; label: string; title: string }[] = [
  { value: 'stream', label: 'Stream', title: 'Every bit in the order it is written' },
  { value: 'nested', label: 'Nested', title: 'Blocks nested like the data, with what each part costs' }
];

/** What the preview data encodes to, drawn as a stream of bits or as nested blocks */
export const BitsPanel = ({ view, onView }: { view: BitsView; onView: (v: BitsView) => void }) => {
  const { doc, analysis, hover } = useEditor();
  const encoding = useEncoding();
  const { error, tree, segments, bits, encoded } = encoding;
  // the part that is zoomed in on belongs to one document; both views show it
  const [zoom, setZoom] = useState<{ doc: string; path: string } | null>(null);
  const trail = tree ? trailTo(tree, zoom?.doc === doc.id ? zoom.path : null) : [];
  const zoomTo = (path: string) => setZoom(path ? { doc: doc.id, path } : null);

  const hovered = segments.find((s) =>
    hover.dataPath !== undefined
      ? coversPath(hover.dataPath, s.dataPath)
      : hover.nodeKey !== undefined &&
        (coversPath(hover.nodeKey, s.nodeKey) || s.alsoKeys.some((k) => coversPath(hover.nodeKey, k)))
  );
  const json = JSON.stringify(doc.data) ?? '';

  return (
    <section className="ribbon-wrap" aria-label="Bits">
      <div className="ribbon-head">
        <h2>Bits</h2>
        <Segmented small value={view} options={VIEWS} onChange={onView} />
        {error ? (
          <span className="muted small">{error}</span>
        ) : (
          <span className="ribbon-summary">
            <b>{bits.length}</b> bits → <b className="mono">{encoded.length}</b>{' '}
            {doc.base === 'binary' ? 'digits' : 'chars'}
            <span className="muted">
              {' '}
              · schema {formatBits(analysis.total)} bits · JSON {json.length} chars
            </span>
            {json.length > 0 && (
              <span className="saving"> −{Math.max(0, Math.round((1 - encoded.length / json.length) * 100))}%</span>
            )}
          </span>
        )}
        <span className="row-spacer" />
        {view === 'stream' && (
          <span className="ribbon-hover small mono">
            {hovered ? `${hovered.dataPath} = ${hovered.value} · ${hovered.kind}` : ' '}
          </span>
        )}
      </div>
      {trail.length > 1 && (
        <nav className="zoom-trail small" aria-label="Zoomed in on">
          {trail.map((n, i) =>
            i < trail.length - 1 ? (
              <span key={n.dataPath}>
                <button type="button" onClick={() => zoomTo(n.dataPath)}>
                  {n.label}
                </button>
                <span className="muted"> › </span>
              </span>
            ) : (
              <b key={n.dataPath} aria-current="location">
                {n.label}
              </b>
            )
          )}
        </nav>
      )}
      {tree &&
        (view === 'stream' ? (
          <BitRibbon encoding={encoding} focus={trail.length > 1 ? trail[trail.length - 1].dataPath : null} />
        ) : (
          <NestedBits key={doc.id} root={trail[trail.length - 1]} onZoom={zoomTo} />
        ))}
    </section>
  );
};
