# A4 — couverture par acteur (issue #5412)

Base de lecture : `decaa8705c7f887767a4f6a7d72d4039272c166b`. Statuts de l'issue : **À AUDITER** = implémenté ou contrat relu, preuves navigateur/HTTP réelles restantes ; **NON APPLICABLE** = refus attendu par le contrat ; **ÉCART** = manque démontré. Aucun PROUVÉ sur la seule lecture du code ou les simulations.

| Acteur | Tableau Hub | Dossier/trace/recherche Hub | Writers Hub | Documentation |
|---|---|---|---|---|
| Admin | À AUDITER global | À AUDITER | NON APPLICABLE au poste V43 de consultation ; autorités séparées C à conserver | À AUDITER |
| Responsable Hub | À AUDITER global | À AUDITER | À AUDITER gestes C1–C14 sous gardes par geste | À AUDITER |
| Agent Hub | À AUDITER global | À AUDITER | À AUDITER gestes autorisés, refus achat hors grant | À AUDITER |
| Responsable marché | À AUDITER operations.read et marchés serveur | À AUDITER mêmes marchés, refus hors périmètre | NON APPLICABLE au poste Hub de consultation | À AUDITER |
| Agent relais | À AUDITER tableau global seul | NON APPLICABLE : hubRead | NON APPLICABLE : hubAuth | À AUDITER |
| Finance | À AUDITER tableau global seul | NON APPLICABLE : hubRead | NON APPLICABLE : hubAuth (règlement Finance distinct) | À AUDITER |
| Sourcing | À AUDITER tableau global seul | NON APPLICABLE : hubRead | NON APPLICABLE : hubAuth | À AUDITER |
| Support | À AUDITER tableau global seul | NON APPLICABLE : hubRead | NON APPLICABLE : hubAuth | À AUDITER |
| Transitaire | NON APPLICABLE : denyTransitaireHub | NON APPLICABLE | NON APPLICABLE | À AUDITER |
| Client / non connecté | NON APPLICABLE : rôle staff/auth | NON APPLICABLE | NON APPLICABLE | NON APPLICABLE : route staff |

## Gestes A4 à prouver

- Support, Finance, Sourcing, Relais : login réel et arrivée au poste autorisé, tableau GET /api/hub/board sans view=po ; recherche, filtre marché, détail exact lu du tableau (aucun GET dossier/administration/trace), relecture, refus 401/403 et disparition des anciennes données. Aucun writer ni données financières de PO. Vérifier également l'absence de droits client/commande 360 par simple rôle Support : routes/admin-order-360.js et routes/admin-client-360.js limitent leurs lecteurs à admin/market_operator. Le guide SAV n'est pas une habilitation. Tout autre geste Support spécifique doit être inventorié depuis une autorité serveur distincte, pas déduit du texte documentaire.
- Responsable marché : vérifier operations.read, refus d'un marché non autorisé (y compris demande directe), board filtré en SQL et dossier autorisé seulement, jamais exposition globale de la vue centrale. Les actes C déjà acquis ne sont pas rejoués sans delta.
- Documentation : accès aux huit profils internes et refus client/non authentifié ; recherche accent-insensible, sélection métier, sommaire, liens internes, impression et navigation V43 uniquement vers destination/capacité disponible. Vérifier le refus après retrait de session ; guide 17 chapitres, illustrations historiques explicitement non certifiées. Pas de nouvelle API ni droit. Les liens métier non raccordés ou non autorisés restent explicites.
- Entrée normale : **À AUDITER** pour chacun des huit profils ; compatibilité historique maintenue jusqu'au GO de convergence et à la preuve D0. Tester /portail, connexion et retour V43 sur l'environnement autorisé, sans changer les redirections de production.

Sources : routes/hub.js (hubRead, hubBoardRead, hubAuth, attachHubReadAuthority), services/hub-global-board.js, services/session-capabilities-service.js, bootstrap/html-routes.js, public/dashboards/canonical/documentation.html, public/dashboards/canonical/js/navigation-policy-v4.js. Contrôles isolés : adaptateurs réels, renderer et boot avec fetch/DOM simulés ; aucun test PostgreSQL, Chromium ou login réel exécuté ici.
