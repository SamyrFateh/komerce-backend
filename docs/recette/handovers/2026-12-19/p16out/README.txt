P16.2 -> P16.7 - qualification metier reelle (Groupe/KM/CM/CG). Local uniquement, cible komerce_p16_test / HTTP 3918.
Copier dans D:\Users\fsamy\Downloads (meme dossier) : Komerce-P16.ps1, Run-P16.cjs, Lots-P16.cjs, Guard-P16.cjs, manifest.json
Lancer :
cls; & powershell.exe -NoProfile -ExecutionPolicy Bypass -File "D:\Users\fsamy\Downloads\Komerce-P16.ps1"
Options : -Step P16.2|P16.3|...|P16.7|all (defaut all)  -Pause <sec> (pedagogique)  -Replay (rejeu explicite, refs _R<n>)  -FallbackCenter STR
Ordre conseille : executer P16.2 d'abord (-Step P16.2), puis all (les acquis sont relus sans reecriture).
Reprise : checkpoints D:\Komerce\Recette\cache\p16-checkpoints-98a8c5e2275eac33e0bf4874\P16.json
Rapport : D:\Komerce\Recette\cache\p16-<horodatage>\report.json + P16-consolidated.json + captures
Etats : PASS / ACQUIS / RESERVE (donnee non decisionnelle, jamais PASS) / BLOCKED (raison exacte) / FAIL.
Jamais execute : aucun PASS metier revendique.
