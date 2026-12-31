# Doctrine des notifications client Komerce

> **Version** : 2026-08 — information essentielle dans l'application, canal WhatsApp utilitaire strictement borné.

## Principe

Une notification client représente le dernier jalon client utile de la commande, sans répétition pour un statut déjà acquitté.

Elle signale une information qui demande une action ou dont l'absence ferait perdre quelque chose au client. La vérité détaillée reste dans la feature concernée, notamment l'onglet Commandes.

## Jalons de commande autorisés

- Commande reçue, ou en attente de paiement au relais pour une commande cash impayée.
- Paiement confirmé, préparation (commandée/en préparation), expédition, transit, disponibilité au relais, retrait, annulation et remboursement.

Un jalon = une clé unique par commande et client. Le bouton **OK** acquitte définitivement ce jalon. Un rechargement, la reconnexion, le polling ou un rappel H+12 ne rouvrent jamais le message. Le jalon suivant remplace le précédent non acquitté. Le bouton « Voir ma commande » ouvre le détail sans acquitter. Les actions métier restent visibles dans le suivi jusqu'à leur réalisation.

La réconciliation lit uniquement l'état durable de la commande. Les anciennes commandes terminales sans aucune notification précédente ne sont pas rétroactivement notifiées par la lecture du feed.

## Événements exceptionnels

Le moteur accepte le contrat `order.exception.*`, mais aucun déclencheur générique n'est inventé. Chaque exception doit être branchée depuis une vérité métier confirmée et fournir :

- un titre compréhensible ;
- l'information strictement nécessaire ;
- l'action attendue dans l'onglet Commandes ;
- une clé idempotente stable.

Une exception sans action ou simple détail technique ne devient pas une notification client.

## Invariants

- Une notification est créée uniquement après un événement métier confirmé.
- L'émission est idempotente par utilisateur, événement et entité.
- La lecture et l'acquittement exigent une session et filtrent le propriétaire.
- Acquitter masque le bandeau mais ne modifie jamais le statut de la commande.
- Une commande `available` reste mise en évidence jusqu'au retrait, même si le bandeau est acquitté.
- Le retrait, l'annulation et le remboursement remplacent les anciens jalons ouverts par leur propre information.
- Une émission manquée est réconciliée depuis la vérité du statut commande à la prochaine lecture authentifiée.
- L'absence de session masque silencieusement le bandeau et ne déclenche pas un parcours OTP.
- Sans notification réelle, aucun conteneur de bandeau n'est monté et le header conserve sa géométrie canonique.
- Un message qui attend un geste ou une lecture du client (paiement au relais, colis à retirer, incident, annulation, réponse à une demande) s'affiche sur une seule ligne mangue claire, dans la page sous le hero, sur desktop comme mobile. Il ne recouvre ni le header, ni le hero, ni le catalogue, et disparaît après acquittement (décision du propriétaire, 31/12/2026).
- Une simple nouvelle (commande enregistrée, paiement confirmé, préparation, transit, retrait, remboursement) devient une pastille mangue sur « Commandes » ; ouvrir « Commandes » l'acquitte.
- L'application visible rafraîchit au plus une fois par minute ; ce polling ne crée aucun nouvel événement.
- Aucun document ni lien documentaire n'est envoyé par WhatsApp.
- Les notifications standard de commande passent exclusivement par le moteur in-app ; WhatsApp demeure un canal OTP, et non un canal de suivi de commande.
- Les animations respectent `prefers-reduced-motion`.

## Hors périmètre

- remplacement ou contournement de l'OTP ;
- push navigateur ou natif ;
- nouvelle campagne email, SMS ou WhatsApp, et toute duplication du jalon « disponible » ;
- centre bavard listant tous les mouvements ;
- compteur artificiel destiné à augmenter l'engagement.

L'OTP reste un sujet d'authentification séparé. Une évolution ultérieure pourra réduire sa fréquence par session durable ou passkey, sans affaiblir la preuve d'identité.
