import { useMemo } from 'react';
import { coversPath, pathKey } from '../model/paths';
import type { Segment } from '../model/ribbon';
import { useEditor } from '../editor';
import type { Encoding } from '../encoding';

const GROUP: Record<string, number> = { base64url: 6, binary: 8, baseQRCode45UrlSafe: 8 };

/** The encoded data as one run of bits, in encoder order */
export const BitRibbon = ({ encoding, focus }: { encoding: Encoding; focus: string | null }) => {
  const { doc, hover, setHover, state, dispatch } = useEditor();
  const { segments, bits, encoded } = encoding;

  // stable color per schema node, in order of first appearance
  const colorOf = useMemo(() => {
    const m = new Map<string, number>();
    segments.forEach((s) => !m.has(s.nodeKey) && m.set(s.nodeKey, m.size % 8));
    return m;
  }, [segments]);

  const bitSeg = useMemo(() => {
    const out: Segment[] = [];
    segments.forEach((s) => {
      for (let i = 0; i < s.bits; i++) out[s.start + i] = s;
    });
    return out;
  }, [segments]);

  const legend = useMemo(() => {
    const m = new Map<string, { seg: Segment; bits: number; count: number }>();
    for (const s of segments) {
      const k = `${s.nodeKey}|${s.kind}`;
      const e = m.get(k);
      if (e) {
        e.bits += s.bits;
        e.count++;
      } else m.set(k, { seg: s, bits: s.bits, count: 1 });
    }
    return [...m.values()];
  }, [segments]);

  const selectedKey = state.selected ? pathKey(state.selected) : undefined;
  // a segment belongs to its own node, and to the references and definition it was reached through
  const belongs = (s: Segment, key: string) => coversPath(key, s.nodeKey) || s.alsoKeys.some((k) => coversPath(key, k));
  // a hovered value (a bit, a form row) lights that value only; a hovered schema node (a tree row,
  // a legend chip) lights every value of it
  // without a hover, the part the nested view is zoomed in on stays lit
  const lit = (s: Segment | undefined) =>
    !!s &&
    (hover.dataPath !== undefined
      ? coversPath(hover.dataPath, s.dataPath)
      : hover.nodeKey !== undefined
        ? belongs(s, hover.nodeKey)
        : focus !== null && coversPath(focus, s.dataPath));
  const anyLit = hover.nodeKey !== undefined || hover.dataPath !== undefined || focus !== null;

  const group = GROUP[doc.base] ?? 8;
  const charsAligned = doc.base === 'base64url' || doc.base === 'binary';
  const total = Math.max(bits.length, encoded.length * (doc.base === 'base64url' ? 6 : 0));
  const groups = Math.ceil(total / group);

  const selectNode = (s: Segment) => dispatch({ type: 'select', path: s.node });

  return (
    <>
      <div className={`ribbon ${anyLit ? 'dim' : ''}`} onMouseLeave={() => setHover({})}>
        {Array.from({ length: groups }, (_, g) => (
          <span key={g} className="char-group">
            <span className="char-bits">
              {Array.from({ length: group }, (_, j) => {
                const i = g * group + j;
                if (i >= total) return null;
                const s = bitSeg[i];
                const isPad = i >= bits.length;
                return (
                  <span
                    key={j}
                    className={`bit ${isPad ? 'pad' : `c${colorOf.get(s?.nodeKey ?? '') ?? 0} k-${s?.kind}`} ${lit(s) ? 'lit' : ''} ${
                      s && selectedKey && belongs(s, selectedKey) ? 'sel' : ''
                    } ${s && s.start === i ? 'seg-start' : ''}`}
                    title={
                      isPad
                        ? 'padding'
                        : s
                          ? `${s.dataPath} = ${s.value}\n${s.kind}, bits ${s.start}–${s.start + s.bits - 1}`
                          : ''
                    }
                    onMouseEnter={() => s && setHover({ nodeKey: s.nodeKey, dataPath: s.dataPath })}
                    onClick={() => s && selectNode(s)}
                  >
                    {isPad ? '·' : bits[i]}
                  </span>
                );
              })}
            </span>
            {charsAligned && <span className="char">{doc.base === 'base64url' ? encoded[g] : ''}</span>}
          </span>
        ))}
      </div>
      <div className="legend">
        {legend.map(({ seg, bits: b, count }) => (
          <button
            type="button"
            key={`${seg.nodeKey}|${seg.kind}`}
            className={`legend-item c${colorOf.get(seg.nodeKey)} k-${seg.kind} ${hover.nodeKey === seg.nodeKey ? 'lit' : ''}`}
            onMouseEnter={() => setHover({ nodeKey: seg.nodeKey })}
            onMouseLeave={() => setHover({})}
            onClick={() => selectNode(seg)}
          >
            <span className="swatch" />
            {seg.label}
            {count > 1 && <span className="muted"> ×{count}</span>}
            <span className="muted"> {b}b</span>
          </button>
        ))}
      </div>
    </>
  );
};
