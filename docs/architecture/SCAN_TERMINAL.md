# Terminal de scan autonome — proposition V44, lot indépendant

Deux entrées same-origin, sans infrastructure de scan ni application de transfert :
- /scan/ : page HTML mobile et douchette HID (Entrée), caméra locale via BarcodeDetector si le navigateur l'implémente. Aucun CDN, aucun service tiers, aucune mise en file offline.
- /api/scan-terminal : API spécialisée, liste fermée de gestes. Aucun proxy vers une URL arbitraire, aucune session back-office émise.

## Authentification et appairage
POST /api/scan-terminal/pair, corps {}, session agent canonique, CSRF existant et authLimiter. Appairage depuis le navigateur agent ; transfert privé du jeton vers le terminal. JWT scope=scan:terminal, token_use=scan-terminal, audience et issuer propres, jti propre, échéance min(session parente, 8 h). Aucun token dans URL, cookie ou stockage persistant. Chaque appel revérifie la révocation de la session parente et du jeton, l'identité, le rôle et le rattachement relais actuels. POST /api/scan-terminal/logout révoque le jeton. L'authentification canonique refuse les tokens scoped. Les agents autorisés et l'admin peuvent appairer un terminal ; admin est obligatoirement read_only même si SCAN_TERMINAL_WRITES=1. Aucun rôle délégué/finance/client n'obtient ce jeton.

## Mode essai (défaut)
`SCAN_TERMINAL_WRITES` absent ou différent de `1` : seul `inspect_label` est autorisé, même via un appel direct de l'API. Jeton signé `mode=read_only` non promouvable ; désactiver le flag rabaisse aussi les jetons opérationnels existants. Ne pas activer les writers sans certification et GO séparé. POST /api/scan-terminal {action:inspect_label,code,market} pour Hub/Transitaire (marché actif) ; relais {action:inspect_label,code}, marché déduit de l'affectation DB avec capability `execution.parcel.receive`. Le résolveur canonique vérifie l'étiquette et son scope ; Transitaire limité aux KOMBOX. Admin : {action:inspect_label,code}, résolution par identifiant globalement unique (QR ou alias), marché actif détecté côté serveur sans sélection préalable, tous relais. Jamais de remise, garde, encaissement ou writer, même flag ON. Réponse type/alias/marché seulement. Aucune mutation métier, aucun justificatif client, pas de création d'étiquette. Authentification et révocation restent autorisées. Le code est envoyé dans le corps et non dans l'URL.

## Gestes réellement raccordés dans ce premier candidat (mode opérationnel, désactivé par défaut)
GET /api/scan-terminal : poste, échéance, opérations autorisées.
POST /api/scan-terminal : action explicite :
- agent_relais : pickup_open {credential}, pickup_scan {session_id,code}, pickup_confirm / pickup_cancel {session_id,confirmed:true} ; GET /api/scan-terminal/pickup/:sessionId relit le retrait. Autorité V35 existante, scope relais, code client, rate limiter, aucune action d'encaissement.
- agent_hub : custody_scan {market,shipment_ref,event_type:HUB_HANDOVER,code,proof_ref,confirmed:true}.
- agent_transitaire : custody_scan, mêmes champs, event_type CARRIER_ACCEPTED ou CARRIER_LOADED. Autorité custodyScans.confirmBoxScan, marché actif et rôles centraux existants, manifeste/étape/QR/priorité/double acteur/idempotence côté serveur.

Chaque corps ne contient que les champs du geste. L'autorité est l'acteur relu, jamais le body. Une erreur réseau/5xx bloque les mutations ; relire une session de retrait ou vérifier dans le poste métier. Aucun nouveau writer de domaine.

## Hors périmètre et preuves encore attendues
Réception fournisseur/contrôle, remplissage/retrait KOMBOX, fermeture, réception/tri relais et départ transitaire (preuve transport) nécessitent le contexte opérationnel exact de la maquette V44, à raccorder ensuite en reprenant les chaînes de gardes et les writers actuels. Ne pas traiter un QR PO partagé comme une identité unique de colis ni transformer un scan en confirmation de départ/dépôt. Ce candidat ne remplace ni R1/R4, ni leurs recettes M01/G6.

Caméra native : vérifier sur les terminaux cibles ; si BarcodeDetector n'est pas disponible, douchette HID ou saisie manuelle. Aucun fallback réseau. L'appairage doit être validé sur deux appareils distincts, y compris révocation, expiration, changement d'affectation, et refus du jeton sur les API non scanner. Avant fusion : context pack authz/route et arch:impact, prévol canonique, tests JWT réels, Chromium et scan physique. Aucun déploiement sans GO propriétaire.
