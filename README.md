# AGOA WIKI

Wiki d'agence pour Windows : pages et sous-pages, éditeur par blocs, historique, favoris et recherche. Il s'installe et se met à jour depuis AGOA Launcher.

Ce dépôt contient uniquement le programme. Les pages restent dans le dossier partagé choisi au premier lancement (Dropbox) et ne sont jamais envoyées sur GitHub.

## Développer

```
npm ci
npm start      # lance l'application
npm test       # stockage et import
npm run e2e    # pilote la vraie application sur un dossier temporaire
npm run dist   # fabrique l'installateur dans dist/
```

## Publier une version

1. Changer `version` dans `package.json`.
2. Pousser un tag `v` suivi du même numéro, par exemple `v0.1.0`.

GitHub Actions lance les tests, fabrique `AGOA-WIKI-Setup-<version>.exe` et le publie dans les Releases. Les postes déjà installés se mettent à jour seuls.

## Données

| Dossier | Contenu |
| --- | --- |
| `pages/` | un fichier JSON par page |
| `historique/` | versions précédentes de chaque page |
| `images/` | images insérées |
| `presence/` | qui modifie quoi en ce moment |

Si deux personnes modifient la même page en même temps, les deux textes sont gardés dans deux pages. Rien n'est effacé définitivement par le programme.
