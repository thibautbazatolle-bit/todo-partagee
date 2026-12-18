# À deux · to-do partagée

To-do liste et agenda à partager à deux. L'app est faite pour le téléphone : elle s'installe depuis le navigateur et marche hors connexion.

## Ce qu'elle fait

- **Tâches** avec échéance et personne chargée (facultatives). On coche, on glisse vers la droite pour cocher, vers la gauche pour supprimer, avec « Annuler » à chaque fois.
- **Saisie en langage naturel**, au clavier ou à la voix (🎙) : « Appeler le garage demain pour Camille » remplit tout seul la date et la personne.
- **Historique** : les tâches faites jour par jour, qui les a cochées, le bilan de la semaine et la série de jours d'affilée.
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

Authentication › URL Configuration : l'adresse de l'app (`…/todo-partagee/docs/`) dans *Site URL* et *Redirect URLs*.

Première connexion : « Recevoir un lien par e-mail », ouvrir le lien, choisir un mot de passe.
Ensuite, dans l'app installée, se connecter avec e-mail + mot de passe.
(Les modèles d'e-mail ne sont modifiables qu'avec un SMTP personnel : on s'en passe.)

## Mettre à jour l'app

Après toute modification dans `docs/`, incrémenter `VERSION` dans `docs/sw.js`, puis commit et push.

## Tester en local

```
cd docs && python3 -m http.server 8000
```
