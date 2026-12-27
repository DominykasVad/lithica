/**
 * The element names that count as HTML in card text. Card writers also make
 * up tags of their own as structure (`<Nora>`, `<setting>`); those are part
 * of the text and are shown as written. A name on this list stays HTML, also
 * where writers use it as structure (`<summary>`, `<title>`).
 */
const NAMES = `
  a abbr address area article aside audio b base bdi bdo blockquote body br
  button canvas caption cite code col colgroup data datalist dd del details
  dfn dialog div dl dt em embed fieldset figcaption figure footer form h1 h2
  h3 h4 h5 h6 head header hgroup hr html i iframe img input ins kbd label
  legend li link main map mark menu meta meter nav noscript object ol optgroup
  option output p picture pre progress q rp rt ruby s samp script search
  section select selectedcontent slot small source span strong style sub
  summary sup table tbody td template textarea tfoot th thead time title tr
  track u ul var video wbr

  acronym applet basefont bgsound big blink center command content dir font
  frame frameset image isindex keygen layer listing marquee menuitem
  multicol nextid nobr noembed noframes nolayer param plaintext rb rtc shadow
  spacer strike tt xmp

  altglyph altglyphdef altglyphitem animate animatecolor animatemotion
  animatetransform circle clippath color-profile cursor defs desc discard
  ellipse feblend fecolormatrix fecomponenttransfer fecomposite
  feconvolvematrix fediffuselighting fedisplacementmap fedistantlight
  fedropshadow feflood fefunca fefuncb fefuncg fefuncr fegaussianblur feimage
  femerge femergenode femorphology feoffset fepointlight fespecularlighting
  fespotlight fetile feturbulence filter font-face font-face-format
  font-face-name font-face-src font-face-uri foreignobject g glyph glyphref
  hatch hatchpath hkern line lineargradient marker mask mesh meshgradient
  meshpatch meshrow metadata missing-glyph mpath path pattern polygon polyline
  radialgradient rect set solidcolor stop svg switch symbol text textpath tref
  tspan use view vkern

  annotation annotation-xml maction maligngroup malignmark math menclose
  merror mfenced mfrac mglyph mi mlabeledtr mlongdiv mmultiscripts mn mo mover
  mpadded mphantom mprescripts mroot mrow ms mscarries mscarry msgroup msline
  mspace msqrt msrow mstack mstyle msub msubsup msup mtable mtd mtext mtr
  munder munderover none semantics
`;

const HTML_NAMES: ReadonlySet<string> = new Set(NAMES.trim().split(/\s+/));

/** Whether a tag of this name is HTML (SVG and MathML included), not made up. */
export function isHtmlName(name: string): boolean {
  return HTML_NAMES.has(name.toLowerCase());
}
