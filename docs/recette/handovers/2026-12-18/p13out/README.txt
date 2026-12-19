KOMERCE M06 P13 - LOT FINAL DE RECETTE
1. Extraire le ZIP dans un repertoire distinct.
2. Executer Komerce-P13.ps1 (sans -Resume). Cette commande effectue l'audit
   hors ligne (13 controles), puis ouvre Chromium local pour six sondes
   de navigation en lecture seule. Seul le POST d'authentification est autorise.
   Le journal permanent est compare avant/apres. Aucun PASS metier n'est cree.
3. Transmettre le bilan complet. La reprise -Resume est distincte, exige un
   sondeur vert et un journal identique. Elle conserve les controles natifs,
   les reservations et le write-journal. Ne pas lancer avant revue du bilan.
Les futures etapes metier ne sont pas prouvees par les mocks ni par la lecture
du runtime au stade arrived. Un test HTTP/PG complet avec mutations en base
isolee necessite un clone du runtime et de la base avec garde et empreinte
distinctes. Aucune certification ni validation 14/14 n'est declaree.
