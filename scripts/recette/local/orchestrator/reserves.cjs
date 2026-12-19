/** @komerce-arch-lite
 * @role local-recipe-reserves
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Explicit list of remaining reserves of lot B (mandate section 6 plus lot findings), each with justification and closing action.
 * @impact-areas recette
 */
'use strict';
const R=(id,title,why,action,owner)=>Object.freeze({id,state:'RESERVE',title,why,action,owner});
const RESERVES=Object.freeze([
 R('R01','P16 60/61 : decision de rentabilite','Observations insuffisantes pour une decision non triviale ; jamais PASS.','Creer un jeu d\'observations suffisant via parcours natifs puis relire P16.4 (rejeu cible).','Work'),
 R('R02','Consolidation historique P16 incomplete','Les rapports p16-* anterieurs au lot B n\'ont pas tous de proofHash ; certains runs sont absents de l\'inventaire.','Lancer komerce.ps1 report -Target P16 sur le cache reel ; completer l\'inventaire P16-Reports-Inventory.csv.','Work'),
 R('R03','Controle exhaustif des mutations capacites/prestataires','Allow-list par etape livree et testee en simulation ; ensembles reels de tables ecrites non verifies par execution.','Premier run reel P16.5 : lire les violations TABLE_NOT_ALLOWED_FOR_STEP et ajuster write-allowlist.cjs uniquement sur preuve.','Work'),
 R('R04','Persistance du superviseur P16','Service Komerce-V44-Recette-P16 non installe/valide ; signale en avertissement, non bloquant pour P16.','Installer le service P16 puis l\'etat RUNNING passe de reserve a controle.','Work'),
 R('R05','Qualification PostgreSQL reelle de la nouvelle projection economique','Lot P16.4 lit PG mais le candidat consolide n\'est pas installe sur le runtime.','Installer le candidat sur P16 puis rejeu cible P16.4.','Work'),
 R('R06','Chromium non qualifie sur le candidat final','Les runtimes annoncent encore efd5d4f29 ; lot C.','Lot C (Groupe, KM, CM, CG, desktop et mobile).','Lot C'),
 R('R07','Provenance des centres complementaires historiques sur staging','Staging interdit dans ce lot.','Lot D : verification en lecture seule sur staging.','Lot D'),
 R('R08','Inventaire des modifications depuis le dernier deploiement staging','Dernier SHA deploye non identifie ici.','Lot D : resolve-staging-deploy-pin puis inventaire cumulatif.','Lot D'),
 R('R09','Execution sous Windows non realisee','Ni pwsh, ni D:\\, ni Chromium dans l\'environnement de livraison : aucune recette n\'a ete rejouee ; komerce.ps1 non execute (syntaxe non verifiee par pwsh).','Lancer la commande unique ; les tests Node ciblees sont verts mais aucun PASS metier runtime n\'est revendique.','Work'),
 R('R10','Deltas locaux du ZIP non integres (v44-ux-audit.js, adapters/early.cjs, adapters/sav.cjs)','Ils dependent de l\'UI du candidat non installee ; les adopter changerait l\'audit sur le runtime actuel.','Les integrer au lot C apres installation du candidat (empreintes dans QUALIFICATION).','Lot C'),
 R('R11','Allow-list P16 : marches CM/CG','Le dernier run valide du ZIP etait restreint a KM ; CM/CG deviennent selectionnables (-Market) mais non rejoues.','Executer -Market CM puis CG apres verification des comptes operateurs du coffre.','Work'),
 R('R12','Marqueur d\'activation V44 avant connexion','Entete x-admin-generation non prouve sans session ; controle strict apres connexion, avertissement avant.','Confirmer au premier run reel.','Work'),
 R('R13','Empreinte du runtime non epinglee','Le condensat des fichiers cles du runtime est enregistre au premier run (TOFU explicite signale), puis refus de derive.','Epingler la valeur observee dans target-registry.cjs apres revue.','Work'),
 R('R14','Matrice B9 : adaptateurs legers','Les recettes historiques hors M06/P16 sont registrees (commande, preuves) mais non rejouees ni reecrites.','Qualifier famille par famille (priorite : G6 palier B, P1).','Work')
]);
module.exports={RESERVES};
