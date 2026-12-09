# Amendement — Qualification et continuité des offres sans API (V1)

**Décision propriétaire : 8 décembre 2026.** Règles métier validées dans leur principe ; raccordement et certification à réaliser. Cet amendement complète `DOCTRINE_INTERNAL_MANAGED_CATALOG.md`, `DOCTRINE_PROCUREMENT_FULFILLMENT.md` et `AMENDEMENT_SOURCING_CONTINUITE_DELTA_DISPONIBILITE_V1.md`. Il prévaut sur leurs dispositions permettant de découvrir le vendeur ou le coût au Hub après une vente. Aucun changement de modèle commercial ou logistique.

## 1. Invariants

- Komerce commercialise une offre définie avant la vente, quel que soit le canal d'achat. Le manuel est un mode d'exécution, pas de construction de l'offre.
- Avant commercialisation : fournisseur réel référencé et actif, identité produit/unité exacte (référence stable non ambiguë, sans fabriquer une identité API), coût d'achat positif et devise, disponibilité et conditions d'achat documentées, prix client affiché et validé par le moteur économique, exposition marché autorisée.
- Le Fournisseur central Hub coordonne les achats ; il ne remplace jamais l'identité de la source qualifiée. Une offre incomplète peut rester brouillon, mais ne peut pas être vendue sur commande. Le stock interne déjà acquis conserve son parcours distinct.
- Canal de transmission, mode et conditions de règlement : paramètres connus avant exécution. API, transmission manuelle à distance et achat direct sont des modalités du même flux. Aucun canal ne déroge aux contrôles commerciaux.
- Le Hub exécute, ne source pas, ne négocie pas une nouvelle offre et ne modifie pas unilatéralement le prix ou l'identité vendue.

## 2. Continuité proactive

Réutiliser les observations et deltas du sourcing, le contrôle d'exposition et les mécanismes existants de suspension. Ne pas ajouter un second moteur ou interrupteur de sourcing.

- Pour chaque offre/unité : preuve de dernière vérification, provenance, coût et devise, disponibilité réelle (ou capacité documentée de fournir sur commande), conditions et validité. Ne jamais inventer un stock. Une offre sur commande n'est pas un stock physique.
- Trois états métier dérivés : VALIDE, À RENOUVELER (alerte avant échéance), SUSPENDUE (expiration, incertitude bloquante ou retrait). Les durées et seuils doivent être paramétrés selon la source et validés, sans valeur arbitraire imposée par cet amendement.
- Revalidation groupée possible sur un tarif ou fichier fournisseur daté, dont le périmètre et les références sont vérifiés. Une ligne absente d'un fichier partiel ne vaut ni retrait confirmé ni revalidation.
- Comparer les observations d'une même unité. Un changement de prix entraîne réévaluation économique et actualisation approuvée de l'offre pour les ventes futures. Aucun effet rétroactif sur les commandes engagées.
- La suspension bloque les nouvelles promesses, y compris via un ancien panier ou un appel direct au serveur. L'obligation de traiter les commandes existantes demeure. Une revalidation ne lève pas les autres motifs de suspension.

## 3. Vente et PO

Avant l'engagement client, vérifier côté serveur la qualification, la fraîcheur, le prix marché et la disponibilité pour la quantité exacte. Couvrir toutes les voies de commande et de paiement, sans déplacer arbitrairement la frontière de capture.

Figer dans la transaction commerciale les conditions acceptées et la référence/version de l'offre d'approvisionnement ; transmettre à la PO l'identité de l'unité, le fournisseur réel prévu, la quantité, le coût et sa devise, le canal d'exécution et le Hub. Ne pas relire un coût modifié comme s'il était celui de l'engagement initial.

Avant tout engagement fournisseur irréversible, vérifier la conformité à la PO. Une offre sans API exige une vérification manuelle documentée, pas une dispense. Ne pas faire passer une constatation après achat pour une autorisation préalable.

## 4. Écart avant achat et réconciliation

Deux gestes Hub : exécuter une PO conforme ; signaler un écart avant achat. À tout écart de prix, de disponibilité, de quantité ou d'identité pertinent, suspendre les lignes concernées et informer Komerce. Informer le client et recueillir sa décision avant de poursuivre selon les options commerciales applicables. Le prix client initial reste inchangé tant qu'aucune nouvelle proposition distincte et consentie n'est légalement applicable. Le maintien aux conditions initiales, l'accord explicite sur une nouvelle proposition ou l'annulation/remboursement selon les droits du client sont distincts et tracés. Pas de supplément automatique. Pas de substitution silencieuse. Pas d'achat improvisé.

Un fournisseur alternatif doit être déjà qualifié pour l'unité exacte ; toute réaffectation passe par une décision autorisée avant achat. L'achat multi-vendeur n'est pas le parcours nominal ; il ne contourne jamais ces conditions. Un incident sur un achat déjà exécuté est constaté et rapproché financièrement, sans effacer le fait ni le présenter comme autorisé a posteriori.

En confirmation nominale, les données attendues sont en lecture seule ; le Hub atteste la conformité et fournit la preuve. Distinguer coût attendu, coût engagé, montant payé et preuve de paiement. Le canal et le moment du règlement restent ceux du fournisseur et de l'autorisation prévue.

## 5. Raccordement minimal et ordre de réalisation

1. Examiner et amender les exemptions `central_hub_manual` dans le connecteur, la normalisation, la certification et les gardes catalogue/checkout ; conserver les brouillons, les stocks acquis et les parcours API.
2. Réutiliser la continuité sourcing, la tarification économique et les blocages existants ; traiter les produits manuels historiques par inventaire et requalification, sans inventer des données ou réécrire les commandes passées.
3. Raccorder le snapshot commercial et celui de la PO aux faits qualifiés ; garantir l'autorité serveur aux frontières d'achat et de confirmation.
4. Raccorder les incidents, les décisions client et les autorisations existantes ; simplifier le formulaire canonique ensuite.
5. Recette locale isolée, sans achats/paiements externes ; une PR consolidée après preuve. Le M06 historique reste acquis sur son périmètre technique ; il n'est pas une preuve de conformité à cet amendement.

## 6. Matrice de recette (à implémenter et exécuter)

| ID | Cas | Attendu |
|---|---|---|
| Q01 | Offre manuelle complète et fraîche | Publication, prix client et achat autorisables |
| Q02 | Vendeur, référence exacte, coût ou devise absents | Brouillon possible, vente refusée |
| Q03 | Prix marché absent ou garde économique refusée | Vente refusée |
| C01 | Validité proche de l'échéance | Alerte préventive, sans prolongation fictive |
| C02 | Validité expirée, ancien panier, accès API direct | Nouvelle vente refusée côté serveur |
| C03 | Tarif groupé partiel | Seules les références effectivement revalidées gagnent en fraîcheur |
| C04 | Requalification réussie, autre gel actif | L'autre gel reste effectif |
| P01 | Commande engagée puis changement catalogue | Snapshot initial intact |
| P02 | Achat manuel conforme, direct ou différé | PO complète, confirmation et preuve, aucun champ commercial à redéfinir |
| P03 | Prix fournisseur modifié avant achat | Suspension, information Komerce et client, aucune exécution avant décision |
| P04 | Indisponibilité ou reliquat | Pas de substitution ni d'achat improvisé |
| P05 | Fournisseur alternatif ou multi-vendeur | Qualification exacte et autorisation préalables obligatoires |
| P06 | Tentative API directe de confirmation non autorisée | Refus serveur, aucune écriture d'achat ou de paiement |
| R01 | Achat conforme puis rapprochement | Coût engagé et paiement distingués, preuve et audit |
| R02 | Stock interne existant / fournisseur API | Pas de régression ni de PO artificielle |

**Statut :** doctrine et critères d'acceptation ; aucun test vert déclaré avant exécution réelle. Aucun changement de données, déploiement ou commit imposé par ce document.
