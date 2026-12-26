# Black Spider

Jeu d'action et d'exploration en monde ouvert, dans le navigateur : on se balance au bout d'un câble
de soie entre les immeubles d'une New York nocturne. Three.js, TypeScript, Vite, physique maison.

**État : étape 2 sur 7.** Balancement et caméra dans une ville en blocs gris. Le héros est un
mannequin provisoire ; les murs, le boost, le combat et la direction artistique viennent ensuite.
Le détail est dans [docs/PLAN.md](docs/PLAN.md).

Personnage, ville, emblème, sons et interface sont originaux et générés par le code. Aucun fichier
graphique ou sonore externe.

## Jouer

Le déploiement publie chaque version de `main` sur GitHub Pages :
`https://ndiayetaha918-ux.github.io/spider/`

À faire une seule fois : **Settings > Pages > Build and deployment > Source : GitHub Actions**.

En local, avec Node 22.18 ou plus :

```sh
npm install
npm run dev
```

## Commandes

| Action | Clavier et souris | Manette | Tactile |
| --- | --- | --- | --- |
| Se déplacer | ZQSD ou WASD | Stick gauche | Pouce gauche |
| Regarder | Souris | Stick droit | Glisser à droite |
| Câble (maintenir) | Clic ou Maj | RT ou RB | Câble |
| Sauter, ou lâcher en sautant | Espace | A | Saut |
| Piquer | C | B ou LT | Piqué |
| Pause | P ou Échap | Start | Pause |
| Réglages, images/s, départ, son | T, F, R, M | | Réglages |

Lâcher en remontant, quand le câble et la jauge deviennent verts, donne de la vitesse. Plusieurs bons
lâchers de suite remplissent la barre d'élan et relèvent la vitesse de croisière. Garder le câble
maintenu enchaîne les arcs tout seul, plus lentement.

## Réglages

Tout est dans [`src/config.ts`](src/config.ts) : vitesses, gravité, câble, visée, caméra, confort,
couleurs. En jeu, la touche **T** ouvre le panneau correspondant sans arrêter la partie. « Copier les
valeurs modifiées » donne un texte à reporter dans ce fichier.

Paramètres d'adresse : `?q=low`, `?q=medium` ou `?q=high` force la qualité, `?fps` affiche le
compteur, `?bot` lance le pilote automatique.

## Vérifier

```sh
npm run check     # types
npm test          # physique, caméra, réglages
npm run feel      # mesures du balancement
npm run build     # version de production dans dist/
npm run browser   # commandes dans un vrai navigateur (demande Playwright)
npm run perf      # charge de rendu (demande Playwright)
```

`npm run build:single` produit le jeu en un seul fichier HTML dans `dist-single/`.
