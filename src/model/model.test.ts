import * as densing from 'densing';
import { calculateDenseDataSize, densing as encode, schemaFromJson, type DenseField, type DenseSchema } from 'densing';
import { describe, expect, it } from 'vitest';
import { analyze, charsForBits } from './analyze';
import {
  addDefinition,
  extractDefinition,
  removeDefinition,
  renamePreset,
  updateDefinition,
  usesOf
} from './definitions';
import { schemaToCode } from './codegen';
import { reducer, type State } from './store';
import { defaultFor, reconcile } from './data';
import { examples } from './examples';
import {
  addVariant,
  changeType,
  defaultVariantOf,
  duplicateField,
  fieldTemplate,
  insertField,
  moveField,
  renameVariant,
  setDefaultVariant,
  setVariantTemplate,
  updateField,
  variantNames,
  unwrapField,
  wrapField
} from './ops';
import { getAt, pathKey } from './paths';
import { decodeLink, encodeLink } from './share';
import {
  canHide,
  DEFAULT_LAYOUT,
  equalize,
  MIN_SHARE,
  parseLayout,
  resize,
  togglePanel,
  visiblePanels,
  visibleSizes,
  type Layout
} from './layout';
import {
  canonicalTemplateOrder,
  addVariantTemplate,
  inlineReference,
  makeTemplate,
  removeTemplate,
  removeVariantAt,
  setVariantTemplateAt,
  templateUses,
  withVariantTemplates
} from './templates';
import { layoutBits, layoutTree, type BitNode } from './ribbon';
import { blockSummary, blockView, itemTitle, trailTo } from './state-tree';

const evalCode = (code: string): DenseSchema => {
  const body = code
    .replace(/^import .*$/gm, '')
    .replace(/: Template =/g, ' =')
    .replace(/export const (\w+) =/, 'return');
  const names = Object.keys(densing);
  return new Function(...names, body)(...names.map((n) => (densing as Record<string, unknown>)[n]));
};

describe('examples', () => {
  for (const ex of examples) {
    it(`${ex.id}: analyzes clean`, () => {
      const a = analyze(ex.schema);
      expect([...a.errors.entries()]).toEqual([]);
      expect(a.rootErrors).toEqual([]);
      expect(a.schema).not.toBeNull();
    });

    it(`${ex.id}: codegen round-trips`, () => {
      expect(evalCode(schemaToCode(ex.schema, ex.name))).toEqual(schemaFromJson(canonicalTemplateOrder(ex.schema)));
    });

    it(`${ex.id}: ribbon matches the encoder bit for bit`, () => {
      const a = analyze(ex.schema);
      const segs = layoutBits(a.schema!, ex.data);
      const total = segs.reduce((s, x) => s + x.bits, 0);
      expect(total).toBe(calculateDenseDataSize(a.schema!, ex.data).totalBits);
      expect(encode(a.schema!, ex.data, 'binary').length).toBe(total);
      // segments are contiguous
      segs.forEach((s, i) => i && expect(s.start).toBe(segs[i - 1].start + segs[i - 1].bits));
    });

    it(`${ex.id}: every nested part's bits are its own plus its children's`, () => {
      const a = analyze(ex.schema);
      const tree = layoutTree(a.schema!, ex.data);
      const check = (n: BitNode) => {
        const parts = [...n.segments, ...n.children];
        expect(parts.reduce((s, x) => s + x.bits, 0)).toBe(n.bits);
        // parts follow each other without gaps or overlaps
        parts.reduce((at, x) => (expect(x.start).toBe(at), at + x.bits), n.start);
        n.children.forEach(check);
      };
      check(tree);
      expect(tree.bits).toBe(encode(a.schema!, ex.data, 'binary').length);
      const values = layoutBits(a.schema!, ex.data).filter((s) => s.kind === 'value' || s.kind === 'packed');
      expect(tree.bits - tree.overhead).toBe(values.reduce((s, x) => s + x.bits, 0));
    });

    it(`${ex.id}: reconcile keeps valid data untouched`, () => {
      const a = analyze(ex.schema);
      expect(reconcile(a.schema!, ex.data)).toEqual(ex.data);
    });
  }

  it('device bits are written in field order', () => {
    const ex = examples[0];
    const a = analyze(ex.schema);
    const bits = encode(a.schema!, ex.data, 'binary');
    const [deviceId] = layoutBits(a.schema!, ex.data);
    expect(bits.slice(deviceId.start, deviceId.start + deviceId.bits)).toBe((42).toString(2).padStart(10, '0'));
    expect(encode(a.schema!, ex.data)).toBe('Cqnu');
  });
});

describe('analyze', () => {
  it('marks the node an error belongs to', () => {
    const s: DenseSchema = {
      fields: [{ type: 'object', name: 'o', fields: [{ type: 'int', name: 'x', min: 5, max: 1, defaultValue: 5 }] }]
    };
    const a = analyze(s);
    expect([...a.errors.keys()]).toEqual(['fields[0].fields[0]']);
    expect(a.schema).toBeNull();
  });

  it('flags a union variant without a template on the union', () => {
    const s: DenseSchema = { fields: [{ type: 'union', name: 'u', discriminator: 'type', variants: { a: -1 } }] };
    expect(analyze(s).errors.get('fields[0]')).toEqual(['choose a template for variant "a"']);
  });

  it('flags duplicate names on the later field', () => {
    const s: DenseSchema = { fields: [fieldTemplate('bool', 'a'), fieldTemplate('int', 'a')] };
    expect([...analyze(s).errors.keys()]).toEqual(['fields[1]']);
  });

  it('chars for bits', () => {
    expect(charsForBits(24, 64)).toBe(4);
    expect(charsForBits(0, 64)).toBe(0);
    expect(charsForBits(8, 38)).toBe(2);
  });
});

describe('ops', () => {
  const base = (): DenseSchema => ({
    fields: [
      fieldTemplate('bool', 'a'),
      { type: 'object', name: 'o', fields: [fieldTemplate('int', 'x')] },
      fieldTemplate('enum', 'c')
    ]
  });

  it('moves a field down within a list', () => {
    const r = moveField(base(), ['fields', 0], ['fields'], 3)!;
    expect(r.schema.fields.map((f) => f.name)).toEqual(['o', 'c', 'a']);
    expect(r.path).toEqual(['fields', 2]);
  });

  it('moves a field into a later sibling object', () => {
    const r = moveField(base(), ['fields', 0], ['fields', 1, 'fields'], 1)!;
    expect(r.schema.fields.map((f) => f.name)).toEqual(['o', 'c']);
    expect(getAt(r.schema, r.path).name).toBe('a');
    expect(pathKey(r.path)).toBe('fields[0].fields[1]');
  });

  it('moves a field out of an object', () => {
    const r = moveField(base(), ['fields', 1, 'fields', 0], ['fields'], 0)!;
    expect(r.schema.fields.map((f) => f.name)).toEqual(['x', 'a', 'o', 'c']);
  });

  it('refuses to move a field into itself', () => {
    expect(moveField(base(), ['fields', 1], ['fields', 1, 'fields'], 0)).toBeNull();
  });

  it('duplicates with unique names', () => {
    const r = duplicateField(base(), ['fields', 1])!;
    const copy = getAt(r.schema, r.path);
    expect(copy.name).toBe('o2');
    expect(copy.fields[0].name).toBe('x2');
    expect(analyze(r.schema).errors.size).toBe(0);
  });

  it('wraps and unwraps keeping the data key', () => {
    const s = base();
    const wrapped = wrapField(s, s.fields[0], 'optional');
    expect(wrapped).toMatchObject({ type: 'optional', name: 'a', field: { type: 'bool' } });
    expect(unwrapField(wrapped)).toEqual(s.fields[0]);
  });

  it('changes type keeping ranges and options', () => {
    const s = base();
    expect(changeType({ type: 'int', name: 'n', min: -3, max: 9, defaultValue: 0 }, 'fixed', s)).toMatchObject({
      min: -3,
      max: 9
    });
    // the variants get their templates when the union is placed (withVariantTemplates)
    expect(changeType(s.fields[2], 'union', s)).toMatchObject({
      discriminator: 'type',
      variants: { a: -1, b: -1, c: -1 }
    });
  });

  it('edits union variants as links to templates', () => {
    const made = withVariantTemplates({ fields: [] }, fieldTemplate('union', 'u'));
    let s: DenseSchema = { ...made.schema, fields: [made.field] };
    const at = (): Extract<DenseField, { type: 'union' }> => s.fields[0] as Extract<DenseField, { type: 'union' }>;
    expect(at().variants).toEqual({ a: 0, b: 1 });
    expect(s.templates?.map((t) => t.type)).toEqual(['object', 'object']);

    // a new variant with a new template, renamed and made the default; the tag key renamed
    const added = addVariantTemplate(s, 'c');
    s = updateField(added.schema, ['fields', 0], addVariant(at(), 'c', added.index));
    s = updateField(s, ['fields', 0], setDefaultVariant(renameVariant(at(), 'c', 'z'), 'z'));
    s = updateField(s, ['fields', 0], { ...at(), discriminator: 'kind' });
    expect(variantNames(at())).toEqual(['a', 'b', 'z']);
    expect(defaultVariantOf(at())).toBe('z');

    // b uses a's template; b's own one is removed, and z's index follows
    s = updateField(s, ['fields', 0], setVariantTemplate(at(), 'b', 0));
    s = removeTemplate(s, 1);
    s = insertField(s, ['templates', 0, 'fields'], 0, fieldTemplate('bool', 'flag'));
    expect(at().variants).toEqual({ a: 0, b: 0, z: 1 });
    expect(templateUses(s, 0)).toEqual([
      ['fields', 0, 'variants', 'a'],
      ['fields', 0, 'variants', 'b']
    ]);
    let a = analyze(s);
    expect([...a.errors.keys(), ...a.rootErrors]).toEqual([]);
    const data = { u: { kind: 'b', flag: true } };
    expect(densing.undensing(a.schema!, encode(a.schema!, data))).toEqual(data);
    expect(defaultFor(at(), s)).toEqual({ kind: 'z' });

    // removing variants down to one; a template goes when nothing uses it any more
    s = removeVariantAt(s, ['fields', 0], 'z');
    expect(s.templates).toHaveLength(1);
    s = removeVariantAt(s, ['fields', 0], 'a');
    expect(at()).toEqual({ type: 'union', name: 'u', discriminator: 'kind', variants: { b: 0 } });
    a = analyze(s);
    expect([...a.errors.keys(), ...a.rootErrors]).toEqual([]);
    expect(densing.undensing(a.schema!, encode(a.schema!, data))).toEqual(data);
  });
});

describe('union variant templates', () => {
  it('re-pointing a variant drops its old template when nothing else uses it', () => {
    const made = withVariantTemplates({ fields: [] }, fieldTemplate('union', 'u'));
    let s: DenseSchema = { ...made.schema, fields: [made.field] };
    // b takes a's template: b's own one goes, nothing else moves
    let r = setVariantTemplateAt(s, ['fields', 0], 'b', 0);
    s = r.schema;
    expect(s.fields[0]).toMatchObject({ variants: { a: 0, b: 0 } });
    expect(s.templates).toHaveLength(1);
    expect(r.select).toBeUndefined();
    // a gets a new template, which is selected; the shared one stays for b
    r = setVariantTemplateAt(s, ['fields', 0], 'a', 'new');
    s = r.schema;
    expect(s.fields[0]).toMatchObject({ variants: { a: 1, b: 0 } });
    expect(r.select).toEqual(['templates', 1]);
    const a = analyze(s);
    expect([...a.errors.keys(), ...a.rootErrors]).toEqual([]);
  });
});

describe('data', () => {
  it('reconcile fixes values that no longer fit', () => {
    const s: DenseSchema = schemaFromJson({
      fields: [
        { type: 'int', name: 'n', min: 0, max: 10 },
        { type: 'array', name: 'xs', minLength: 2, maxLength: 3, items: { type: 'bool', name: 'b' } }
      ]
    });
    expect(reconcile(s, { n: 50, xs: [true, true, true, true], gone: 1 })).toEqual({
      n: 0,
      xs: [true, true, true]
    });
    expect(reconcile(s, { n: 4, xs: [] })).toEqual({ n: 4, xs: [false, false] });
  });

  it('defaults terminate for recursive fields', () => {
    const ex = examples.find((e) => e.id === 'expression')!;
    const a = analyze(ex.schema);
    expect(defaultFor(a.schema!.fields[0], a.schema!)).toEqual({ type: 'number', value: 0 });
  });
});

describe('numeric definitions', () => {
  const box = examples.find((e) => e.id === 'box')!;
  const a = analyze(box.schema);

  it('encodes like the densing README', () => {
    expect(encode(a.schema!, { width: 120, height: 40, depth: 800 })).toBe('DwFGQA');
    expect(encode(a.schema!, { $presets: { length: 'm' }, width: 12.5, height: 0.4, depth: 80 })).toBe('icQBQ-gA');
  });

  it('counts the preset header in totals and ranges', () => {
    expect(a.header).toBe(1);
    expect(a.ranges.get('definitions[0]')).toEqual({ min: 1, max: 1 });
    expect(a.ranges.get('fields[0]')).toEqual({ min: 10, max: 14 });
    expect(a.total).toEqual({ min: 31, max: 43 });
  });

  it('ribbon starts with the preset selector and matches the encoder', () => {
    const data = { $presets: { length: 'm' }, width: 12.5, height: 0.4, depth: 80 };
    const segs = layoutBits(a.schema!, data);
    expect(segs[0]).toMatchObject({
      kind: 'preset',
      start: 0,
      bits: 1,
      nodeKey: 'definitions[0]',
      dataPath: '$presets.length'
    });
    expect(segs[1]).toMatchObject({ alsoKeys: ['definitions[0]'], bits: 14 });
    expect(segs.reduce((n, x) => n + x.bits, 0)).toBe(encode(a.schema!, data, 'binary').length);
  });

  it('reconcile adds $presets and resets values the new preset cannot hold', () => {
    expect(reconcile(a.schema!, { width: 120, height: 40, depth: 800 })).toEqual(box.data);
    const switched = reconcile(a.schema!, { ...(box.data as object), $presets: { length: 'm' } });
    expect(switched).toEqual({ $presets: { length: 'm' }, width: 0, height: 40, depth: 0 });
    expect(reconcile(a.schema!, { ...(box.data as object), $presets: { length: 'nope' } }).$presets).toEqual({
      length: 'mm'
    });
  });

  it('codegen uses schemaWithDefinitions and round-trips', () => {
    const code = schemaToCode(box.schema, box.name);
    expect(code).toContain(
      "definition('length', { mm: { min: 0, max: 1000 }, m: { min: 0, max: 100, precision: 0.01 } })"
    );
    expect(code).toContain("referenceNumeric('width', 'length')");
  });

  it('renaming a definition updates its references, removing one leaves them flagged', () => {
    const d = box.schema.definitions![0];
    const renamed = updateDefinition(box.schema, 0, { ...d, name: 'size' });
    expect(usesOf(renamed, 'size')).toHaveLength(3);
    expect(analyze(renamed).schema).not.toBeNull();
    const removed = removeDefinition(box.schema, 0);
    expect(removed.definitions).toBeUndefined();
    expect([...analyze(removed).errors.keys()]).toEqual(['fields[0]', 'fields[1]', 'fields[2]']);
  });

  it('renaming a definition used only inside a template updates the template', () => {
    const schema: DenseSchema = {
      definitions: [{ name: 'coord', presets: { cm: { min: -100, max: 100 } } }],
      templates: [{ type: 'reference_numeric', name: 'x', ref: 'coord' }],
      fields: [{ type: 'reference', name: 'a', ref: 0 }]
    };
    expect(usesOf(schema, 'coord')).toEqual([['templates', 0]]);
    const renamed = updateDefinition(schema, 0, { ...schema.definitions![0], name: 'pos' });
    expect(renamed.templates![0]).toMatchObject({ ref: 'pos' });
    expect(analyze(renamed).schema).not.toBeNull();
  });

  it('flags a bad preset on the definition', () => {
    const d = box.schema.definitions![0];
    const bad = updateDefinition(box.schema, 0, { ...d, presets: { ...d.presets, mm: { min: 10, max: 1 } } });
    expect([...analyze(bad).errors.keys()]).toEqual(['definitions[0]']);
  });

  it('renames presets in place and extracts an int into a definition', () => {
    const d = renamePreset(box.schema.definitions![0], 'mm', 'millimetre');
    expect(Object.keys(d.presets)).toEqual(['millimetre', 'm']);
    expect(d.defaultPreset).toBe('millimetre');
    const s: DenseSchema = { fields: [fieldTemplate('int', 'n')] };
    const r = extractDefinition(s, ['fields', 0], s.fields[0] as never);
    expect(r.schema.fields[0]).toEqual({ type: 'reference_numeric', name: 'n', ref: 'n' });
    const ra = analyze(r.schema);
    expect(ra.schema).not.toBeNull();
    expect(ra.total).toEqual({ min: 8, max: 8 });
    expect(addDefinition(r.schema).name).toBe('length');
  });
});

describe('renames keep the preview preset', () => {
  const box = examples.find((e) => e.id === 'box')!;
  const data = { $presets: { length: 'm' }, width: 12.5, height: 0.4, depth: 80 };
  const state = (): State => {
    const doc = { id: 'd', name: 'Box', schema: box.schema, data, base: 'base64url' as const };
    return { docs: [doc], activeId: 'd', selected: null, past: [], future: [], lastEdit: null };
  };
  const edit = (schema: DenseSchema) => reducer(state(), { type: 'editSchema', schema }).docs[0].data;
  const d = box.schema.definitions![0];

  it('follows a definition rename', () => {
    expect(edit(updateDefinition(box.schema, 0, { ...d, name: 'size' }))).toEqual({ ...data, $presets: { size: 'm' } });
  });

  it('follows a rename of the active preset', () => {
    expect(edit(updateDefinition(box.schema, 0, renamePreset(d, 'm', 'metre')))).toEqual({
      ...data,
      $presets: { length: 'metre' }
    });
  });

  it('leaves adding and removing to reconcile', () => {
    const added = edit(addDefinition(box.schema).schema) as Record<string, unknown>;
    expect(added.$presets).toEqual({ length: 'm', length2: 'coarse' });
    const removed = edit(updateDefinition(box.schema, 0, { ...d, presets: { mm: d.presets.mm } })) as Record<
      string,
      unknown
    >;
    expect(removed).toEqual({ $presets: { length: 'mm' }, width: 0, height: 0, depth: 80 });
  });
});

describe('templates', () => {
  const ex = (id: string) => examples.find((e) => e.id === id)!;
  const enc = (schema: DenseSchema, data: unknown) => encode(schemaFromJson(schema), data as object);

  it('encode like the densing README', () => {
    expect(enc(ex('pose').schema, ex('pose').data)).toBe('iZLCij6H0O2');
    expect(enc(ex('expression').schema, ex('expression').data)).toBe('kAUAMAI');
  });

  it('ribbon walks references and tags their bits with the reference field', () => {
    const a = analyze(ex('pose').schema);
    const segs = layoutBits(a.schema!, ex('pose').data);
    expect(segs).toHaveLength(6);
    expect(segs[0]).toMatchObject({
      nodeKey: 'templates[0].fields[0]',
      dataPath: 'position.x',
      alsoKeys: ['fields[0]']
    });
    expect(segs[3]).toMatchObject({ dataPath: 'rotation.x', alsoKeys: ['fields[1]'] });
  });

  it('codegen declares templates, lazily when they refer to themselves or come later', () => {
    const code = schemaToCode(ex('expression').schema, 'Expression');
    expect(code).toContain("import type { Template } from 'densing';");
    expect(code).toContain('const expr: Template = template(');
    // union variants are templates; `binary` is a densing export, so the template gets another name
    expect(code).toContain("union('expr', 'type', {\n  number: () => number,\n  add: () => binaryTemplate,");
    expect(code).toContain("reference('left', expr)");
    expect(code).toContain("schema(\n  reference('expr', expr)\n)");
    // templates stored out of first-use order still generate the same schema
    const s: DenseSchema = {
      templates: [
        { type: 'object', name: 'b', fields: [{ type: 'int', name: 'y', min: 0, max: 3, defaultValue: 0 }] },
        { type: 'object', name: 'a', fields: [{ type: 'reference', name: 'inner', ref: 0 }] }
      ],
      fields: [
        { type: 'reference', name: 'p', ref: 1 },
        { type: 'reference', name: 'q', ref: 0 }
      ]
    };
    expect(canonicalTemplateOrder(s).templates!.map((t) => t.name)).toEqual(['a', 'b']);
    expect(evalCode(schemaToCode(s, 'Order'))).toEqual(schemaFromJson(canonicalTemplateOrder(s)));
  });

  it('make template and inline keep the data and the encoding', () => {
    const net = ex('network');
    const made = makeTemplate(net.schema, ['fields', 0])!;
    expect(made.schema.fields[0]).toEqual({ type: 'reference', name: 'network', ref: 0 });
    expect(made.schema.templates![0].name).toBe('network');
    expect(enc(made.schema, net.data)).toBe(enc(net.schema, net.data));
    const back = inlineReference(made.schema, ['fields', 0]);
    expect(back.templates).toBeUndefined();
    expect(enc(back, net.data)).toBe(enc(net.schema, net.data));
    // a recursive template stays while the templates of its own variants still use it
    const inlinedExpr = inlineReference(ex('expression').schema, ['fields', 0]);
    expect(inlinedExpr.templates?.map((t) => t.name)).toEqual(['expr', 'number', 'binary']);
    expect(enc(inlinedExpr, ex('expression').data)).toBe('kAUAMAI');
  });

  it('removeTemplate keeps every other ref on its own template', () => {
    const t = (name: string): DenseSchema['fields'][number] => ({
      type: 'object',
      name,
      fields: [{ type: 'bool', name: 'on', defaultValue: false }]
    });
    const s: DenseSchema = {
      templates: [t('a'), t('b'), t('c')],
      fields: [
        { type: 'reference', name: 'x', ref: 0 },
        { type: 'reference', name: 'y', ref: 1 },
        { type: 'reference', name: 'z', ref: 2 }
      ]
    };
    const r = removeTemplate(s, 1);
    expect(r.templates!.map((x) => x.name)).toEqual(['a', 'c']);
    expect(r.fields.map((f) => (f as { ref: number }).ref)).toEqual([0, -1, 1]);
    expect(templateUses(r, 1)).toEqual([['fields', 2]]);
    expect([...analyze(r).errors.keys()]).toEqual(['fields[1]']);
  });

  it('flags template problems on their own node', () => {
    const s: DenseSchema = {
      templates: [{ type: 'bool', name: 'unused', defaultValue: false }],
      fields: [{ type: 'int', name: 'a', min: 0, max: 3, defaultValue: 0 }]
    };
    let a = analyze(s);
    expect([...a.errors.keys()]).toEqual(['templates[0]']);
    expect(a.rootErrors).toEqual([]);
    a = analyze({
      ...s,
      fields: [...s.fields, { type: 'reference', name: 'r', ref: 0 }, { type: 'reference', name: 'gone', ref: 5 }]
    });
    expect([...a.errors.keys()]).toEqual(['fields[2]']);
    expect(a.rootErrors).toEqual([]);
  });
});

describe('links', () => {
  for (const ex of examples) {
    it(`${ex.id}: round-trips name, schema and data`, () => {
      const schema = schemaFromJson(ex.schema);
      const decoded = decodeLink(encodeLink(ex.name, schema, ex.data));
      expect(decoded).toMatchObject({ ok: true, name: ex.name });
      if (!decoded?.ok) throw new Error('not decoded');
      expect(decoded.schema).toEqual(schema);
      expect(decoded.data).toEqual(reconcile(schema, ex.data));
    });
  }

  it('reports a broken link instead of throwing, and ignores other hashes', () => {
    expect(decodeLink('#s=%%%garbage&d=AA')).toMatchObject({ ok: false });
    expect(decodeLink('')).toBeNull();
    expect(decodeLink('#section-2')).toBeNull();
  });

  it('opening the same link twice reuses the document', () => {
    const pose = examples.find((e) => e.id === 'pose')!;
    const schema = schemaFromJson(pose.schema);
    const doc = { id: 'd', name: 'Mine', schema: pose.schema, data: pose.data, base: 'base64url' as const };
    const state: State = { docs: [doc], activeId: 'd', selected: null, past: [], future: [], lastEdit: null };
    const data = { position: { x: 0, y: 0, z: 0 }, rotation: { x: 1, y: 1, z: 1 } };
    const next = reducer(state, { type: 'openShared', name: 'Pose', schema, data });
    expect(next.docs).toHaveLength(1);
    expect(next.docs[0].data).toEqual(data);
  });
});

describe('nested bits', () => {
  // a small expression language: `any` only says which type follows, like `Any › number › literal`
  const schema = schemaFromJson({
    definitions: [{ name: 'Size', presets: { small: { min: 0, max: 7 }, large: { min: 0, max: 255 } } }],
    templates: [
      { type: 'union', name: 'any', discriminator: 'type', variants: { number: 1, list: 2 } },
      { type: 'object', name: 'any number', fields: [{ type: 'reference', name: 'value', ref: 3 }] },
      {
        type: 'object',
        name: 'list',
        fields: [
          {
            type: 'array',
            name: 'items',
            minLength: 0,
            maxLength: 7,
            items: { type: 'reference', name: 'item', ref: 0 }
          }
        ]
      },
      { type: 'union', name: 'number', discriminator: 'type', variants: { literal: 4, sum: 5 } },
      { type: 'object', name: 'literal', fields: [{ type: 'reference_numeric', name: 'value', ref: 'Size' }] },
      {
        type: 'object',
        name: 'sum',
        fields: [
          { type: 'reference', name: 'a', ref: 3 },
          { type: 'reference', name: 'b', ref: 3 }
        ]
      }
    ],
    fields: [
      {
        type: 'array',
        name: 'cells',
        minLength: 0,
        maxLength: 7,
        items: {
          type: 'object',
          name: 'cell',
          fields: [
            {
              type: 'enum_array',
              name: 'name',
              enum: { type: 'enum', name: 'char', options: ['a', 'b', 'c'] },
              minLength: 0,
              maxLength: 7
            },
            { type: 'optional', name: 'note', field: { type: 'int', name: 'note', min: 0, max: 3 } },
            { type: 'reference', name: 'expr', ref: 0 }
          ]
        }
      }
    ]
  } as unknown as DenseSchema);
  const literal = (value: number) => ({ type: 'literal', value });
  const number = (value: unknown) => ({ type: 'number', value });
  const data = {
    $presets: { Size: 'small' },
    cells: [
      { name: ['a', 'b'], note: 2, expr: number(literal(5)) },
      { name: [], note: null, expr: number({ type: 'sum', a: literal(1), b: literal(2) }) },
      { name: ['c'], note: null, expr: { type: 'list', items: [number(literal(3)), { type: 'list', items: [] }] } }
    ]
  };
  const tree = layoutTree(schema, data);
  const at = (path: string) => trailTo(tree, path).at(-1)!;
  const heading = (path: string) => {
    const v = blockView(schema, at(path));
    return [v.crumbs.map((c) => c.text).join(' › '), v.text, v.body.map((n) => n.dataPath)];
  };

  it('starts with the presets and adds up to the encoded size', () => {
    expect(tree.children.map((n) => [n.label, n.bits])).toEqual([
      ['presets', 1],
      ['cells', encode(schema, data, 'binary').length - 1]
    ]);
  });

  it('joins wrappers that hold one value into one heading', () => {
    expect(heading('cells[0].expr')).toEqual(['number › literal', '5', []]);
    expect(heading('cells[1].expr')).toEqual([
      'number › sum',
      null,
      ['cells[1].expr.value.a', 'cells[1].expr.value.b']
    ]);
    expect(heading('cells[2].expr')).toEqual(['list › ×2', null, ['cells[2].expr.items[0]', 'cells[2].expr.items[1]']]);
  });

  it('points each part of a heading at the template it comes from', () => {
    expect(blockView(schema, at('cells[0].expr')).crumbs.map((c) => pathKey(c.node))).toEqual([
      'templates[1]',
      'templates[4]'
    ]);
    expect(pathKey(at('cells[0].expr').declared)).toBe('fields[0].items.fields[2]');
  });

  it('writes text, absent and empty values as words', () => {
    expect(heading('cells[0].name')).toEqual(['', '"ab"', []]);
    expect(heading('cells[1].name')).toEqual(['', '""', []]);
    expect(heading('cells[0].note')).toEqual(['', '2', []]);
    expect(heading('cells[1].note')).toEqual(['', 'none', []]);
    expect(heading('cells[2].expr.items[1]')).toEqual(['list', 'empty', []]);
  });

  it('titles items by their name and sums up a folded block', () => {
    expect([0, 1, 2].map((i) => itemTitle(at(`cells[${i}]`)))).toEqual(['ab', null, 'c']);
    expect(blockSummary(schema, at('cells[1]'))).toBe(
      'name: "", note: none, expr: number › sum (a: literal 1, b: literal 2)'
    );
    expect(blockSummary(schema, tree)).toMatch(/^presets: \(Size: small\), cells: ×3 \(ab, /);
  });

  it('zooms to a part, or to what is left around it once it is gone', () => {
    const labels = (path: string | null) => trailTo(tree, path).map((n) => n.label);
    expect(labels(null)).toEqual(['state']);
    expect(labels('cells[1].expr')).toEqual(['state', 'cells', '[1]', 'expr']);
    expect(labels('cells[1].expr.gone.a')).toEqual(['state', 'cells', '[1]', 'expr']);
    expect(labels('cells[7].expr')).toEqual(['state', 'cells']);
    expect(labels('cells[10]')).toEqual(['state', 'cells']);
  });
});

describe('panel layout', () => {
  const sum = (l: Layout) => Object.values(visibleSizes(l)).reduce((s, x) => s + (x ?? 0), 0);

  it('resizing keeps both sides at or above the minimum and the total at 1', () => {
    let l = resize(DEFAULT_LAYOUT, 'structure', 'inspector', 0.9);
    expect(visibleSizes(l).inspector).toBeCloseTo(MIN_SHARE);
    expect(sum(l)).toBeCloseTo(1);
    l = resize(l, 'structure', 'inspector', -5);
    expect(visibleSizes(l).structure).toBeCloseTo(MIN_SHARE);
    expect(visibleSizes(l).side).toBeCloseTo(visibleSizes(DEFAULT_LAYOUT).side!);
    expect(sum(l)).toBeCloseTo(1);
  });

  it('never hides the last panel, and showing a panel restores its share', () => {
    let l = togglePanel(DEFAULT_LAYOUT, 'inspector');
    expect(visiblePanels(l)).toEqual(['structure', 'side']);
    expect(sum(l)).toBeCloseTo(1);
    l = togglePanel(l, 'structure');
    expect(visiblePanels(l)).toEqual(['side']);
    expect(canHide(l, 'side')).toBe(false);
    expect(togglePanel(l, 'side')).toBe(l);
    l = togglePanel(togglePanel(l, 'structure'), 'inspector');
    expect(visibleSizes(l)).toEqual(visibleSizes(DEFAULT_LAYOUT));
  });

  it('resizing with a hidden panel leaves the hidden share alone', () => {
    const hidden = togglePanel(DEFAULT_LAYOUT, 'inspector');
    const l = resize(hidden, 'structure', 'side', 0.1);
    expect(l.sizes.inspector).toBe(DEFAULT_LAYOUT.sizes.inspector);
    expect(sum(l)).toBeCloseTo(1);
    expect(visibleSizes(equalize(l, 'structure', 'side'))).toEqual({ structure: 0.5, side: 0.5 });
  });

  it('falls back to the default for a corrupt or impossible saved layout', () => {
    expect(parseLayout('{not json')).toBe(DEFAULT_LAYOUT);
    expect(parseLayout(JSON.stringify({ sizes: { structure: -1, inspector: 1, side: 1 } }))).toBe(DEFAULT_LAYOUT);
    expect(parseLayout(null)).toBe(DEFAULT_LAYOUT);
    const allHidden = parseLayout(JSON.stringify({ ...DEFAULT_LAYOUT, hidden: ['structure', 'inspector', 'side'] }));
    expect(allHidden.hidden).toEqual([]);
    const saved = { ...DEFAULT_LAYOUT, hidden: ['inspector'], bitsHeight: 240, closedSections: ['bits'] };
    expect(parseLayout(JSON.stringify(saved))).toEqual(saved);
  });

  it('remembers how the bits are drawn; older and unknown values draw the stream', () => {
    const stored = (bitsView: unknown) => parseLayout(JSON.stringify({ ...DEFAULT_LAYOUT, bitsHeight: 240, bitsView }));
    expect(stored('nested')).toEqual({ ...DEFAULT_LAYOUT, bitsHeight: 240, bitsView: 'nested' });
    expect(stored(undefined)).toEqual({ ...DEFAULT_LAYOUT, bitsHeight: 240 });
    expect(stored('sideways').bitsView).toBe('stream');
  });
});
