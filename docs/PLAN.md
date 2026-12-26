# Plan

## Étapes

| Étape | Contenu | État |
| --- | --- | --- |
| 1 | Architecture, arborescence, risques de performance | Fait |
| 2 | Balancement et caméra dans une ville en blocs gris | À valider en jouant |
| 3 | Mur (accroche, course murale) et boost, images rémanentes | |
| 4 | Modèle du héros et animations à 12 poses/s | |
| 5 | Direction artistique, ambiance, lieux (Times Square, métro aérien, pont) | |
| 6 | Combat et onomatopées | |
| 7 | Optimisation et mobile | |

L'étape 3 ne commence que lorsque le balancement est jugé agréable.

## Architecture

La simulation ne connaît pas le rendu. La ville, le héros et la caméra tournent donc aussi sans
navigateur, ce qui permet de mesurer le balancement et de le protéger par des tests.

```
src/
  config.ts            tous les réglages, bornes et libellés compris
  main.ts              assemblage et boucle de jeu
  quality.ts           niveaux de qualité, compteur, résolution adaptative
  core/math.ts         amortissements, courbes, hasard à graine fixe
  world/city.ts        génération de la ville, rayons, hauteurs (aucun rendu)
  player/player.ts     physique : sol, air, balancement, collisions
  player/anchor.ts     visée assistée
  player/autopilot.ts  pilote automatique : écran titre, mesures, tests
  player/heroView.ts   mannequin provisoire
  camera/rig.ts        caméra
  input/               clavier, souris, manette, tactile
  render/              façades, sol, ciel, câble, effets
  audio/audio.ts       sons synthétisés
  ui/                  écrans, affichage de jeu, panneau de réglage
tests/                 physique, caméra, réglages, résolution adaptative
tools/                 mesures du balancement, vérification navigateur, charge de rendu
```

Une image se déroule ainsi : entrées, physique par pas fixes de 1/120 s, interpolation, caméra,
héros et effets, chargement d'au plus un bloc de ville, rendu.

## Choix principaux

- **Pendule réel.** Le câble retient sans pousser. Les aides agissent dans le plan tangent au câble,
  la trajectoire reste donc prévisible.
- **Accroche réelle.** Chaque point vient d'un rayon qui touche une façade visible. La visée vérifie
  aussi que le câble restera libre au point bas et à la remontée.
- **Contours dans le shader.** Chaque façade est une boîte dont on connaît les dimensions : l'encre
  et les fenêtres sont calculées par pixel, sans texture ni passe de post-traitement.
- **Caméra sans retard.** Le suivi connaît la vitesse du héros. À vitesse constante il n'a aucun
  retard ; la souplesse n'apparaît que lorsque la trajectoire change.

## Risques de performance

| Risque | Réponse |
| --- | --- |
| Trop d'appels de dessin | Un appel par bloc de 2 x 4 pâtés de maisons, accessoires de toit dessinés de près seulement |
| À-coups au chargement | Ville calculée à la demande, un bloc au plus par image, apparition cachée par la brume |
| Remplissage sur mobile | Résolution adaptative, trois niveaux de qualité, aucun post-traitement pour l'instant |
| Style BD de l'étape 5 (trames, aberration, pluie, flaques) | Tout regrouper en une seule passe plein écran, coupée en qualité basse |
| Héros et ennemis articulés (étapes 4 et 6) | Un seul maillage à squelette par personnage au lieu d'un maillage par membre |
| Traversée des murs à grande vitesse | Pas fixe de 1/120 s, soit environ 0,6 m par pas à la vitesse maximale |

## Écarts avec le vrai Manhattan

L'île est comprimée : 9 x 48 pâtés de maisons, soit environ 1,2 x 3,7 km. Le damier, les avenues
larges nord-sud, les rues étroites est-ouest, le parc central, le grand gratte-ciel à gradins et la
répartition des hauteurs (Midtown et Downtown hauts, le reste plus bas) sont conservés.
