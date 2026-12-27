# Hub Scan First — référence, conformité et essai physique

**Maquette de référence :** [`komerce-hub-visa-v6.html`](komerce-hub-visa-v6.html), 24/12/2026, SHA-256 `a8821e763bd85af1757c5bac8e280397dfe183c123ce9b735e5e4582bec762b2`. Figée : elle prévaut sur les prototypes précédents, et un test compare sa feuille de style à celle servie.
**Décisions :** D1 à D7, [#5427](https://github.com/SamyrFateh/komerce-backend/issues/5427#issuecomment-8013133669).

## Les trois écrans

| Écran | Adresse | Accès |
|---|---|---|
| Poste agent (douchette seule) | `/admin/hub-poste` | Agent Hub, admin |
| Kanban géant (aucun clic) | `/admin/hub-mural` | Agent Hub, admin |
| Supervision | `/admin/hub-responsable` | Admin, ou agent Hub à qui la Direction a confié une autorisation nominative |

Depuis le lot « postes agents », chaque poste porte une activité : **Tri**, **Fermeture** ou **Départ**. L'agent Hub arrive directement sur son poste ; « Kanban Hub » ouvre le mural ; l'ancien lecteur V44 ne sert plus qu'aux achats et dossiers du responsable (`/admin#dossiers-hub`).

| Poste | Gestes | Fin |
|---|---|---|
| Fermeture | KomBox → poids (facultatif en maritime) → étiquette collée puis rescannée | `Porter au départ` |
| Départ | Expédition → KomBox une à une → `TERMINE` → badge du transitaire → `PRISE EN CHARGE` | `Départ remis` |

Balance : mode clavier (HID), comme une douchette ; elle envoie `12.45 KG` puis Entrée. En panne : « Balance en panne : saisir le poids », tracé `SAISIE`.

## Conformité D1–D7

« Publié » = #5427. « Mandat » = exigence du mandat d'implémentation du 25/12/2026.

| | Règle | Réalisation | Preuve (test) |
|---|---|---|---|
| D1 | Publié : clients servis par date de paiement, par PO. Mandat : identité réservée dès la validation de la PO | `reservePurchaseOrderLabels`, dans la transaction de soumission. Libre ≠ reçue | nominal, 8 |
| D2 | Publié : marché imprimé, relais seulement s'il est unique. Mandat : double scan, aucune quantité saisie | Planche par PO ; article puis destination | nominal, réglages |
| D3 | Rail visible, hors de l'identifiant de la KomBox | Code KomBox neutre ; rail affiché à côté | 6, 7 |
| D4 | Une identité par pièce, même non conforme | L'étiquette du défaut est retirée, jamais effacée ni réutilisée | 1 |
| D5 | Publié : un écart bloque la PO, pas l'agent. Mandat : KomBox pleine, nouvelle destination | Terminer toujours possible ; `PLEIN` recalcule la destination | 4, 7 |
| D6 | Aucun changement silencieux de client | Proposition calculée, décision motivée du responsable, conséquences enregistrées | D6 |
| D7 | Publié : photo de chaque défaut. Mandat : pièce non identifiable isolée | Caméra du poste, sinon « photo à compléter » ; aucune décision sans photo ; bac jaune sans affectation | 1, 3 |

## Ce qui est réutilisé, ce qui est ajouté

- **Réutilisé sans double :** allocations, placements, custody, réception, codes fournisseur, étiquettes opaques, KomBox d'atelier, constat fournisseur, complétude des commandes.
- **Ajouté (migration 511) :** état réservé/activé/retiré d'une étiquette, voies, postes, colis ouvert à un poste, résultat de contrôle par pièce, alias unitaire fournisseur, réaffectations décidées, journal des scans.
- Un scan de destination vaut déclaration de conformité, **pas preuve de dépôt** : aucun logiciel seul ne voit une pièce posée dans la mauvaise caisse.

## Écarts assumés avec la maquette

| Maquette | Réel | Raison |
|---|---|---|
| `COLIS`, `ARTICLE 01`, `KOMBOX 008` | Code du colis, QR opaque, `KOMBOX` + code de secours | Codes réels déjà émis par KOMERCE |
| `DOUBLON`, `Réinitialiser`, console de simulation | Absents | Outils de simulation ; ils restent dans la maquette et sont rejoués par les tests |
| `SANS ETIQUETTE` prend la première identité | Demande le code produit ou la ligne du bon s'il y a plusieurs variantes | Sinon l'identité serait devinée |
| Colis terminé : refus | Second carton d'une même PO accepté après un second scan | Le fournisseur répète le même code KOM-IN sur tous ses cartons |
| `ANNULER` encore possible après `TERMINE` | Réservé au responsable (réouverture) | Le constat fournisseur est alors figé |
| Étiquette d'une pièce au bac jaune encore libre | Tenue jusqu'à la décision | Sinon la même identité servirait deux pièces |
| Mural de hauteur libre | Rétrécit pour tenir sur l'écran | Personne ne fait défiler un mural |

## Rejouer la recette

```bash
# PostgreSQL local jetable ; le nom de la base contient « hub ». Ports 3917 à 3919 refusés.
psql "$DATABASE_URL" -f docs/db/railway-live-schema.sql && node scripts/ci-db-bootstrap.js
npx jest --rootDir . tests/integration/hub-station-postgres.test.js
node scripts/recette/hub-scan-first-local-chromium.js   # captures dans test-results/hub-scan-first
```

Preuve technique locale. La certification fonctionnelle reste celle du staging (AGENTS §0.3).

## Recette sur le staging et recette guidée

GitHub → Actions → « Hub Scan First recette Chromium (staging) » → *Run workflow*. Lots fictifs isolés (commandes de simulation, relais, client et produits dédiés), réglages rendus à la fin.
- **recette** : parcours complet KM, CM, CG dans Chromium, avec `resultat.json` et captures.
- **guide** : prépare un lot intact par marché demandé (`KM`, ou `KM CM CG`). Puis `node scripts/recette/hub-scan-first-guide-page.js guide.json guide.html` produit la page de recette guidée : un geste à la fois, son QR, le résultat attendu et le visa.

## Essai physique avec une vraie douchette

**Matériel :** une douchette USB en mode clavier (HID) réglée pour envoyer **Entrée** après chaque code, un écran de poste, un grand écran, une imprimante 80 mm, une webcam, deux bacs, deux KomBox.

**Réglage de la douchette**
1. Ouvrir un bloc-notes et scanner une étiquette : le code doit s'écrire suivi d'un retour à la ligne.
2. Vérifier la disposition du clavier : `KQ1_` et `KOM-IN-` doivent sortir exactement ainsi. Si le tiret ou le souligné change, régler la douchette sur le clavier de l'ordinateur (français AZERTY).
3. Impression sans fenêtre : lancer Chrome avec `--kiosk-printing` et choisir l'imprimante 80 mm par défaut.

**Préparation (responsable)**
1. Supervision → « Ouvrir un nouveau poste », puis choisir son activité.
2. « Planches et codes » : imprimer les codes de commande et la planche d'une PO.
3. « Ouvrir une KomBox » deux fois, imprimer « Codes des KomBox ouvertes », les coller à l'ouverture du carton.
4. « Ouvrir une expédition », imprimer sa feuille et les badges des transitaires.

**Déroulé (agent, sans souris)**

| # | Geste | Attendu |
|---|---|---|
| 1 | Scanner le colis, puis une pièce étiquetée | Photo et variante en grand, destination en bleu, son médium |
| 2 | Scanner une mauvaise KomBox | Rouge, son grave, la destination reste affichée |
| 3 | Scanner la bonne KomBox | Vert, son aigu, compteur +1 au poste et au mural en moins de 5 s |
| 4 | Rescanner la même pièce | « Déjà compté », bac jaune, compteur inchangé |
| 5 | Pièce sans étiquette : scanner son EAN, `IMPRIMER`, coller, scanner le QR | Une seule étiquette sort |
| 6 | `DEFAUT`, `PHOTO`, `BAC ROUGE` | Photo visible chez le responsable |
| 7 | `PLEIN` puis la KomBox | Nouvelle destination sans rescanner la pièce |
| 8 | Débrancher le réseau pendant un dépôt, rebrancher | Rouge, puis vert, une seule pièce comptée |
| 9 | Recharger la page avec une pièce en main | Même instruction |
| 10 | `TERMINE` | Le mural annonce les pièces non reçues |

**Contrôle final, le seul qui prouve le dépôt :** vider chaque contenant et comparer pièce par pièce avec l'écran de supervision. **Une seule erreur silencieuse suffit à revoir la règle.**
