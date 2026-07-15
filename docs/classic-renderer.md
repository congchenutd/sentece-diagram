# Reed-Kellogg classic renderer + view toggle

## Goal

Draw a sentence's grammar in the classic **Reed-Kellogg** style (horizontal
baseline, crossing / sitting / leaning dividers, slanted modifiers, prepositional
phrases hanging on stems, forked compounds, stacked subordinate clauses) instead
of only the color-coded dagre tree. Keep the tree as a second view, selectable in
the UI. Default view: Reed-Kellogg.

## Decisions (settled with the user)

- **Default view:** Reed-Kellogg.
- **Engine:** rewrite from scratch (the old `layout()` was rejected as "weird").
  Delete the dead `layout()` + its helpers so there is one Reed-Kellogg engine.
- **Modifier / preposition words:** written along their slanted line (authentic).
  Easy to flip to horizontal later.

## Pieces

1. **`rkLayout(clause)`** — new pure-geometry engine (runs in Node too).
   Bottom-up *measure-then-place*: every unit lays out into a `Block` reporting
   baseline width, above/below extents, and (for clauses) the subject|verb
   divider x. Parents compose blocks by translation, so nothing overlaps.
   Emits primitives `{kind:"line", x1,y1,x2,y2, dashed}` and
   `{kind:"text", x,y, text, size, anchor, angle, pos}` — `pos` drives color.

   Constructs: subject|verb (crossing divider), direct object (sitting divider),
   subject complement (leaning line), modifiers (slanted, side by side), prep
   phrases (stem → object line, recursive, side by side), indirect object (stem
   under the verb), compound subject/verb/object (fork + dashed coordinator),
   adverb/relative/noun clauses (own baseline below, dashed connector), and a
   compound sentence `{conj, clauses}` (stacked baselines joined at the verbs).

   **Fix vs. old engine:** a head's slot width = `max(word, dependents laid side
   by side)`; phrases sit side by side, not in a diagonal staircase; text is
   nudged off its line so glyphs are not struck through.

2. **`renderRK(laidOut)`** — draws the prims as SVG `<line>` / `<text>` (rotation
   + POS color class). Existing tree `render()` is untouched.

3. **POS colors** — reuse the 8-color palette (verb/noun/pronoun/adjective/
   adverb/determiner/preposition/conjunction) as text fills via `.rk-word-<pos>`.

4. **UI toggle** — segmented control (Reed-Kellogg | Tree) above the diagram,
   default Reed-Kellogg. `diagram(sentence, style)` picks the layout; `run()`
   picks the renderer and re-renders on toggle.

5. **Housekeeping** — update `SKILL.md` verify snippet and `README.md` for both
   layouts.

## Verification

Cannot see rendered output (sandbox blocks browsers). In Node: finite viewBox and
no overlapping text boxes across all Claude parses + heuristic test sentences;
keep the analyzer tests green. Then user reloads and screenshots.
