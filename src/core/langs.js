// Langues proposées (code ISO utilisé par Google Traduction, nom envoyé à Ollama).
export const LANGS = [
  ['fr', 'Français', 'French'],
  ['en', 'Anglais', 'English'],
  ['es', 'Espagnol', 'Spanish'],
  ['it', 'Italien', 'Italian'],
  ['de', 'Allemand', 'German'],
  ['pt', 'Portugais', 'Portuguese'],
  ['nl', 'Néerlandais', 'Dutch'],
  ['ca', 'Catalan', 'Catalan'],
  ['ro', 'Roumain', 'Romanian'],
  ['pl', 'Polonais', 'Polish'],
  ['cs', 'Tchèque', 'Czech'],
  ['sv', 'Suédois', 'Swedish'],
  ['da', 'Danois', 'Danish'],
  ['no', 'Norvégien', 'Norwegian'],
  ['fi', 'Finnois', 'Finnish'],
  ['el', 'Grec', 'Greek'],
  ['ru', 'Russe', 'Russian'],
  ['uk', 'Ukrainien', 'Ukrainian'],
  ['tr', 'Turc', 'Turkish'],
  ['ar', 'Arabe', 'Arabic'],
  ['he', 'Hébreu', 'Hebrew'],
  ['hi', 'Hindi', 'Hindi'],
  ['ja', 'Japonais', 'Japanese'],
  ['ko', 'Coréen', 'Korean'],
  ['zh-CN', 'Chinois (simplifié)', 'Simplified Chinese'],
  ['zh-TW', 'Chinois (traditionnel)', 'Traditional Chinese'],
  ['vi', 'Vietnamien', 'Vietnamese'],
  ['id', 'Indonésien', 'Indonesian'],
];

export function langName(code, english = false) {
  const l = LANGS.find((x) => x[0] === code);
  return l ? (english ? l[2] : l[1]) : code;
}
