import { calculateDenseFieldBitWidth, type DenseField, type DenseSchema } from 'densing';
import { activePresetName, definitionsOf, PRESETS_KEY, selectorBits } from './definitions';
import { bitsForStates, variantNames } from './ops';
import { pathKey, type NodePath } from './paths';
import { variantFields, variantObjectIndex } from './templates';

export type SegmentKind = 'value' | 'presence' | 'length' | 'tag' | 'packed' | 'preset';

export interface Segment {
  start: number;
  bits: number;
  kind: SegmentKind;
  /** schema node this segment belongs to (template bodies and union variants resolve to their templates) */
  nodeKey: string;
  node: NodePath;
  /** data path in densing's grammar: `colors[1].r`, `expr.left.type` */
  dataPath: string;
  label: string;
  /** the value as written, for tooltips */
  value: string;
  /**
   * other nodes these bits belong to: the reference fields and unions they were reached through, and
   * for shared numbers the definition they are encoded with (`definitions[0]`)
   */
  alsoKeys: string[];
}

/** One value of the data with the bits it takes; optionals and references are part of the value they hold */
export interface BitNode {
  /** field name, or `[i]` for an array item */
  label: string;
  dataPath: string;
  /** where the field is declared in the schema */
  declared: NodePath;
  /** the node that gives it its shape: the template for a reference, else `declared` */
  node: NodePath;
  /** the shape at `node`; `null` for the whole state and its presets, which are not fields */
  field: DenseField | null;
  value: unknown;
  start: number;
  /** its own segments plus its children's */
  bits: number;
  /** the part of `bits` that is not values: presets, presence bits, lengths and tags */
  overhead: number;
  /** its own bits, written before its children's */
  segments: Segment[];
  children: BitNode[];
}

const isOverhead = (kind: SegmentKind) => kind !== 'value' && kind !== 'packed';

/** The bits `densing(schema, data)` writes, nested like the data and in the same order as the encoder */
export const layoutTree = (schema: DenseSchema, data: unknown): BitNode => {
  let cursor = 0;
  const open = (
    label: string,
    dataPath: string,
    declared: NodePath,
    field: DenseField | null,
    value: unknown
  ): BitNode => ({
    label,
    dataPath,
    declared,
    node: declared,
    field,
    value,
    start: cursor,
    bits: 0,
    overhead: 0,
    segments: [],
    children: []
  });
  const push = (n: BitNode, seg: Omit<Segment, 'start' | 'nodeKey'>) => {
    if (seg.bits > 0) n.segments.push({ ...seg, start: cursor, nodeKey: pathKey(seg.node) });
    cursor += seg.bits;
    if (isOverhead(seg.kind)) n.overhead += seg.bits;
  };
  const close = (n: BitNode, parent: BitNode) => {
    n.bits = cursor - n.start;
    parent.overhead += n.overhead;
    parent.children.push(n);
  };

  const root = open('state', '', [], null, data);
  // header: the active preset of every definition, in definition order
  const presets = (data as Record<string, unknown>)?.[PRESETS_KEY] as Record<string, unknown> | undefined;
  const definitions = definitionsOf(schema);
  if (definitions.length) {
    const header = open('presets', PRESETS_KEY, [], null, presets);
    definitions.forEach((d, i) => {
      const dataPath = `${PRESETS_KEY}.${d.name}`;
      const active = activePresetName(d, presets);
      const n = open(d.name, dataPath, ['definitions', i], null, active);
      push(n, {
        bits: selectorBits(d),
        kind: 'preset',
        node: ['definitions', i],
        dataPath,
        label: `${d.name} preset`,
        value: JSON.stringify(active),
        alsoKeys: []
      });
      close(n, header);
    });
    close(header, root);
  }

  const child = (
    parent: BitNode,
    label: string,
    field: DenseField,
    node: NodePath,
    value: unknown,
    dataPath: string,
    via: string[]
  ) => {
    const n = open(label, dataPath, node, field, value);
    visit(n, field, node, value, dataPath, via);
    close(n, parent);
  };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const visit = (n: BitNode, field: DenseField, node: NodePath, value: any, dataPath: string, via: string[]) => {
    n.field = field;
    n.node = node;
    const emit = (
      bits: number,
      kind: SegmentKind,
      label: string,
      shown: string,
      path = dataPath,
      extra: string[] = []
    ) => push(n, { bits, kind, node, dataPath: path, label, value: shown, alsoKeys: [...via, ...extra] });
    switch (field.type) {
      case 'bool':
      case 'int':
      case 'fixed':
      case 'enum':
        emit(calculateDenseFieldBitWidth(field, value), 'value', field.name, JSON.stringify(value));
        break;
      case 'reference_numeric': {
        const i = definitions.findIndex((d) => d.name === field.ref);
        emit(
          calculateDenseFieldBitWidth(field, value, schema, presets),
          'value',
          field.name,
          JSON.stringify(value),
          dataPath,
          [pathKey(['definitions', i])]
        );
        break;
      }
      case 'optional': {
        const present = value !== null && value !== undefined;
        emit(1, 'presence', `${field.name}?`, present ? 'present' : 'absent');
        if (present) visit(n, field.field, [...node, 'field'], value, dataPath, via);
        break;
      }
      case 'array': {
        const items: unknown[] = Array.isArray(value) ? value : [];
        emit(
          bitsForStates(field.maxLength - field.minLength + 1),
          'length',
          `${field.name}.length`,
          String(items.length)
        );
        items.forEach((item, i) => child(n, `[${i}]`, field.items, [...node, 'items'], item, `${dataPath}[${i}]`, via));
        break;
      }
      case 'enum_array': {
        const items: string[] = Array.isArray(value) ? value : [];
        const lengthBits = bitsForStates(field.maxLength - field.minLength + 1);
        emit(lengthBits, 'length', `${field.name}.length`, String(items.length));
        emit(calculateDenseFieldBitWidth(field, items) - lengthBits, 'packed', field.name, items.join(','));
        break;
      }
      case 'object':
        field.fields.forEach((f, i) =>
          child(n, f.name, f, [...node, 'fields', i], value?.[f.name], `${dataPath}.${f.name}`, via)
        );
        break;
      case 'union': {
        const tag = value?.[field.discriminator];
        emit(
          bitsForStates(variantNames(field).length),
          'tag',
          `${field.name}.${field.discriminator}`,
          JSON.stringify(tag),
          `${dataPath}.${field.discriminator}`
        );
        if (typeof tag !== 'string' || !(tag in field.variants)) break;
        // the variant's fields are drawn under its template, reached through this union
        const t = variantObjectIndex(schema, field, tag);
        variantFields(schema, field, tag).forEach((f, i) =>
          child(n, f.name, f, ['templates', t, 'fields', i], value?.[f.name], `${dataPath}.${f.name}`, [
            ...via,
            pathKey(node)
          ])
        );
        break;
      }
      case 'reference': {
        const target = schema.templates?.[field.ref];
        if (target) visit(n, target, ['templates', field.ref], value, dataPath, [...via, pathKey(node)]);
        break;
      }
    }
  };

  schema.fields.forEach((f, i) =>
    child(root, f.name, f, ['fields', i], (data as Record<string, unknown>)?.[f.name], f.name, [])
  );
  root.bits = cursor;
  return root;
};

/** Every segment of a node and what is nested in it, in encoder order */
export const segmentsOf = (tree: BitNode): Segment[] => {
  const out: Segment[] = [];
  const visit = (n: BitNode) => {
    for (const s of n.segments) out.push(s);
    n.children.forEach(visit);
  };
  visit(tree);
  return out;
};

/** Lay out the bits `densing(schema, data)` writes, in the same order as the encoder */
export const layoutBits = (schema: DenseSchema, data: unknown): Segment[] => segmentsOf(layoutTree(schema, data));
