# Relieur

Application Mac et Windows pour **traduire**, **nettoyer** et **remettre en page** des livres EPUB.

- **Traduire** un EPUB dans 28 langues, avec Google Traduction (gratuit) ou Ollama (IA locale, gratuite et privée).
  Résultat au choix : traduction seule, ou bilingue (traduction + original en dessous, en plus petit).
- **Nettoyer un bilingue** produit par Ebook Translator (Calibre) : garder la traduction, l’original, ou une version bilingue propre.
- **Mise en page** avec 5 thèmes : Cyberpunk, Classique, Minimal, Lisibilité+ (dyslexie, fatigue visuelle) ou D’origine.
  Réglages : taille, interligne, retrait ou espacement des paragraphes, justification, typographie automatique.
- Aperçu en direct (jour / sépia / nuit), reprise automatique si une traduction est interrompue.

Compatible **macOS 13 Ventura et plus récent** (Intel et Apple Silicon, une seule app universelle) et **Windows 10/11**.

---

## Obtenir les applications (compilation gratuite par GitHub)

1. Crée un dépôt sur GitHub (par ex. `relieur`, privé ou public).
2. Envoie-y tout le contenu de ce dossier, **y compris le dossier caché `.github`**
   (sur Mac, `Cmd + Maj + .` dans le Finder affiche les fichiers cachés ; GitHub Desktop le fait tout seul).
3. Sur GitHub : onglet **Actions** → **Compiler Relieur** → **Run workflow**.
4. Après 10 à 20 minutes : onglet **Releases** (ou la page du « run » dans Actions) →
   - `Relieur_1.0.0_universal.dmg` pour le Mac
   - `Relieur_1.0.0_x64-setup.exe` pour Windows

Pour une nouvelle version : change `version` dans `src-tauri/tauri.conf.json` et relance le workflow.

## Premier lancement

**Mac** : l’app n’est pas signée par Apple. Glisse Relieur dans Applications, puis :
- clic droit sur l’app → **Ouvrir** → Ouvrir ; ou
- si macOS dit que l’app « est endommagée », dans le Terminal :
  `xattr -cr /Applications/Relieur.app`

**Windows** : si SmartScreen affiche « Windows a protégé votre ordinateur », clique **Informations complémentaires** → **Exécuter quand même**.

## Ollama

- Sur le même ordinateur : installe Ollama, puis un modèle (ex. `ollama pull qwen3:8b`), et laisse l’adresse `http://localhost:11434`.
- Sur un autre PC du réseau (ex. ton PC Windows avec la carte graphique, utilisé depuis le Mac) :
  sur ce PC, définis la variable d’environnement `OLLAMA_HOST=0.0.0.0`, relance Ollama, autorise le port 11434 dans le pare-feu,
  puis mets l’adresse IP du PC dans Relieur (ex. `192.168.1.20`).
- Les modèles « qui réfléchissent » sont lancés sans réflexion pour aller plus vite.

## Développement

```bash
npm install
npm run dev      # lance l’app en mode développement
npm run build    # compile pour l’ordinateur courant
```

Structure :
- `src/` : interface (HTML/CSS/JS, sans framework)
- `src/core/epub.js` : moteur EPUB (lecture, traduction, nettoyage, thèmes, réécriture)
- `src/core/translate.js` : Google Traduction et Ollama
- `src/core/themes.js` : les thèmes de mise en page
- `src-tauri/` : partie native Rust (requêtes réseau, enregistrement des fichiers)
- `tests/` : tests du moteur avec Node (`cd tests && npm install && node run.mjs …`)

Polices incluses sous licence SIL Open Font License : Literata, Chakra Petch, Share Tech Mono, Atkinson Hyperlegible.
JSZip sous licence MIT.
