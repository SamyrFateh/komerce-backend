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
 R('R01','P16 60/61 : decision de rentabilite','Evaluateur profitability.cjs : PASS seulement avec observations reelles suffisantes (>=3) et decision canonique ; le run readback montre P16_NON_DECISIONAL_NO_SOURCE_OBSERVATIONS (aucune observation source). Aucune decision fabriquee.','Creer des commandes matures de fixture P16 sur la periode par les parcours natifs (hors de ce lot), puis rejeu cible : komerce.ps1 p16 -Target P16 -Mode replay -Only PROFITABILITY_RESULT.','Work'),
 R('R02','Consolidation historique P16 incomplete','Les rapports p16-* anterieurs au lot B n\'ont pas tous de proofHash ; certains runs sont absents de l\'inventaire.','Lancer komerce.ps1 report -Target P16 sur le cache reel ; completer l\'inventaire P16-Reports-Inventory.csv.','Work'),
 R('R03','Controle exhaustif des mutations capacites/prestataires','Allow-list par etape livree et testee en simulation ; ensembles reels de tables ecrites non verifies par execution.','Premier run reel P16.5 : lire les violations TABLE_NOT_ALLOWED_FOR_STEP et ajuster write-allowlist.cjs uniquement sur preuve.','Work'),
 R('R04','Persistance du superviseur P16','Script Install-P16-Supervisor.ps1 livre (tache planifiee a l\'ouverture de session, reservee P16, idempotente) mais jamais execute : la relance du serveur avec la ligne de commande capturee et un environnement minimal n\'est pas prouvee.','Executer p16\\Install-P16-Supervisor.ps1 -Action Install puis -Action Status apres nouvelle session ; la reserve tombe quand le statut renvoie 0.','Work'),
 R('R05','Qualification PostgreSQL reelle de la nouvelle projection economique','Lot P16.4 lit PG mais le candidat consolide n\'est pas installe sur le runtime.','Installer le candidat sur P16 puis rejeu cible P16.4.','Work'),
 R('R06','Chromium non qualifie sur le candidat final','Les runtimes annoncent encore efd5d4f29 ; lot C.','Lot C (Groupe, KM, CM, CG, desktop et mobile).','Lot C'),
 R('R07','Provenance des centres complementaires historiques sur staging','Staging interdit dans ce lot.','Lot D : verification en lecture seule sur staging.','Lot D'),
 R('R08','Inventaire des modifications depuis le dernier deploiement staging','Dernier SHA deploye non identifie ici.','Lot D : resolve-staging-deploy-pin puis inventaire cumulatif.','Lot D'),
 R('R09','Execution sous Windows non realisee','Ni pwsh, ni D:\\, ni Chromium dans l\'environnement de livraison : aucune recette n\'a ete rejouee ; komerce.ps1 non execute (syntaxe non verifiee par pwsh).','Lancer la commande unique ; les tests Node ciblees sont verts mais aucun PASS metier runtime n\'est revendique.','Work'),
 R('R10','Deltas locaux du ZIP non integres (v44-ux-audit.js, adapters/early.cjs, adapters/sav.cjs)','Ils dependent de l\'UI du candidat non installee ; les adopter changerait l\'audit sur le runtime actuel.','Les integrer au lot C apres installation du candidat (empreintes dans QUALIFICATION).','Lot C'),
 R('R11','Allow-list P16 : marches CM/CG','Le dernier run valide du ZIP etait restreint a KM ; CM/CG deviennent selectionnables (-Market) mais non rejoues.','Executer -Market CM puis CG apres verification des comptes operateurs du coffre.','Work'),
 R('R12','Uniformite V44/canonical','Le cockpit est desormais ouvert par le shell V44 (entree economie) ; une page principale non V44 donne FAIL, un document cadre non V44 sans embed donne RESERVE. Le chemin V44 vers le cockpit n\'a pas ete execute (bloque, jamais silencieux, sinon -AllowCanonical).','Premier run reel P16.2 ; si P16_COCKPIT_NOT_REACHABLE, ajuster le selecteur d\'entree dans cockpit().','Work'),
 R('R13','Empreinte runtime','Condensat des fichiers cles enregistre au premier run (store identity) puis refus de derive ; epinglage explicite apres verification.','komerce.ps1 p16 -Target P16 -Mode readback -PinRuntime (run ulterieur identique) ; la reserve P16_RUNTIME_DIGEST_PIN_UNVERIFIED disparait.','Work'),
 R('R14','Matrice B9 : adaptateurs legers','Les recettes historiques hors M06/P16 sont registrees (commande, preuves) mais non rejouees ni reecrites.','Qualifier famille par famille (priorite : G6 palier B, P1).','Work'),
R('R15','Audits des droits historiques','La reconciliation V7.6 verifie HTTP 200/200, etat de base, membership resolu par reference et ligne revoquee en PG ; l\'audit n\'est compte que si une table *audit* porte membership_id (sinon auditChecked=false).','Confirmer la table d\'audit des capacites au premier run et l\'ajouter a la reconciliation.','Work'),
 R('R16','Specs storefront tests/e2e','home/desktop/accessibility... requierent ./helpers/boutique.helpers absent de tests/e2e (present sous public/boutique/tests/e2e).','Decider du bon emplacement des helpers (defaut preexistant, non corrige ici).','Work')
]);
module.exports={RESERVES};
