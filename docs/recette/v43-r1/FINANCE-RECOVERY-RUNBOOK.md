# Finance V43 — procédure de rapprochement d'une opération conservée (#5412)

Statut : procédure conservatoire avant certification, **pas** une autorisation de purger un blocage. Aucun nouveau droit de décision financière.

## En cas d'interruption ou refus

1. Ne pas répéter le geste physique, bancaire ou PSP. Les formulaires de consignation ne déclenchent pas ces paiements externes. Garder le navigateur/profil d'origine et le contexte d'acteur/marché.
2. Relire le dossier et relever la référence métier, la clé de reprise, l'acteur, le marché, la date, le contenu figé et l'erreur (sans transmettre de secret, pièce d'identité ou donnée bancaire dans une issue publique). La clé seule n'est pas une autorisation.
3. Si l'accusé exact est déjà conservé, utiliser uniquement la relecture. En cas de perte de réponse, ne reprendre que le même geste figé via le bouton prévu, après vérification de l'autorité et du fait externe. Une reprise ne doit jamais recréer un paiement externe. Si la situation est incohérente, suspendre.
4. Escalader au responsable Finance / administrateur habilité ; il rapproche le fait canonique, sa preuve originale et la transaction/audit correspondants. Si un fait exact est retrouvé, seule sa relecture autorisée permet de lever la reprise. Si le fait est absent ou ambigu, conserver le blocage ; l'absence de ligne à un instant donné ne prouve pas l'absence définitive d'une requête encore en vol.
5. Ne pas supprimer le stockage du navigateur, changer de profil pour contourner le blocage, produire une nouvelle clé pour le même geste, ni créer de contre-écriture pour masquer une opération inconnue. Un conflit HTTP, une perte d'habilitation, un refus 4xx/404 ou un timeout ne suffisent jamais à autoriser une purge.

## Sources de rapprochement

- F1 fournisseur : paiement d'exécution, référence de preuve, idempotency_key, actor recorded_by, fait supplier_payment_settlements ; GET individuel avec autorité B4 et acteur.
- F3 déclaration/remise/contrôle/revue : référence dépôt, clé, acteur, marché, audit de création/réception/contrôle/revue et fait canonique ; GET operation existant. Contre-écriture/perte : référence de fait et audit exact. Aucun solde déduit d'un simple accusé.
- F4 règlement marché : événement append-only READY_ATTESTED/REQUESTED/PAID/RECEIVED avec la clé et la préparation ; GET opérations existant. Pour le délégué, ne jamais contourner la restriction à l'affectation active.
- F4 facture Hub : période, empreinte du relevé, facture, issued_by/paid_by et référence bancaire ; relire le relevé canonique. Ne jamais fabriquer une facture ou modifier une preuve pour débloquer le navigateur.
- G8 : les obligations et autorisations restent dans leurs parcours historiques ; résultat PSP incertain = rapprocher l'exécution existante, pas de nouveau paiement.

## Critère restant de clôture du point 5

Le déblocage autonome est implémenté pour les clés des quatre gestes de règlement marché sur affectation active et pour les règlements fournisseurs B4 (migration candidate 466 et verrou de chaque writer). Pour le fournisseur, une nouvelle préparation V43 utilise une clé UUID distincte de la référence bancaire, qui demeure unique pour la consignation canonique. Les préparations historiques restent relisibles ; une ancienne clé clôturée n'est jamais réutilisée. La garde F3 est également raccordée aux mêmes verrous de déclaration, réception/contrôle, revue et corrections centrales. Les factures Hub sont également raccordées : émission sérialisable conservée, registre avec réservation unique atomique de la clé exécutée ou clôturée dans la transaction du writer. Les préparations historiques sans clé ne peuvent être clôturées ; reprise historique exacte seulement. La certification réelle de l’ensemble reste obligatoire. Le bouton de clôture exige que les faits externes soient rapprochés, interdit tout abandon d'un accusé déjà connu et ne constitue jamais une annulation de paiement ou de dette. Pour l'autoriser, il faut un contrat serveur terminal durable associé à l'acteur, au périmètre, à la clé et au contenu exact, sérialisé avec **le même verrou et la même transaction d'autorité que le writer**. Une décision de non-exécution doit empêcher toute écriture tardive avec cette clé, y compris si une requête était en vol ; une preuve d'exécution existante doit prévaloir. Refus de session/autorité et erreurs ambiguës ne sont jamais transformés en décision terminale. Le mécanisme doit être testé en PostgreSQL concurrent (réponse perdue après commit, abandon avant/pendant requête, reprise autre onglet, autre acteur, réaffectation, révocation, rollback), puis Chromium sur les vrais formulaires. Tant que ces preuves manquent, le point 5 reste NO GO.

## Limites

Ne pas assimiler le montage G8 ou les exports commerciaux à une certification des gestes. Aucun changement de moteur ECO, de droits, de PSP live ni de staging n'est autorisé par cette note.
