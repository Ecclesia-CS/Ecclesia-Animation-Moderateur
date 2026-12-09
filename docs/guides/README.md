# Guides PDF

| Fichier | Public |
|---|---|
| `superadmin-court.pdf` | Superadmin : la séance complète, l'essentiel (4 pages) |
| `superadmin-long.pdf` | Superadmin : toutes les options, annexes débat simple, sondage, associations, codes |
| `participant-court.pdf` | Participant : la séance complète vue du téléphone, en langage simple (3 pages) |
| `participant-long.pdf` | Participant : toutes les situations (pré-vote, changement d'appareil, outils, sources, votes de table…), annexes débat simple et sondages |
| `rapport-codeurs.pdf` | Développeur qui reprend le projet : briques (GitHub, Supabase, Vercel), dev/prod, méthode de travail par Claude |

À venir (autres sessions) : guide modérateur. Il réutilise `ecclesia-guide.sty` (charte, encadrés `astuce`/`attention`, `\capture`, `\etape`, `\bouton`, `\onglet`, et `\telephone` pour les captures de téléphone).

## Recompiler

```bash
cd docs/guides && pdflatex superadmin-long.tex && pdflatex superadmin-long.tex
```
(deux passes pour le sommaire ; paquets Debian : `texlive-latex-recommended texlive-latex-extra texlive-lang-french texlive-fonts-recommended lmodern`).

## Refaire les captures (méthode du 2026-12-08)

- Appli lancée en local (`npm run dev`) sur la **base dev**, `.env.local` pointant vers `mnjqrlrrzrycuconlfqb` (jamais la prod).
- Playwright piloté par `outils/captures-lib.js` (connexion superadmin par `SA_PWD`, mot de passe passé en variable d'environnement, jamais commité). Dans une session cloud Claude, le proxy réseau répond 502 aux pré-requêtes CORS du navigateur : la lib les sert elle-même (`ctx.route`), le reste passe normalement.
- Séance de démonstration sur dev : **« Guide · Séance complète »** (code `AB4442`, clôturée). Ses 24 participants fictifs et leurs votes ont été insérés en SQL (pas de clé étrangère vers `auth.users`), en trois sensibilités, pour obtenir trois camps nets.
- Captures prises à 2× puis recadrées et converties en JPEG (`captures/`), pour garder le dépôt léger.

## Captures du guide participant (méthode du 2026-12-09)

- Vue **téléphone** : `outils/telephone.cjs` (Playwright, iPhone 13 émulé, même contournement CORS). Usage : `node outils/telephone.cjs <etat.json> <script.cjs>` ; le script exporte `async (page, { shot, BASE }) => {…}`. L'état du navigateur (identité anonyme Supabase, `localStorage`) est relu puis réenregistré dans `<etat.json>` : un fichier d'état = un participant, conservé d'un script à l'autre.
- Séances de démonstration sur dev, préfixe **« Guide participant · »** : séance complète (`91BE04`, clôturée, résultats publics), débat simple (`9327F6`), sondage camps (`114F31`) et sondage consentement (`68691D`), ces deux derniers en vote ouvert. Phases pilotées par `set_session_phase` en SQL, allocation et analyse lancées depuis `#superadmin`.
- Participants fictifs : les 24 de « Guide · Séance complète » recopiés en SQL avec leurs votes ; 15 votants fictifs par sondage. Pour faire jouer à un fictif un rôle dans le navigateur (le modérateur Paul Morel, deux voisins de table), son `session_members.user_id` a été remplacé par l'identifiant anonyme d'un fichier d'état. Les noms de camps ont été écrits à la main dans `sessions.group_names` (pas d'appel Gemini sur dev).
- Captures brutes à 3× (390 × 844), recadrées par plage verticale puis réduites à 520 px de large en JPEG qualité 80 : `captures/participant-*.jpg`.
