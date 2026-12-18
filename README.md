# À deux · to-do partagée

To-do liste et agenda à partager à deux. L'app est faite pour le téléphone : elle s'installe depuis le navigateur et marche hors connexion.

## Ce qu'elle fait

- **Tâches** avec échéance et personne chargée (facultatives). On coche, on glisse vers la droite pour cocher, vers la gauche pour supprimer, avec « Annuler » à chaque fois.
- **Saisie en langage naturel**, au clavier ou à la voix (🎙) : « Appeler le garage demain pour Camille » remplit tout seul la date et la personne.
- **Agenda** mensuel : chacun ajoute des événements avec une couleur. Les échéances des tâches y apparaissent aussi.
- **Accès choisi** : seules les personnes ajoutées dans *Réglages › Membres* voient les données.

## Organisation

| Dossier | Contenu |
|---|---|
| `docs/` | L'application (HTML/CSS/JS, sans compilation), publiée par GitHub Pages |
| `docs/parse.js` | Lecture des phrases (« demain », « lundi », « le 3 janvier », « pour Camille »…) |
| `supabase/schema.sql` | Tables, règles de sécurité et premier admin |

Les données sont dans le projet Supabase **todo-partagee** (distinct d'Obs nature).
Chaque changement est d'abord enregistré sur le téléphone, puis envoyé dès que le réseau est là. L'app récupère les changements de l'autre personne toutes les 15 secondes.

## Configurer Supabase (projet todo-partagee)

1. Authentication › URL Configuration : mettre l'adresse GitHub Pages de l'app dans *Site URL*.
2. Authentication › Email Templates › *Magic Link* **et** *Confirm signup* : ajouter `{{ .Token }}` dans le message, pour recevoir un code à 6 chiffres (indispensable sur iPhone quand l'app est installée sur l'écran d'accueil).

## Mettre à jour l'app

Après toute modification dans `docs/`, incrémenter `VERSION` dans `docs/sw.js`, puis commit et push.

## Tester en local

```
cd docs && python3 -m http.server 8000
```
