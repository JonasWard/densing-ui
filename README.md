# densing builder

A visual schema builder for [densing](https://github.com/JonasWard/densing) (0.5.0): build a schema as a tree and see what every field costs, bit by bit.

## What it does

- **Outline tree.** Add fields of any densing type, rename them, and drag them to reorder or to nest them in objects and templates. Wrap a field in an optional, array or object, or unwrap it. Keyboard: `↑↓` select, `Alt ↑↓` reorder, `Ctrl D` duplicate, `Del` remove, `Enter` rename, `Ctrl Z` / `Ctrl Shift Z` undo/redo.
- **Inspector with costs.** Each field shows its bit range. Integers and fixed-point fields show how many values the range has, how many fit in its bits, and a one-click "use the full N bits" when the top of the range is free. Fixed-point precision options are labelled with their bit cost. Enums say how many more options fit. Enum arrays compare packed and unpacked size. Union variants show their size each (tag included).
- **Templates.** A template is a shape defined once, below the fields in the structure, and used by any number of "Template" fields; it never appears in the data itself. Templates can refer to themselves, which is how recursive shapes (like the expression tree) are built. "Make template" turns any field into a template plus a reference to it, "Inline" goes back, and the template's inspector lists every field that uses it. Editing a template changes all of them.
- **Unions.** A union stores its variant's name under the tag key, next to that variant's fields. Each variant is a link to an object template (`when add → binary`), so several variants, or several unions, can share one shape. The union's inspector renames variants, picks the default, sets the tag key, and points each variant at a template (or a new one); a variant's fields are edited in its template. Variants may be down to one (0 tag bits).
- **Schemas from densing 0.4** load as they are: documents in local storage, imported files and links are converted on load. Pointers become templates, and old-style unions (an enum tag plus the fields of each variant) get one template per variant. The data and the encoded strings stay the same.
- **Shared numbers.** A numeric definition holds a range once, with one or more presets (say mm and m). Any number of "shared number" fields use it, and each payload picks a preset in its header, which costs `log₂(presets)` bits. Definitions sit at the top of the structure. Their inspector edits presets and the default preset, and shows the bit cost of each preset and which fields use the definition. "Share range" turns an integer or fixed field into a definition. The preview form has a preset picker per definition; switching keeps the values that still fit. Renaming a definition or preset keeps the preview's choice.
- **Bit ribbon.** Every bit the preview data encodes to, in encoder order and coloured by field. Bits are grouped under the base64url character they become. Preset choices, presence bits, length prefixes and union tags are striped. Hovering a bit, a legend entry, a tree row or a form row highlights the same field everywhere.
- **Stream or nested.** A switch in the bits area draws the same encoded data as the ribbon or as blocks nested like the data. Each block shows its values, its bits and its share of the part around it; the striped part of the bar is tags, lengths, presence and presets. Unions that only wrap one value join its heading (`Grid2 › cell 0`), names and variants open their schema node in the inspector, and `⤢` zooms in on a block. The zoomed part stays lit in the ribbon. The choice is remembered in your browser.
- **Try it.** A form generated from the schema, the encoded string (base64url, QR-safe base45 or binary), a QR code, and paste-to-decode. When you edit the schema, preview values that still fit are kept.
- **Diagnostics.** Problems from `schemaFromJson` and `validateSchema` (bad ranges, duplicate names, missing or endless templates, variants without a template) are marked on the field they belong to. You can keep editing; the preview pauses until the schema is valid.
- **Export.** TypeScript builder code (`schema(int(...), ...)`), generated types (`generateTypes`), schema JSON, and `densing-cli` commands. Import accepts schema JSON, pasted or as a file.

**Links.** While the schema is valid, the address bar holds a link to it: the name, the schema packed with `densingSchema`, and the preview data encoded with it (`#n=…&s=…&d=…`). "Copy link" in the toolbar copies it, and the Export panel's Link tab shows how long it is. Opening a link adds the schema to your documents, or switches to the one you already have. A broken link shows a message and changes nothing.

Schemas are saved in your browser's local storage.

## Develop

```bash
bun install
bun dev          # http://localhost:5173/densing-ui/
bun run test     # model tests: ops, diagnostics, codegen round-trip, bit layout vs encoder
bun run lint
bun run build
```

Pushes to `main` deploy to GitHub Pages (`.github/workflows/deploy.yml`).

## Layout

```
src/
  model/            pure logic, unit tested
    paths.ts        addressing nodes in the schema JSON (fields[0].fields[1], templates[2])
    definitions.ts  numeric definitions: presets, header bits, renames, Share range
    templates.ts    templates: make / inline / remove (refs and variants follow), canonical order, variant templates
    migrate.ts      schemas from densing 0.4 (pointers, old unions) converted on load
    share.ts        links: schema and data in the URL hash
    ops.ts          insert / move / duplicate / wrap / change type / union variant names and default
    analyze.ts      per-node errors and bit ranges, built on densing's own checks
    ribbon.ts       the bit layout of a value, nested and in encoder order
    state-tree.ts   how nested bits are drawn: headings, summaries, zoom
    data.ts         defaults per field, fitting preview data to an edited schema
    codegen.ts      schema → TypeScript builder code
    store.ts        reducer with undo/redo and local storage
    examples.ts
  components/       OutlineTree, Inspector, BitsPanel (BitRibbon, NestedBits), Playground, DataForm, ExportPanel, Toolbar
```

The schema JSON is the editor's only state; it goes straight into densing's API (`schemaFromJson`, `validateSchema`, `getDenseFieldBitWidthRange`, `densing`, `undensing`, `generateTypes`).

## Ideas for later

- Infer a schema from sample JSON
- A bit budget (e.g. "fits in 20 URL characters"), with a warning when the maximum size goes over it
