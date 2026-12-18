# V44 — capitalisation du 18 décembre 2026

**Archive de travail, pas une installation ou un déploiement.** Lire HANDOVER.md. Branche issue du SHA runtime validé efd5d4f298b4ef7593257208ce7e62ecbb631896.

- p13out/ : candidats et lanceurs de la qualification technique M06 finale.
- p14bis/ : sonde et vérifications des trois marchés (78/78 lecture seule).
- p15out/ : candidat de tir à blanc assemblé, audit source 9/9, Chromium local à exécuter. Voir p15out/STATUS.md. Le HANDOVER décrit l'état historique avant cette continuation.
- source-exports/ : les trois exports de sources transmis pour analyser les contrats ; ils ne constituent pas le runtime.
- Les chemins personnels Windows dans les documents et lanceurs de préparation ont été généralisés ; le manifest P14bis a été recalculé pour le candidat concerné. Sur Windows vérifier que Downloads est bien au chemin réel avant usage. Les originaux exacts restent dans le checkpoint privé.
- Les identités de recette synthétiques et empreintes de test sont conservées pour tracer les preuves, pas des secrets. Aucun fichier de coffre, .env, données PG, logs privés ni captures n'est inclus.
- M06 14/14 technique local ; P14bis 78/78 native readonly ; aucune certification globale ni preuve de mutation P15.
- Les correctifs et deltas du runtime Windows qui n'étaient pas dans les exports doivent encore être récupérés localement ; ne pas assimiler cette branche documentaire à la promotion complète. Aucun fichier canonique ni pipeline n'est modifié ici.
