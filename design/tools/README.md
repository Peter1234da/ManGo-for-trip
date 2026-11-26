# Screen converter

Regenerates `components/mango/screens/*Screen.tsx` from `design/mango-design-system/screens/*.dc.html`
(every screen except Main and TripShelf, which have logic and are written by hand).

```bash
python3 design/tools/dc2tsx2.py design/mango-design-system/screens design/mango-design-system/tokens/tokens.css components/mango/screens components/mango/icon-paths.ts Chat ChatEdit Discover Canvas Place Today Share Profile Settings Memory
```

`dc2tsx.py` parses the screens and maps attributes, styles and tokens (`--x` → `--mg-x`);
`dc2tsx2.py` maps `mg-*` markup onto the components in `components/mango/`.
