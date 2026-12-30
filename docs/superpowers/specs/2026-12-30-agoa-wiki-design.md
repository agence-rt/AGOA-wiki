# AGOA WIKI : conception

Validée le 30 décembre 2026.

## But
Un outil de pages à la Notion, dans l'écosystème AGOA, qui explique le fonctionnement de l'agence et que l'équipe
peut enrichir. Interprétation proposée et acceptée : il accueille le wiki aujourd'hui dans Dropbox Paper.

## Objectifs
- Arborescence de pages et sous-pages, réorganisable à la souris, favoris, recherche.
- Éditeur par blocs, menu « / » : titres, listes, cases à cocher, tableau, image, encadré, lien vers une page.
- Par page : responsable, date de relecture, historique restaurable.
- À plusieurs : avertissement si un collègue modifie la page ; en cas de conflit, les deux versions sont gardées.
- Les neuf pages du wiki sont importées. Style visuel d'AGOA CG.

## Hors périmètre
Bases de données à la Notion (vues filtrables, kanban), écriture simultanée, téléphone, version web.

## À éviter absolument
- Perdre le texte d'un collègue.
- Mettre du contenu de l'agence, une clé ou un mot de passe dans GitHub.

## Approches
| Approche | Compromis |
|---|---|
| **A. Fichiers dans Dropbox (choisie)** | Comme AGOA CG, sauvegardes, hors connexion ; pas de simultané, PC uniquement |
| B. Ragic | Comme AGOA TODO ; peu adapté aux longs textes et aux images |
| C. Serveur en ligne | Simultané et téléphone ; comptes, coût possible, maintenance |

## Contraintes reprises d'AGOA
- Electron, JavaScript sans framework, `contextIsolation` et `sandbox` actifs, politique de sécurité stricte.
- Installateur `AGOA-WIKI-Setup-<version>.exe`, installé dans `C:\AGOA\wiki`, exécutable `AGOA WIKI.exe`.
- Mises à jour par les Releases GitHub (`electron-updater`), dépôt prévu `agence-rt/agoa-wiki`.
- Entrée dans le catalogue du lanceur, d'abord dans l'onglet APP TEST.

## Choix faits par le concepteur
- Un fichier JSON par page, pour que deux personnes sur deux pages différentes ne se gênent jamais.
- L'import se fait à la demande depuis un fichier local : le contenu du wiki n'entre pas dans le dépôt.
- Supprimer une page la met à la corbeille ; rien n'est effacé définitivement par l'application.

## Mise à jour 0.2.0

À la demande de l’utilisateur, la présentation suit celle de Notion au lieu du style AGOA CG : icônes et couvertures de page, propriétés, poignées de blocs, barre de sélection, recherche en fenêtre.
