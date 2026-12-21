# Magnific icon snapshot

- Source sprite: https://www.magnific.com/svg-sprite/sprite/132eb6060f3bd56d8d6376e0034025dc.svg
- Snapshot date: 2026-11-27
- Icons: 736 symbols

## Contents

- `sprite.svg` — complete symbol sprite for `<use>` references.
- `icons/` — 736 standalone SVG files named by the original symbol id.
- `logos/` — Magnific wordmark, mark, AI mark, and one-mark variants.
- `manifest.json` — name, viewBox, file path, byte size, and SHA-256.
- `gallery.html` — searchable local preview of all icons.

## React usage

```tsx
import { MagnificIcon } from '@/components/ui/magnific-icon'

<MagnificIcon name="plus" className="size-4" />
<MagnificIcon name="magnific-logo" size={24} title="Magnific" />
```

`MagnificIcon` references the public sprite and inherits `currentColor`; it does
not replace or change the existing Phosphor icons. The full `MagnificIconName`
union is exported from `apps/web/src/components/ui/magnific-icon-names.ts`.

## Rights

This is a snapshot of assets served by Magnific. Icon and brand-mark rights
remain with Magnific/Freepik and their respective owners. No separate license
is granted by this snapshot; confirm distribution rights before using it in a
released product.
