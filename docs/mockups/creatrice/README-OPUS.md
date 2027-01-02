# Dossier de transmission Opus — Profil Créateur / Créatrice — 02/01/2027

**Décision demandée par le propriétaire dans la conversation : transmettre l'ensemble à Opus pour mise en œuvre du lot 1.** Ne pas activer les ventes rémunérées, les règlements ou un déploiement commercial sans validation séparée.

## Sources de vérité
- [Doctrine chantier sur main](https://github.com/SamyrFateh/komerce-backend/blob/main/docs/chantier/STATUS.md) — « Profil Créateur et ses ventes ».
- [Revue finale d'architecture GPT](https://github.com/SamyrFateh/komerce-backend/issues/5427#issuecomment-8305565587) — points P0, interfaces natives et conditions de passage.
- [Maquette V5](./Komerce-Espace-Creatrice-V5.html) **référence UX de mise en œuvre** (blob 3ecc6e2739e018acbaf8b538ac707e022d85a512) : conserver 4 tuiles, profil spécifique, fiche universelle, menu fournisseurs et mini-atelier dans Prix. Réutiliser les composants de V44 ; pas de réinterprétation, pas de recopie de code de démonstration.
- [Démo V6](./Komerce-Espace-Creatrice-DEMO-V6.html) : cas kasaka guidé, images d'exemple intégrées.
- [Mini-application interactive](./Komerce-Creatrice-Mini-Application.html) : entraînement autonome, création fictive de fournisseurs/produits, simulation de ventes et gains, données locales fictives.
- [Guide visuel](./Komerce-Guide-Visuel-Creatrices.pdf) : sept étapes, format téléphone, écrans redessinés en illustration.

Télécharger les fichiers HTML et les ouvrir dans le navigateur (GitHub n'exécute pas la prévisualisation HTML). PDF partageable sur WhatsApp. V6 et mini-application sont des artefacts d'entraînement, sans API/DB/PSP, pas une preuve de recette métier ; les commandes de simulation et le faux visa ne doivent jamais être portés en production. Les parcours JS du mock ont été vérifiés en environnement simulé, pas certifiés sur un vrai téléphone.

## UX arrêtée
Menu d'entrée : Créer un produit / Mes produits / Mes fournisseurs / Mes ventes. Les gains sont une projection dans Mes ventes, jamais un menu ou registre parallèle. Guide « Comment faire ? », mobile-first, photos depuis appareil photo ou galerie via composant canonique de dépôt ; fournisseur = nom, filière, contact et image d'identification (enseigne/atelier/carte/profil professionnel), distincte des justificatifs commerciaux. Mini-atelier facultatif dans Prix : saisie directe ou coût total réellement engagé / quantité produite -> coût d'achat unitaire, coefficient -> prix proposé. Le coefficient n'est pas le taux convenu. Champs d'autorité masqués ou readonly, et interdits côté serveur.

## Lot 1 — GO de conception/implémentation, sous garde
- Identité existante, capacités minimales explicites + attribution et marché, aucun droit admin/manager ou local_offer.manage élargi. Réutiliser fiche et brouillons, registre fournisseurs, médias et writer de prix natifs. Contrôle serveur de chaque objet, y compris médias, et des payloads. Ne pas exposer les données clients, autres créateurs, marges internes.
- Premier produit d'un nouveau fournisseur soumis au visa de l'autorité compétente (Hub/Direction ou responsable marché); suivants sans visa répétitif si contrôles satisfaits. Qualification atomique, verrouillée/idempotente ; rejet et reprise sans auto-approbation. Photo fournisseur n'est pas preuve d'achat. Quantité produite != stock réceptionné. Préserver les parcours existants et les gardes catalogue/stock/prix/SKU.
- Flag fermé par défaut : aucune vente créateur rémunérée effective avant lot 2 (gate, attribution/gel, assiette). Pas de mise en production ni de nouvelle route de simulation.
- Respect AGENTS.md : contexte packs, arch:impact, Feature First / owners, tests négatifs et concurrence, préflight rapide + CI officielle puis recette sur cible attestée suivant doctrine en vigueur. Vérifier fidélité V44 et comportement mobile (appareil photo/galerie) selon modalités de recette approuvées. 
- Inscrire le chantier et l'état factuel dans STATUS.md, ne pas annoncer un PASS de recette sur mock.

## Lots 2 et 3 — conditionnels
Lot 2 : assiette hors transport/douane (maritime intégré au prix catalogue, point d'arbitrage bloquant), taux versionné, attribution et montant figés au COMMIT natif de la ligne; rémunération dans moteur économique, promo financée Komerce protégée, versement après remise payée + délai de retour applicable et absence litige; quantité remise partielle, SAV/remboursement, pas de gain sur remplacement gratuit; projection Mes ventes. Départ d'un créateur : droits gelés conservés, nouvelles ventes à arbitrer.
Lot 3 : finance, writer et propriétaire du règlement validés, preuve, rapprochement, idempotence; jamais wallet ou ledger concurrent. Avis comptable et GO séparé avant activation.
