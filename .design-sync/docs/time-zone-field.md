---
category: Forms
keywords: time zone, iana, input, datalist, debounce, form
---

# TimeZoneField

A free-text IANA time zone input with its eyebrow `label`, an optional
`description` helper line, and `suggestions` offered through a `datalist`, so
the common zones need no typing and any other zone can still be typed.

`value` and the zone `onChange` reports are `effect`
`DateTime.TimeZone.Named`s; `suggestions` are names. What is typed is the
field's own draft. `onChange(timeZone)` runs only with the zone the runtime
makes of the typed name, 400ms (`TIME_ZONE_COMMIT_DELAY_MS`) after the last
keystroke, or at once on blur or Enter. A name not recognized by then is
marked `aria-invalid` with a danger `Notice` under the input, and the caller
keeps the last zone that was recognized; a name still being typed is not
flagged. A zone with `value`'s id is not reported. A
`value` changed from outside replaces the draft and drops a pending report; a
report echoing back leaves what has been typed alone, however late it lands.
