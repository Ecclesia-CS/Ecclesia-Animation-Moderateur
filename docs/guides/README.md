# Guides PDF

| Fichier | Public |
|---|---|
| `superadmin-court.pdf` | Superadmin : la séance complète, l'essentiel (4 pages) |
| `superadmin-long.pdf` | Superadmin : toutes les options, annexes débat simple, sondage, associations, codes |
| `rapport-codeurs.pdf` | Développeur qui reprend le projet : briques (GitHub, Supabase, Vercel), dev/prod, méthode de travail par Claude |
| `algorithme-allocation.pdf` | Organisateur et développeur : comment l'allocation répartit les présents en tables (règles, modérateurs, exemple déroulé). Remplace la note d'explication de juillet 2026, périmée |

À venir (autres sessions) : guide modérateur, guide participant. Ils réutilisent `ecclesia-guide.sty` (charte, encadrés `astuce`/`attention`, `\capture`, `\etape`, `\bouton`, `\onglet`).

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
