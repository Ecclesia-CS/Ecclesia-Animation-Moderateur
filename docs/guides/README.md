# Guides PDF

| Fichier | Public |
|---|---|
| `superadmin-court.pdf` | Superadmin : la séance complète, l'essentiel (4 pages) |
| `superadmin-long.pdf` | Superadmin : toutes les options, annexes débat simple, sondage, associations, codes |
| `moderateur-court.pdf` | Modérateur : animer une table, l'essentiel (4 pages) |
| `moderateur-long.pdf` | Modérateur : toute la vue modérateur et ses outils, annexes débat simple, association, dépannage |
| `rapport-codeurs.pdf` | Développeur qui reprend le projet : briques (GitHub, Supabase, Vercel), dev/prod, méthode de travail par Claude |

À venir (autres sessions) : guide participant. Ils réutilisent `ecclesia-guide.sty` (charte, encadrés `astuce`/`attention`, `\capture`, `\etape`, `\bouton`, `\onglet`).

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

### Guide modérateur (2026-12-09)

- Séance de démonstration sur dev : **« Guide · Modération »** (code `GM7351`, phase débat), copie SQL des membres, votes et de l'analyse de « Guide · Séance complète », avec des noms de camps lisibles. Table 1 (`GM7Q4T`) : 8 participants fictifs assis, un historique de tours de parole, des files et un vote de table.
- Pour obtenir l'écran modérateur sans Code Ecclesia : ouvrir l'appli une fois (auth anonyme), relever l'`user_id` dans `localStorage`, puis en SQL créer pour lui une ligne `session_members` (`is_moderator = true`), son `table_assignments`, sa ligne `participants`, et poser `tables.active_moderator_member_id`. Écrire ensuite `ecclesia_table` dans `localStorage` (`tableId`, `participantId`, `joinCode`, `isModerator`).
- Captures prises sur un **build de production** (`vite build` + `vite preview`) : en `npm run dev`, le `StrictMode` de React fait rater le premier chargement du bloc « Temps de parole par camp », qui n'apparaît qu'au bout de 5 minutes (sans effet en production).
- Une seconde séance, **« Guide · Débat simple »** (`GD5823`), sert à la capture du formulaire d'entrée du débat simple.
- Le glisser-déposer n'est pas capturé en action (le pointeur synthétique ne le déclenche pas) : il est décrit.
