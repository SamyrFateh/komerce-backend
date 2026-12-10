# Full Sweep local — A1, candidat initial (#5750)

Ce harnais est un inventaire Chromium non destructif, pas une certification. Il ne valide ni le raccordement des actions métier, ni les chiffres PostgreSQL, ni l'ensemble des états conditionnels. OBSERVED signifie uniquement que l'observation a été collectée.

## Prévol propriétaire

- Démarrer la V44 locale réelle en mode test sur 127.0.0.1:3917 avec la base locale assainie, firewall et garde réseau déjà qualifiés. Ne pas changer le serveur, ni les données M01/M06. Vérifier l'empreinte DB et le SHA avec le prévol local existant, non automatisés par ce candidat.
- Utiliser le Chromium et Node déjà installés. Aucune installation automatique. Playwright doit proposer routeWebSocket (sinon arrêt).
- Exécuter depuis le clone contenant ce fichier. Le script exige une confirmation explicite de la cible isolée et vérifie /api/health en mode test. Le runtime local peut avoir une adaptation spécifique non présente sur main.

## Premier essai public (PowerShell)

```powershell
Set-Location D:\Komerce\Recette\komerce-backend
$env:FULL_SWEEP_LOCAL_CONFIRMED = '1'
$env:FULL_SWEEP_HEADED = '1'
Remove-Item Env:FULL_SWEEP_ACTORS_FILE -ErrorAction SilentlyContinue
& 'D:\Komerce\Recette\runtime\node.exe' scripts/recette/full-sweep-local-inventory.js
```

12 observations boutique attendues (KM/CM/CG × 4 tailles), si toutes sont atteignables. L'absence de compte est explicite et ne valide pas les dashboards. FULL_SWEEP_CHROMIUM permet d'indiquer le binaire local si nécessaire.

## Comptes back-office

Utiliser un manifeste JSON local hors dépôt. Aucun mot de passe dans le manifeste: une entrée référence soit un fichier storageState déjà produit par une session de test locale, soit les noms de variables d'environnement de credentials obtenus par le vault local. Exemple de structure (les chemins et variables sont à fournir par le runner existant, non des valeurs réelles):

```json
[
  {"id":"admin","role":"admin","emailEnv":"E2E_ADMIN_EMAIL","passwordEnv":"E2E_ADMIN_PASSWORD"},
  {"id":"hub","role":"agent_hub","storageState":"D:/Komerce/Recette/cache/hub-session.json"}
]
```

Définir FULL_SWEEP_ACTORS_FILE au chemin du manifeste, puis lancer la même commande. Un compte par rôle/marché et par profil de capabilities. Aucun export de storageState ni OTP. Le client authentifié sera traité dans un lot distinct. L'inventaire A1 ne parcourt pas encore tous les changements de marché du back-office; il relève les marchés autorisés.

## Rapport et limites

test-results/full-sweep-local/<horodatage>/report.json et PNG. Ces fichiers restent locaux: le texte DOM et les captures peuvent contenir des données sensibles malgré le masquage des champs du document principal. Ne pas uploader sans revue et anonymisation. Le statut global reste NOT_PROVEN. Les erreurs indépendantes sont journalisées et les autres cas continuent. L'inventaire relève les contrôles, tailles, débordements, images cassées et événements HTTP; l'analyse et la comparaison visuelle restent à faire. Aucune correction produit dans cette PR.

Le rapport doit être relu pour distinguer les défauts réels des effets du blocage volontaire du réseau externe. Les clics ne concernent que les menus de navigation; les autres contrôles sont inventoriés. Étendre ensuite au dénominateur explicite par destination/capability, aux scopes, onglets et liens sûrs, aux assertions de destination et de contenu et aux oracles de données. Le premier passage réel local est requis avant de déclarer A1 validé.
