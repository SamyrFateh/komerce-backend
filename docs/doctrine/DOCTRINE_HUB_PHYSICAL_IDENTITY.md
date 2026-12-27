# Doctrine — HUB Physical Identity, Allocation & Custody

**Statut : canonique — HUB-001 + HUB-002**  
**Domaine : logistics**  
**Date : 2026-09-15 — amendement propriétaire nomenclature V2 : 2026-12-10 et 2026-12-11**

## 1. Principe

Le Hub ne décide jamais à qui appartient économiquement un article. Il reçoit une vérité déjà décidée en amont et ne possède que sa matérialisation physique.

La chaîne autoritative est :

`Purchase Order exacte → order_item → product_sku → Supplier Order Identity → orders.market_id + destination → allocation Hub immuable → placement physique → custody`

L'identité physique est donc distincte de l'identité commerciale. Un opérateur peut déplacer, séparer, fusionner ou reconditionner de la matière ; il ne peut pas changer silencieusement le client, le Market, la destination, le SKU ou l'identité fournisseur auxquels cette matière est rattachée.

## 2. Autorités

Purchasing possède `purchase_orders` et la Supplier Order Identity utilisée pour acheter. Orders/Market possèdent la commande, `market_id` et la destination commerciale. Sourcing possède la résolution canonique en amont. Logistics/Hub possède les unités physiques, leurs placements, leur état et la custody.

HUB-001 est donc un consommateur des vérités amont, jamais un mécanisme de réparation de ces vérités.

Lorsqu'une vérité amont nécessaire manque ou se contredit, Hub peut constater l'impossibilité physique et mettre l'unité en quarantaine, mais le dossier d'exception reste gouverné par Incident Management. `resolver_domain` et `due_at` sont déterminés dès l'ouverture ; Hub ne peut pas fermer une erreur `UPSTREAM_TRUTH` par décision manuelle.

## 3. Allocation économique

`hub_purchase_allocations` est un snapshot append-only/immutable créé à partir d'une Purchase Order exacte. Il conserve au minimum :

- `purchase_order_id` ;
- `order_id` et `order_item_id` ;
- `product_sku_id` ;
- `supplier_id`, `supplier_unit_ref`, `supplier_order_identity` ;
- la quantité achetée ;
- `market_id` ;
- la destination autoritative (`destination_ref`).

Une PO historique ou ambiguë qui ne permet pas de reconstruire exactement cette identité n'est jamais devinée. Le physique correspondant est mis en quarantaine avec un incident gouverné, ou l'opération échoue fermé.

Une allocation ne se modifie pas. Changer son Market, son order item, sa destination ou son identité fournisseur signifierait une nouvelle décision économique amont, hors autorité Hub.

## 4. Identité et placement physiques

`hub_physical_units` représente ce que l'opérateur peut réellement manipuler : colis fournisseur entrant, unité de manutention ou colis Market sortant.

`hub_physical_unit_placements` répond à la question : « quelle quantité de quelle allocation se trouve actuellement dans quelle unité physique ? »

Les opérations `SPLIT`, `MERGE` et `REPACK` ferment les anciens placements et en ajoutent de nouveaux. Elles ne changent jamais `hub_purchase_allocations`.

La somme des placements actifs d'une allocation ne peut jamais dépasser la quantité achetée, y compris sous concurrence.

## 5. Multi-market et destination

Un colis fournisseur entrant peut légitimement contenir des allocations destinées à plusieurs Markets ou destinations. Le Hub est alors un point de transit neutre : aucune destination n'est inventée au niveau du contenant.

Avant la sortie, la matière doit être séparée explicitement. Toute unité qui passe à `PACKED` ou `DISPATCHED` doit contenir au moins une allocation active, exactement un `market_id` distinct **et exactement une `destination_ref` distincte**. Être mono-Market ne suffit pas : deux relais différents du même Market ne peuvent jamais partager silencieusement un même outbound.

Le `market_id` de l'unité physique est dérivé par le système depuis les allocations puis devient immuable. La destination reste dérivée de l'allocation économique immuable et n'est jamais saisie par l'opérateur Hub.

Conséquence : KM, CM, CG ou tout futur Market peuvent partager un inbound, mais ni deux Markets ni deux destinations commerciales ne peuvent se mélanger silencieusement dans un outbound.

## 6. Custody et quarantaine

`hub_custody_events` est append-only. Il trace les transitions d'état, entrées/sorties de placement, opérations physiques et constats irréversibles.

Cycle nominal :

`RECEIVED → IDENTIFIED → QUALITY_CHECKED → LOCATED → ALLOCATED → PICKED → PACKED → DISPATCHED`

`QUARANTINED` est le fail-closed opérationnel lorsqu'une identité ou un état physique ne permet pas de poursuivre avec certitude. `SUPERSEDED` clôt une unité vidée par une opération physique explicite.

Une quarantaine provoquée par une vérité Purchasing/Orders non prouvée ouvre dans la même transaction un incident `UPSTREAM_TRUTH`. La sortie de quarantaine exige :

1. correction durable par le domaine `resolver_domain` ;
2. revalidation F3 du prédicat original ;
3. résolution de l'incident ;
4. rematérialisation des allocations/placements sur **la même unité physique**.

Tant qu'un incident actif référence l'unité physique, un `QUARANTINED → RECEIVED` direct est interdit. Les outcomes destructifs (`LOST`, `STOLEN`, `DESTROYED`, `DAMAGED_UNUSABLE`) restent irréversibles.

Aucune suppression d'historique n'est autorisée.

## 7. Outcomes physiques

Les constats `LOST`, `STOLEN`, `DESTROYED`, `DAMAGED_UNUSABLE` appartiennent à la vérité physique. Leur persistance et l'événement `physical_outcome_reported` de l'outbox F0 sont écrits dans la même transaction.

Le Hub ne rembourse, ne recommande et ne répare pas une Purchase Order dans cette transaction. Les domaines autoritaires aval consomment le fait durablement et décident de leur propre conséquence.

Un rejeu du même outcome est idempotent ; un outcome différent après un premier constat est refusé.

## 8. HARD STOP

HUB-001/HUB-002 échoue fermé notamment si :

- la Purchase Order n'a pas d'`order_item_id` / `product_sku_id` exact ;
- la Supplier Order Identity est absente ou invalide ;
- le SKU de la PO contredit le SKU vendu ;
- `market_id` ou la destination amont ne sont pas résolvables ;
- une quantité physique dépasserait la quantité achetée ;
- un opérateur tente de modifier une allocation économique ;
- une unité outbound est vide, multi-market **ou multi-destination** ;
- une opération tente de modifier le contenu d'une unité déjà `PACKED`, `DISPATCHED`, `QUARANTINED` ou `SUPERSEDED` ;
- une unité QUARANTINED possède encore un incident actif ;
- une réouverture physique tente de contourner la revalidation F3 ;
- un opérateur tente de sauter une étape du cycle nominal ;
- un geste terrain tente de revenir au vieux rail `parcel/order` au lieu de la boundary physique canonique.

## 9. Non-objectifs HUB-001

HUB-001 n'introduit pas de commande fournisseur automatique, de paiement fournisseur, de remboursement client, de réassignation commerciale, de nouvelle résolution Sourcing, ni de nouveau store de preuve. Les preuves physiques d'incident restent dans `scan_events` conformément à HUB-000/F3 ; `hub_custody_events` trace la custody et le lineage, pas une preuve concurrente.

## 10. HUB-002 — Operator Execution Cutover

HUB-002 ne crée aucune nouvelle table et aucune nouvelle vérité métier. Il rend la boundary HUB-001 exécutable par les opérateurs terrain.

La réception fournisseur canonique est `POST /api/scans/hub/receive`. Le payload transporte uniquement l'identité physique du colis et un manifeste explicite `{ purchase_order_id, quantity }`. L'opérateur ne fournit jamais `market_id`, destination, SKU, Supplier Order Identity ou allocation économique : le serveur les résout depuis la Purchase Order exacte.

Les opérations terrain suivantes passent exclusivement par `services/hub-operations.js`, qui ouvre la transaction puis délègue à `services/hub-physical-identity.js` :

- création d'un contenant `HANDLING_UNIT` ou `MARKET_PARCEL` ;
- transition d'une seule étape du cycle nominal ;
- `SPLIT`, `MERGE`, `REPACK` d'un placement physique ;
- revalidation d'une quarantaine via F3 ;
- constat d'un outcome physique via F0 ;
- `PICKED → PACKED` ;
- `PACKED → DISPATCHED`.

Le vieux `POST /api/hub/scan` basé sur `parcel_ref → order_id → safeSyncScanToParcels()` et le batch équivalent sont fail-closed (`410`) : ils ne mutent plus `parcels`, `orders` ou une vérité amont.

`POST /api/hub/pack` et `POST /api/hub/seal` conservent leurs URLs historiques pour limiter le coût de cutover, mais le champ `parcel_id` y désigne désormais l'UUID de la `hub_physical_unit` canonique. Le seal est donc strictement **physical-unit scoped** ; il ne peut plus expédier d'autres colis d'une commande par effet de bord.

Les surfaces lecture legacy (`/api/hub/pending`, `/search`, `/today`, `/stats/week`) restent des projections d'observation pendant le cutover. Elles n'accordent aucune autorité d'écriture et ne sont pas une source de vérité HUB-001.

## 11. HUB V1 — arrivée, ouverture, contrôle qualité et reconditionnement

La V1 distingue explicitement quatre identités/gestes. Ils ne doivent jamais être confondus.

### 11.1 `KOM-IN` — référence d'inbound attendue

Après création d'une Purchase Order, Komerce peut produire une référence déterministe `KOM-IN-...` et la transmettre au fournisseur.

Cette référence :

- désigne la Purchase Order Komerce à laquelle le fournisseur doit rattacher ses colis ;
- peut être imprimée en clair, CODE128 ou QR selon la capacité fournisseur ;
- est **optionnelle** : l'absence de coopération fournisseur ne bloque jamais le Hub ;
- peut être répétée sur plusieurs colis lorsque le fournisseur scinde physiquement une même PO ;
- ne remplace ni le tracking transporteur ni l'identité physique réelle du colis.

La préférence opérationnelle est :

`KOM-IN reconnu → tracking/référence fournisseur réconciliable → recherche manuelle`.

### 11.2 `KOM-RCV` — colis fournisseur physiquement reçu

Chaque colis physique arrivé au Hub reçoit une identité Hub propre `KOM-RCV-...`, distincte de `KOM-IN`.

L'arrivée peut être enregistrée **sans ouvrir le colis et sans déclarer son contenu détaillé** :

`arrivée → capture KOM-IN/tracking si disponible → RECEIVED`.

Si `KOM-IN` est reconnu, la PO attendue est connue mais le contenu physique n'est pas encore déclaré comme vrai. Si aucun rapprochement n'est disponible, le colis reste recevable en mode non réconcilié.

Le tracking fournisseur distingue notamment plusieurs colis physiques portant le même `KOM-IN`.

### 11.3 Ouverture et réconciliation du contenu

Le contenu détaillé devient une vérité Hub lorsque l'agent ouvre réellement le colis.

Le geste canonique est :

`RECEIVED → ouverture → constat SKU/quantités → réconciliation Purchase Order → IDENTIFIED`.

Une incohérence de PO, SKU, quantité, Supplier Order Identity, Market ou destination ne doit jamais être devinée : le colis passe en `QUARANTINED` avec incident gouverné.

Le contrôle qualité suit l'identification :

`IDENTIFIED → QUALITY_CHECKED`.

Le contrôle qualité est donc lié au moment où le produit est réellement visible et manipulable, et non au simple scan d'arrivée.

### 11.4 `KOM-ITEM` — identité physique après déballage, seulement si utile

Lorsqu'un produit ou lot perd une identité exploitable en sortant de l'emballage fournisseur, le Hub peut créer une `HANDLING_UNIT` étiquetée `KOM-ITEM-...`.

Le réétiquetage n'est pas systématique. Il est justifié seulement lorsqu'il préserve une identité utile pendant la manipulation : séparation de lots/destinations, code fournisseur inutilisable, regroupement, fractionnement ou autre besoin réel.

### 11.5 `KOM-BOX` — carton outbound Komerce

Le carton destiné à quitter le Hub est une `MARKET_PARCEL` avec identité `KOM-BOX-...`.

La matière contrôlée peut être déplacée du colis fournisseur ou d'un `KOM-ITEM` vers un `KOM-BOX` par `REPACK`, `SPLIT` ou `MERGE`. Ces opérations ne modifient jamais l'allocation économique.

Plusieurs sources fournisseur peuvent être consolidées dans un même `KOM-BOX` uniquement si les invariants outbound restent satisfaits, notamment mono-Market et mono-destination.

### 11.6 Principe opératoire V1

La chaîne observable est :

`KOM-IN éventuel → KOM-RCV → ouverture/réconciliation → contrôle qualité → KOM-ITEM si nécessaire → REPACK → KOM-BOX → PACKED → DISPATCHED`.

Komerce ne gère pas en V1 les racks, tables ou déplacements internes. Un scan ou une impression n'est demandé que lorsqu'il matérialise une nouvelle vérité utile.


---

## 12. HUB–RELAIS — doctrine canonique complémentaire (23/11/2026, amendée le 10/12/2026)

Cette section précise le tri, le regroupement et la remise aval. Elle complète HUB-001/HUB-002 sans transférer leurs autorités. En cas de formulation antérieure divergente sur la lettre ou sur la référence commerciale, la présente décision tranche **le périmètre Hub–Relais**. La certification technique et le GO restent indépendants.

### 12.1. Identités et responsabilités

- **Décision propriétaire du 10/12/2026 — nomenclature V2 (cible normative, non encore implémentée/certifiée)** : une racine unique par commande, jamais par vague. Format commun à la commande et aux unités : `MM-RRnn-LXXXXss`, 15 caractères, où `MM` est le marché réel, `RRnn` le code relais stable (deux lettres et deux chiffres), `L` la lettre de pré-tri A–Z, `XXXX` quatre caractères non ambigus du code commande (exactement deux lettres et deux chiffres en positions libres pour les nouvelles émissions) et `ss` le suffixe décimal à deux chiffres.
- `00` désigne exclusivement la commande mère ; `01` à `99` désignent exclusivement ses unités physiques individuelles. Exemple : commande `KM-MO01-B7Q4X00`, articles `KM-MO01-B7Q4X01`, `KM-MO01-B7Q4X02`, `KM-MO01-B7Q4X03`. En remplaçant les deux derniers caractères d'une référence d'article V2 par `00`, on retrouve la référence de sa commande ; la résolution autorisée vérifie toujours le rattachement persistant, jamais la seule ressemblance textuelle. Trois unités peuvent correspondre à un même SKU ou à plusieurs lignes.
- **Numéro court, décision du 10/12/2026 :** `LXXXXss` (7 caractères) est la projection exacte de la référence complète, non un deuxième identifiant généré. La commande porte le numéro court `B7Q4X00`, l'article 1 `B7Q4X01`, l'article 2 `B7Q4X02`. Afficher et rechercher ce numéro court quand le marché et le relais sont établis sans ambiguïté par le contexte autorisé ; conserver la référence complète dans les écrans transversaux, les échanges inter-sites et les preuves. Une recherche courte sans périmètre univoque doit demander la désambiguïsation, jamais choisir arbitrairement. Aucun numéro court n'est réputé unique mondialement ; l'unicité est bornée par le marché et le relais.
- Amendement propriétaire du 11/12/2026 : les quatre caractères contiennent exactement deux lettres de `ABCDEFGHJKLMNPQRSTUVWXYZ` et deux chiffres de `23456789`, dans n'importe quel ordre. La lettre métier de rangement L reste indépendante et inchangée. Capacité nominale des nouvelles émissions : 6 × 24² × 8² = 221 184 racines par lettre, soit 5 750 784 par relais ; la capacité résiduelle peut être inférieure en présence de compteurs historiques. Les références antérieures, y compris entièrement alphabétiques, restent lisibles et immuables. Conserver la permutation et les compteurs historiques sur 32⁴ positions ; consommer sans émettre les positions incompatibles, sans reset ni changement de modulo. La racine est unique dans le couple marché/relais pour toute la durée de conservation des commandes ; aucun recyclage, même après clôture, annulation ou remise.
- Deux commandes du même destinataire peuvent partager la lettre et la vague interne, mais ont nécessairement deux racines différentes, par exemple `KM-MO01-B7Q4X00` et `KM-MO01-B9T2K00`. Le code commande n'est ni un identifiant client permanent ni le code de la vague. Le regroupement temporaire reste en base.
- La capacité nominale est de 99 unités par commande. Vérifier la somme des quantités avant toute création/paiement ; un dépassement ne doit provoquer ni troncature, ni réutilisation, ni fractionnement silencieux. Toute extension de capacité ou politique exceptionnelle de remplacement dépassant les ordinaux disponibles exige un arbitrage versionné avant activation.
- Réserver les ordinaux de façon déterministe et atomique au checkout selon les lignes et quantités réellement vendues ; les persister avec leur rattachement exact à la commande et à l'order_item. Le constat physique et l'émission d'une étiquette ne deviennent possibles qu'à la réception attestée (ou au geste autoritatif du circuit stock local). Les réceptions partielles, annulations, reliquats, changements de COMBOX et remises partielles n'entraînent aucune renumérotation ni réattribution d'un ordinal émis. Un remplacement doit conserver le lineage et ne jamais confondre deux objets physiques ou deux preuves de remise ; le détail de son allocation reste à spécifier et certifier avant ouverture du geste.
- L'identité commerciale de la commande et les références d'unités sont stables et lisibles dans les interfaces autorisées. Les UUID, SKU, allocations, quantités, QR opaques, alias de secours et scans canoniques restent les autorités techniques. Aucun nouveau secret de retrait, identifiant commercial parallèle, code dérivé comme autorisation ou nouveau sac numérique.
- La V2 remplace la cible du 23/11/2026 (`CM-YA01-B7Q01` et ses suffixes `-01`, `-02`) pour les seules nouvelles commandes éligibles après implémentation, migration compatible, certification et GO explicite. Les anciennes commandes K+6, V1 structurées déjà émises et références G6 restent lisibles et immuables, sans migration rétroactive de leurs valeurs.
- Le Hub identifie la destination **marché + relais**, contrôle, étiquette, affecte et expédie. Le relais réceptionne, trie finement par commande/destinataire, localise et remet.
- Le Hub ne réassigne ni la commande, ni la destination, ni l'allocation Purchasing. Aucun sac numérique obligatoire ; lecture des sacs historiques conservée.

### 12.2. Moteur de vagues et lettres

- À la validation du checkout, le moteur **attribue et persiste une lettre de pré-tri par relais et vague**, incluse dans la référence commerciale structurée lors de la création ; celle-ci devient immuable après émission.
- Rotation A à Z avec réutilisation contrôlée des lettres à chaque relais ; les quatre caractères suivants distinguent les commandes sous une même lettre, indépendamment de la vague interne. L'attribution équilibre les quantités d'articles attendues, pas simplement le nombre de commandes ou clients. La cible indicative d'environ dix unités par lettre est une aide au tri, pas un plafond de capacité. Pour une nouvelle vague, sélectionner une lettre disposant de racines non attribuées ; la saturation d'une lettre ne doit pas bloquer les autres. Pour une vague existante, conserver sa lettre ; si sa capacité d'identifiants est épuisée, traiter explicitement l'exception sans modifier les références ni changer silencieusement le regroupement. La réservation doit rester robuste aux collisions et à la concurrence, et distinguer épuisement réel d'une simple série de collisions. Toute extension au-delà d'une lettre nécessite un arbitrage et une migration versionnée.
- Choisir une lettre admissible à charge prévisionnelle minimale, avec départage par rotation transactionnelle ; répartir les premières commandes plutôt que tout concentrer en A. Les opérations concurrentes doivent rester déterministes, idempotentes et sans doublons.
- Un destinataire **vérifié** au même relais et dans la même vague ouverte conserve son regroupement entre commandes ; ni nom, ni téléphone, ni payeur seul ne suffisent à établir l'identité. Une vague fermée n'est pas réouverte par une nouvelle commande.
- Une attribution existante n'est jamais réécrite silencieusement. Le regroupement est temporaire, non public, sans pouvoir d'autorisation de retrait. Les lettres peuvent être réutilisées après clôture, grâce à la clé interne relais + vague + attribution.
- **Deux niveaux distincts :** lettre prévisionnelle dès le checkout ; localisation physique confirmée au relais uniquement après constat réel. La lettre ne garantit pas qu'une étagère A soit libre. L'agent peut ne pas utiliser de bac, choisir une zone compatible ou déclarer un débordement traçable. Une suggestion ne constitue jamais une présence physique.
- Le moteur suit séparément charge prévue et occupation physique confirmée. Une COMBOX fermée compte comme une unité physique tant qu'elle n'est pas ouverte ; après déconditionnement, compter les unités réellement rangées. Ne pas assimiler quantité commerciale et nombre de contenants.

### 12.2 bis. Étiquette opérationnelle minimale — décision figée du 24/11/2026

**Le ticket n'est pas une fiche de commande.** Sa lecture doit rester rapide et son contenu non exploitable comme droit d'accès. Il comporte :
- **KOMERCE** et le type **ARTICLE** ou **COMBOX** ;
- **destination marché + relais** lisible en gros (ex. `CM · YA01`) quand cette destination est déjà vérifiée ;
- **un unique QR scannable** généré localement à partir d'un identifiant opaque, stable, non devinable et résolu côté serveur uniquement pour un acteur authentifié et autorisé ;
- un **petit code de secours opaque** (alias distinct et non réutilisé) pour saisie manuelle contrôlée si caméra ou douchette indisponible.

Le nombre « 1 / 3 » est **facultatif** et affiché uniquement si sa signification est vérifiée et stable à l'impression ; une livraison partielle ou une recomposition ne doit pas créer d'étiquette trompeuse. Les libellés produit, commande, racine de commande, vague interne, identité personnelle, prix, contact, secret/code de retrait, jeton ou URL publique de suivi ne sont **pas imprimés**. La référence commerciale V2 `KM-MO01-B7Q4X00`, la référence d'unité `KM-MO01-B7Q4X01` et leurs numéros courts restent résolubles dans Komerce, **mais ne sont pas encodés en clair dans le QR**. Si une ancienne étiquette permet d'exposer ces valeurs, elle n'est pas le modèle pour cette nouvelle impression.

Le QR n'est **pas un secret ni une preuve de remise**. Un téléphone extérieur peut le lire ; la réponse utile et tout changement d'état nécessitent une session Komerce autorisée, la validation du marché/relais/acteur et l'invariant physique concerné. Toute réception/mutation exige son writer canonique, sa quantité et sa preuve propre ; **scanner ≠ faire avancer automatiquement**.

Le contrat s'applique aux impressions **article et COMBOX** (80 mm et A4). QR généré localement (aucun service tiers), copie/réimpression sans mutation, CSP/no-store et HTML échappé. La même valeur scannée doit être acceptée par douchette clavier et par caméra mobile Chromium sur une **origine HTTPS**, avec refus explicite de permissions, inconnus, doublons, inter-marchés et inter-relais. Les tests à exécuter sur vrai staging : impression, caméra téléphone, résolution autorisée, sélection du bon geste physique puis oracles HTTP/PostgreSQL/tableaux de bord. Un scan simulé en navigateur ne remplace pas la preuve du matériel réel.

### 12.3. Hub : réception, étiquettes et COMBOX

- Réception fournisseur : rapprocher PO, SKU, variantes, quantités et lignes de commande ; attester seulement ce qui est réellement reçu. Les colis entrants peuvent contenir plusieurs commandes et marchés et n'héritent d'aucune lettre unique.
- Imprimer des étiquettes minimales sur les unités effectivement reçues ou sur un lot explicitement traçable, selon §12.2 bis : QR opaque, destination vérifiée et alias de secours ; les références commerciales et la variante restent disponibles **dans l'interface autorisée**, pas sur le papier. Jamais de nom, téléphone, prix ou secret de retrait.
- Préparer directement dans une KOM-BOX en scannant COMBOX et articles. Une KOM-BOX peut agréger plusieurs commandes et destinataires, **mais un seul marché et un seul relais de destination**. Une commande peut être répartie sur plusieurs KOM-BOX.
- À PACKED, imprimer/réimprimer l'étiquette COMBOX avec identité physique, marché, relais et compteurs dérivés du contenu réel. Réimpression sans mutation de custody ni d'inventaire.
- Les opérations SPLIT/MERGE/REPACK déplacent la matière et conservent l'historique d'allocations, quantités et custody. Pas de sac numérique intermédiaire.

### 12.4. Relais : réception, rangement, retrait

- Scanner l'expédition/COMBOX et attester chaque ligne/quantité effectivement reçue. Si 2 unités sur 3 sont reçues, enregistrer 2/3 et ouvrir l'écart : ne pas déclarer 3/3.
- Recherche autorisée par commande, référence d'unité, numéro court contextualisé ou code de retrait : afficher le rattachement exact à la commande mère et à la ligne/SKU, attendu, expédié, reçu, disponible, remis, manquant et reliquat, y compris si la commande traverse plusieurs COMBOX. Les anciennes références restent recherchables selon leur version. La référence d'unité n'est ni un QR ni une autorisation de retrait.
- Le repère alphabétique facilite le rangement ; le lieu exact est confirmé par l'agent, peut différer du pré-tri et reste propre au relais. Aucun bac physique ou numérique obligatoire.
- À la remise, vérifier le secret de retrait distinct et les habilitations, sélectionner **explicitement les articles et quantités physiquement tendus** ; enregistrer preuve, acteur, horodatage, commande, unité et quantités. Autoriser la remise partielle, conserver les reliquats, interdire toute deuxième remise des mêmes quantités. Le statut complet découle de la couverture réelle.
- Une livraison locale hors Hub utilise les mêmes principes de réception/placement/retrait, sans créer de fausse étape Hub.

### 12.5. Autorité, sécurité, compatibilité

- Autorités existantes : orders et order_items pour le commercial ; purchasing/PO pour les achats ; hub_purchase_allocations et placements physiques pour les quantités ; logistics pour custody, COMBOX, réception relais et remise.
- Aucun writer parallèle, aucune mutation de destination depuis le Hub, aucune fuite inter-marché/inter-relais. Le code de lettre, de vague ou d'étiquette ne vaut jamais autorisation de retrait.
- Les événements de scan, placement, déplacement, sortie et remise sont append-only/idempotents, avec acteur, site, marché, références et provenance. Mode sans scanner : saisie manuelle explicite et auditée ; perte réseau : ne pas inventer de preuve.
- Les anciennes références K+6, références structurées V1, commandes G6 et données physiques historiques restent lisibles ; pas de renumérotation ni de suppression des sacs historiques. Tout nouveau flag est OFF par défaut ; activation isolée locale/staging séparée du merge, production interdite sans GO commercial explicite.

### 12.6. Mandat d'implémentation V2 — après l'amendement propriétaire

La décision du 10/12/2026 prévaut sur la cible V1 des PR #5206 et #5737. Ces PR restent des acquis historiques, pas une preuve de V2. **Ce lot documentaire n'active ni ne modifie le code, la DB ou les flags.** La V2 doit être portée par un lot d'implémentation versionné : réservation transactionnelle des racines et ordinaux, regroupement interne et rotation A–Z, compatibilité du schéma et des lecteurs historiques, contrat d'identité unitaire canonique, propagation des références complètes et de leur projection courte dans les APIs et les écrans. Ne pas modifier rétroactivement la migration 426 appliquée ; toute évolution de schéma est additive/versionnée. Un seul writer canonique par vérité. Pas de seconde référence commerciale, pas d'identifiant reconstruit arbitrairement par le front.

Le contrat est transverse : boutique et suivi client, commandes et encaissements, achats/PO, Hub et KomBox, transport/douane, relais (réception, rangement, remise partielle), SAV et finance. Les scans restent fondés sur leurs identités opaques ; le QR, le code de retrait et le code de secours ne sont pas remplacés par la nomenclature.

### 12.7. Critères de certification avant les 46 scénarios

- Création d'une commande V2 `KM-MO01-B7Q4X00` et trois unités `...01`, `...02`, `...03` ; deux commandes d'un même destinataire partagent leur vague/lettre mais pas leur racine ; homonymes distincts ; numéros stables malgré réceptions partielles, annulations et remises. Vérifier 99 unités sous les autres gardes métier et refus explicite d'une 100e avant paiement, aucun recyclage, concurrence/idempotence, saturation/collisions, rotation A–Z par quantités.
- Numéros courts `B7Q4X00` et `B7Q4X01` exacts, recherche bornée au marché/relais, désambiguïsation des numéros identiques entre relais et marchés, remontée à la commande mère, aucune troncature ni confusion avec un code de retrait ou d'étiquette. Compatibilité K+6, V1 et G6, sans réécriture.
- M06 sur les vrais écrans avec captures nouvelles et preuve PostgreSQL/HTTP/Chromium de la V2 de bout en bout ; M01 KLEGC6F reste acquis dans son format historique, sans recréation ni renumérotation.
- PO partielle et étiquettes limitées aux reçus ; COMBOX multi-commandes ; commande multi-COMBOX ; scan doublé ; réimpression neutre ; marché/relais incompatible refusé.
- Réception 2/3 non complète ; remise 1/3 puis 2/3 ; aucun double retrait ; reliquats et incidents visibles ; aucune donnée sensible sur étiquette.
- Sur le **même SHA servi en staging** : préflight et CI requis verts ; gestes réels Chromium desktop, oracles API/HTTP, vérité PostgreSQL et dashboards. Verdict PASS/FAIL/BLOCKED/NOT_PROVEN, jamais PASS par simple présence d'écran.
- Aucun GO commercial, déploiement manuel ou activation de flag implicite par la fusion documentaire.

**Portée de ce document :** arbitrage canonique à intégrer dans les cartes et implémentations propriétaires ; il ne prétend pas que le code est certifié.

---

## 13. Hub Scan First — amendement du 25/12/2026

Mandat propriétaire du 25/12/2026, décisions D1–D7 de #5427, maquette `docs/recette/hub-scan-first/komerce-hub-visa-v6.html`. Cette section prévaut sur les formulations antérieures qu'elle nomme ; les autorités HUB-001 ne changent pas.

- **§11.4 et §12.7 (étiquettes) :** une identité unitaire est **réservée** à la validation de la PO et peut être imprimée aussitôt. Imprimer ne prouve rien : elle n'est **activée**, donc liée à une allocation et à un ordinal client, qu'à la réception conforme. Une pièce non conforme garde son identité, retirée et jamais réutilisée ; son remplacement reçoit une nouvelle identité liée à l'ancienne.
- **§11.3 (ouverture) :** une anomalie isole la pièce (bac rouge ou jaune), pas tout le colis. L'agent ne saisit aucune quantité.
- **§11.6 (emplacements) :** les **voies** deviennent des emplacements scannables, chacune avec un marché, un relais et un rail. Le rail est le transport ; la voie est le lieu. Racks et tables restent hors périmètre.
- **§1, §3 et §12.1 (client servi) :** l'allocation reste immuable. Les pièces sont proposées par date de paiement confirmé dans chaque PO. Le responsable Hub peut décider qu'une pièce encore en voie sert un autre client de la même PO, même variante et même prix d'achat : la réception est annulée puis refaite pour l'autre ligne, avec motif et conséquences tracés. Tout autre cas demande un arbitrage.
- **Scan de destination :** il vaut déclaration de conformité, pas preuve de dépôt.
- **Kanban géant :** projection en lecture seule, sans donnée client ni performance individuelle.
- **Trois activités, un seul profil d'agent (25/12/2026) :** Tri, Fermeture, Départ. L'activité appartient au poste ; le responsable la change quand le poste est libre. Chaque agent se connecte à sa prise de poste.
- **Fermeture :** étiquette rescannée obligatoire. Poids obligatoire en aérien, **facultatif en maritime** (décision propriétaire) ; une saisie de secours reste tracée. Si des pièces sont encore attendues pour la destination, seule une KomBox déclarée pleine se ferme ; sinon le responsable décide avec un motif.
- **Départ :** le chargement est confirmé au scan, dans une seule expédition, un seul marché et un seul transport. La remise exige le badge nominatif du transitaire **et** sa confirmation explicite ; elle est tout ou rien.
