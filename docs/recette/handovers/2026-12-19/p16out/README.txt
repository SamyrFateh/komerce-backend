P16.2 - configuration organisationnelle reelle (Groupe/KM/CM/CG). Local uniquement, cible komerce_p16_test / HTTP 3918.
Copier dans D:\Users\fsamy\Downloads : Komerce-P16.ps1, Run-P16.cjs, Guard-P16.cjs, manifest.json (meme dossier).
Lancer :
cls; & powershell.exe -NoProfile -ExecutionPolicy Bypass -File "D:\Users\fsamy\Downloads\Komerce-P16.ps1"
Options : -Step P16.2|all  -Pause <sec> (mode pedagogique)  -Replay (rejeu explicite, refs suffixees _R<n>)  -FallbackCenter STR (repli explicite si le centre P16 n'est pas navigable dans l'atelier)
Reprise : checkpoints D:\Komerce\Recette\cache\p16-checkpoints-98a8c5e2275eac33e0bf4874\P16.2.json ; rapport + captures : D:\Komerce\Recette\cache\p16-<horodatage>\report.json
P16.3 -> P16.7 : NOT_BUILT. Aucun PASS metier n'est revendique avant execution locale.
