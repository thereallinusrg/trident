# Message status icons

The icons Threema Desktop shows for a sent message's status (`Indicator.svelte`, `helpers.ts`): Material Symbols
Outlined `file_upload`, `mail`, `move_to_inbox` and `visibility`, from
[google/material-design-icons](https://github.com/google/material-design-icons) (Apache-2.0). Rendered white at
64 px so Silica's `HighlightImage` can tint them (Qt 5.6 on the phone has no SVG image plugin):

    sed 's/<path /<path fill="#ffffff" /' NAME_24px.svg | rsvg-convert -w 64 -h 64 -o NAME.png
