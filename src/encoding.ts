import { densing } from 'densing';
import { useMemo } from 'react';
import { useEditor } from './editor';
import { layoutTree, segmentsOf, type BitNode, type Segment } from './model/ribbon';

/** The preview data encoded in the chosen base, its raw bits, and the bit layout (nested and flat) */
export const useEncoding = () => {
  const { doc, analysis } = useEditor();
  return useMemo(() => {
    if (!analysis.schema)
      return {
        error: analysis.rootErrors[0] ?? 'Fix the fields marked ! to see the encoding',
        tree: null,
        segments: [],
        bits: '',
        encoded: ''
      };
    try {
      const encoded = densing(analysis.schema, doc.data, doc.base);
      const bits = densing(analysis.schema, doc.data, 'binary');
      const tree: BitNode = layoutTree(analysis.schema, doc.data);
      return { error: null, tree, segments: segmentsOf(tree), bits, encoded };
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      return { error, tree: null, segments: [] as Segment[], bits: '', encoded: '' };
    }
  }, [analysis, doc.data, doc.base]);
};

export type Encoding = ReturnType<typeof useEncoding>;
