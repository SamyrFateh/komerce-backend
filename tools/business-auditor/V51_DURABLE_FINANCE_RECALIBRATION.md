# Recalibration Finance durable — #5381

Statut : **NOT_PROVEN sur staging**. Ce lot prépare un nouvel oracle, distinct de la vérité historique V38 ; aucun changement de résultat attendu du benchmark historique. L'ancien contrôle V4 reste rouge tant que sa campagne versionnée n'a pas été revue.

## Observations à collecter sur staging autorisé

Sur commande de test à capture EUR connue, identifiant de marché et de commande exacts, preuve de paiement et FX d'origine ; aucune transaction réelle, uniquement PSP sandbox autorisé. Les trois parcours sont indépendants, avec des données de test approuvées. Consigner chaque résultat réel, traces PSP et écritures exactes ; ne pas créer d'évidence à partir des attentes de l'oracle.

| Cas | Gestes / ordre | Attendu à vérifier indépendamment |
|---|---|---|
| AB | Annulation puis remboursement PayPal | Refus de la seconde sortie ; vérifier le crédit legacy exact et aucune intention ou POST. Ce cas documente le comportement historique, il ne valide pas la doctrine du remboursement au payeur d'origine. |
| BA | Remboursement PayPal, annulation puis rejeu de la même clé | Un seul POST, une preuve GET exacte, une intention confirmée, une seule écriture, aucun crédit wallet, annulation refusée, rejeu sans nouvelle sortie. |
| UNKNOWN_REPLAY | Réponse PSP inconnue puis rejeu exact | Deux réponses 202, une intention inconnue, un seul POST, pas de journal completed ni wallet, commande non remboursée. |

## Point de vigilance distinct

Le calcul de clôture actuel dans order-fx-snapshot.js lit les remboursements déjà enregistrés ; vérifier séparément la concurrence entre annulation et intention PayPal non résolue (risque source, pas bug reproduit). Ne pas considérer UNKNOWN_REPLAY comme couverture de cette concurrence.

## Exécution technique

`node --test tools/business-auditor/v51-durable-finance-oracle.test.js`

Les tests synthétiques vérifient l'oracle et les contre-exemples, pas le moteur ni le staging. La sortie interdit explicitement toute certification. Le runner de collecte staging, les artefacts vérifiables, la revue du nouveau corpus et son intégration à la campagne V4 restent à faire. Aucun clone de DB ou nouveau workflow physique ajouté. Aucun nouveau contrôle de production.
