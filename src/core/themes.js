// Relieur — thèmes de mise en page.
// Chaque thème produit une feuille CSS injectée dans l'EPUB (et dans l'aperçu).
// Aucune couleur de fond n'est imposée : les modes jour / nuit / sépia des liseuses restent fonctionnels.

const FONT_FILES = {
  'Literata': [
    ['Literata-Regular.ttf', 'normal', 'normal'],
    ['Literata-Italic.ttf', 'italic', 'normal'],
    ['Literata-Bold.ttf', 'normal', 'bold'],
  ],
  'Chakra Petch': [
    ['ChakraPetch-Light.ttf', 'normal', '300'],
    ['ChakraPetch-Medium.ttf', 'normal', '500'],
  ],
  'Share Tech Mono': [
    ['ShareTechMono-Regular.ttf', 'normal', 'normal'],
  ],
  'Atkinson Hyperlegible': [
    ['Atkinson-Regular.ttf', 'normal', 'normal'],
    ['Atkinson-Italic.ttf', 'italic', 'normal'],
    ['Atkinson-Bold.ttf', 'normal', 'bold'],
  ],
};

function fontFaces(families, base) {
  let css = '';
  for (const fam of families) {
    for (const [file, style, weight] of FONT_FILES[fam]) {
      css += `@font-face { font-family: "${fam}"; font-style: ${style}; font-weight: ${weight}; src: url("${base}${file}"); }\n`;
    }
  }
  return css;
}

export function fontFilesFor(themeId) {
  const t = THEMES[themeId];
  return t.families.flatMap((f) => FONT_FILES[f].map((x) => x[0]));
}

function common(o) {
  const size = o.size === 'grand' ? '1.18em' : o.size === 'petit' ? '0.92em' : '1em';
  const indent = o.paragraphs === 'espace' ? '0' : '1.4em';
  const gap = o.paragraphs === 'espace' ? '0.75em' : '0';
  const align = o.justify ? 'justify' : 'left';
  return `
html, body { margin: 0; padding: 0; }
body { font-size: ${size}; line-height: ${o.lineHeight}; widows: 2; orphans: 2; }
p { margin: 0 0 ${gap}; text-indent: ${indent}; text-align: ${align};
    -webkit-hyphens: ${o.justify ? 'auto' : 'manual'}; -epub-hyphens: ${o.justify ? 'auto' : 'manual'}; hyphens: ${o.justify ? 'auto' : 'manual'}; }
h1 + p, h2 + p, h3 + p, h4 + p, hr + p, .rl-break + p, header + p, blockquote + p, div + p { text-indent: 0; }
img, svg { max-width: 100%; height: auto; }
pre { white-space: pre-wrap; }
a { color: inherit; }
.rl-break { text-indent: 0; text-align: center; margin: 1.3em 0 1.1em; -webkit-hyphens: none; hyphens: none; }
/* Bilingue */
.rl-src { font-size: 0.86em; font-style: italic; opacity: 0.62; text-indent: 0; margin: 0.15em 0 0.9em; }
.rl-tr + .rl-src, .rl-src + .rl-tr { text-indent: 0; }
h1.rl-src, h2.rl-src, h3.rl-src, h4.rl-src { font-size: 0.7em; margin-top: 0.3em; }
`;
}

export const THEMES = {
  cyberpunk: {
    label: 'Cyberpunk',
    desc: 'Serif lisible, titres techno, séparateurs façon terminal',
    families: ['Literata', 'Chakra Petch', 'Share Tech Mono'],
    breakGlyph: '/ / /',
    css: (base, o) => fontFaces(['Literata', 'Chakra Petch', 'Share Tech Mono'], base) + common(o) + `
body { font-family: "Literata", Georgia, serif; }
h1, h2, h3, h4, h5, h6 {
  font-family: "Chakra Petch", "Helvetica Neue", sans-serif; font-weight: 500;
  text-transform: uppercase; letter-spacing: 0.22em; text-align: center; line-height: 1.3;
  -webkit-hyphens: none; hyphens: none; page-break-after: avoid; break-after: avoid;
}
h1 { font-size: 1.5em; font-weight: 300; margin: 18% 0 0.5em; }
h2 { font-size: 1.15em; margin: 12% 0 0.5em; }
h3 { font-size: 1em; margin: 2em 0 0.8em; }
h1::after, h2::after { content: ""; display: block; width: 2.5em; margin: 0.9em auto 1.6em; border-top: 2px solid; opacity: 0.6; }
h1 + p::first-line, h2 + p::first-line, .rl-break + p::first-line { font-variant: small-caps; letter-spacing: 0.04em; }
.rl-break { font-family: "Share Tech Mono", monospace; letter-spacing: 0.4em; font-size: 0.85em; opacity: 0.55; }
hr { border: 0; text-align: center; margin: 1.4em 0; }
hr::after { content: "/ / /"; font-family: "Share Tech Mono", monospace; letter-spacing: 0.4em; opacity: 0.55; }
pre, code, tt { font-family: "Share Tech Mono", monospace; letter-spacing: 0.05em; }
pre { text-align: center; margin: 1.3em auto; padding: 0.7em 1em; border-top: 1px solid; border-bottom: 1px solid; }
blockquote { margin: 1em 1.6em; font-style: italic; }
blockquote p { text-indent: 0; }
`,
  },

  classique: {
    label: 'Classique',
    desc: 'Comme un roman papier : sobre, titres en petites capitales',
    families: ['Literata'],
    breakGlyph: '* * *',
    css: (base, o) => fontFaces(['Literata'], base) + common(o) + `
body { font-family: "Literata", Georgia, "Times New Roman", serif; }
h1, h2, h3, h4, h5, h6 {
  font-family: "Literata", Georgia, serif; font-weight: normal; text-align: center;
  font-variant: small-caps; letter-spacing: 0.08em; line-height: 1.3;
  -webkit-hyphens: none; hyphens: none; page-break-after: avoid; break-after: avoid;
}
h1 { font-size: 1.7em; margin: 20% 0 1.5em; }
h2 { font-size: 1.35em; margin: 15% 0 1.4em; }
h3 { font-size: 1.1em; margin: 2em 0 1em; }
h1 + p::first-line, h2 + p::first-line { font-variant: small-caps; letter-spacing: 0.03em; }
.rl-break { letter-spacing: 0.3em; opacity: 0.7; }
hr { border: 0; text-align: center; margin: 1.4em 0; }
hr::after { content: "* * *"; opacity: 0.7; }
blockquote { margin: 1em 2em; font-size: 0.95em; }
blockquote p { text-indent: 0; }
`,
  },

  minimal: {
    label: 'Minimal',
    desc: 'Rien d’imposé : ta liseuse choisit police et marges',
    families: [],
    breakGlyph: '* * *',
    css: (base, o) => common(o) + `
h1, h2, h3 { text-align: center; line-height: 1.3; page-break-after: avoid; break-after: avoid; }
h1 { margin: 1.5em 0 1em; } h2 { margin: 1.4em 0 1em; }
.rl-break { opacity: 0.7; }
blockquote { margin: 1em 1.5em; }
blockquote p { text-indent: 0; }
`,
  },

  lisibilite: {
    label: 'Lisibilité+',
    desc: 'Police Atkinson Hyperlegible, gros interligne, aligné à gauche (dyslexie, fatigue visuelle)',
    families: ['Atkinson Hyperlegible'],
    breakGlyph: '— — —',
    forced: { justify: false, paragraphs: 'espace', minLineHeight: 1.75 },
    css: (base, o) => fontFaces(['Atkinson Hyperlegible'], base) + common(o) + `
body { font-family: "Atkinson Hyperlegible", Verdana, sans-serif; letter-spacing: 0.02em; word-spacing: 0.12em; }
p { text-align: left; -webkit-hyphens: none; hyphens: none; }
h1, h2, h3, h4 { font-family: "Atkinson Hyperlegible", Verdana, sans-serif; font-weight: bold; line-height: 1.35; margin: 1.6em 0 0.9em; page-break-after: avoid; break-after: avoid; }
h1 { font-size: 1.6em; } h2 { font-size: 1.35em; } h3 { font-size: 1.15em; }
i, em { font-style: normal; font-weight: bold; }
.rl-src { font-style: normal; }
blockquote { margin: 1em 0 1em 1em; padding-left: 0.8em; border-left: 3px solid; }
blockquote p { text-indent: 0; }
`,
  },
};

export const DEFAULT_LAYOUT = { size: 'normal', lineHeight: 1.55, justify: true, paragraphs: 'retrait' };

export function buildCss(themeId, base, layout) {
  const t = THEMES[themeId];
  const o = { ...DEFAULT_LAYOUT, ...layout };
  if (t.forced) {
    o.justify = t.forced.justify;
    o.paragraphs = t.forced.paragraphs;
    o.lineHeight = Math.max(o.lineHeight, t.forced.minLineHeight);
  }
  return `/* Relieur — thème ${t.label} */\n` + t.css(base, o);
}
