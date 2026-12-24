# Sardonyx design reference

The source files of the Sardonyx design canvas (as of 2026-12-23), one per board:

| File | Board |
| --- | --- |
| `Main.dc.html` | Library list |
| `Cards.dc.html` | Cards list |
| `CardsLight.dc.html` | Cards list in the light theme |
| `PhoneList.dc.html` | Library list on a phone |
| `Lorebooks.dc.html` | Lorebooks list |
| `Lorebook.dc.html` | Lorebook page |
| `Media.dc.html` | Media page |
| `Card.dc.html` | Card page, with its gallery |
| `PhoneCard.dc.html` | Card page on a phone |
| `canvas.json` | Board titles, sizes and order |

They are read as source, not opened in a browser: the canvas runtime they load
(`support.js`) is not part of this repository. Markup is plain HTML with inline
styles; `{{…}}` are template values filled by the class at the bottom of each file.
The pictures are placeholders, and so are the names and texts.

What the design aims for:

- Dense: small controls and small gaps on wide screens, larger touch targets on
  phones.
- Neutral greys around the pictures; red only for the title bar, the main button
  and what is selected.
- The title bar looks clearly different from the page below it.
- Tiles are always 3:4. Portraits fill them; landscape, square and very
  long pictures keep their shape and are shown whole.
- Few boxes: a side column is one surface, split by lines. Plain titles, no
  capital labels, no decoration.

This is a direction, not a spec. Follow its layout, hierarchy, type and colour
roles; build with the client's components and tokens, never copy its markup or
inline styles. The app loads no web fonts: where a board names Inter or
Newsreader, use the client's own sans and serif. Where it disagrees with PLAN.md
or a brief, those win.

Do not edit these files. A newer design replaces them all and updates the
date above.
