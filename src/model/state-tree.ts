import { coversPath, type NodePath } from './paths';
import type { BitNode } from './ribbon';
import { variantObjectIndex } from './templates';
import type { DenseSchema } from 'densing';

/** One step of a block's heading: a union's variant or an array's length, and the schema node it comes from */
export interface Crumb {
  text: string;
  node: NodePath;
}

/** How one value is drawn: what goes in its heading, and what is left to draw below it */
export interface BlockView {
  crumbs: Crumb[];
  /** the value of something with nothing nested in it, `null` for a block with a body */
  text: string | null;
  body: BitNode[];
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** An enum array of single characters is text */
const isText = (n: BitNode) => n.field?.type === 'enum_array' && n.field.enum.options.every((o) => o.length === 1);

const scalarText = (n: BitNode): string => {
  const v = n.value;
  if (v === null || v === undefined) return 'none';
  if (Array.isArray(v)) return isText(n) ? JSON.stringify(v.join('')) : v.length ? v.join(', ') : 'empty';
  if (isObj(v)) return '{}';
  return String(v);
};

/**
 * The heading of a value. A union that holds just one value is only a wrapper around it, so that value joins the
 * heading: `Grid2 › cell 0` instead of three nested blocks.
 */
export const blockView = (schema: DenseSchema, node: BitNode): BlockView => {
  const crumbs: Crumb[] = [];
  let n = node;
  for (;;) {
    const f = n.field;
    if (f?.type === 'union' && isObj(n.value)) {
      const tag = String(n.value[f.discriminator]);
      const t = variantObjectIndex(schema, f, tag);
      crumbs.push({ text: tag, node: t >= 0 ? ['templates', t] : n.node });
      if (!n.children.length) return { crumbs, text: '', body: [] };
      if (n.children.length > 1) return { crumbs, text: null, body: n.children };
      n = n.children[0];
      continue;
    }
    if (!n.children.length) return { crumbs, text: scalarText(n), body: [] };
    if (f?.type === 'array') crumbs.push({ text: `×${n.children.length}`, node: n.node });
    return { crumbs, text: null, body: n.children };
  }
};

/** The text of an item's `name` field, to tell array items apart by more than their index */
export const itemTitle = (n: BitNode): string | null => {
  const name = n.children.find((c) => c.label === 'name');
  return name && isText(name) && Array.isArray(name.value) && name.value.length ? name.value.join('') : null;
};

const SUMMARY = 120;

/** What a folded block holds, on one line */
export const blockSummary = (schema: DenseSchema, node: BitNode): string => {
  let out = '';
  const add = (s: string) => (out += s);
  const visit = (n: BitNode, isItem: boolean) => {
    if (out.length > SUMMARY) return;
    const title = isItem ? itemTitle(n) : null;
    if (!isItem) add(`${n.label}: `);
    if (title) return void add(title);
    const { crumbs, text, body } = blockView(schema, n);
    add([crumbs.map((c) => c.text).join(' › '), text].filter(Boolean).join(' '));
    if (body.length) {
      add(crumbs.length ? ' (' : '(');
      list(body);
      add(')');
    }
  };
  const list = (nodes: BitNode[]) =>
    nodes.forEach((c, i) => {
      if (out.length > SUMMARY) return;
      if (i) add(', ');
      visit(c, c.label.startsWith('['));
    });
  list(blockView(schema, node).body);
  return out.length > SUMMARY ? `${out.slice(0, SUMMARY)}…` : out;
};

/**
 * The nodes from the whole state down to `path`. When the data no longer has that path, it ends at the closest
 * part around it that is still there.
 */
export const trailTo = (root: BitNode, path: string | null): BitNode[] => {
  const trail = [root];
  if (!path) return trail;
  for (;;) {
    const next = trail[trail.length - 1].children.find((c) => coversPath(c.dataPath, path));
    if (!next) return trail;
    trail.push(next);
  }
};
