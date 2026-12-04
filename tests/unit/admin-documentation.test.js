/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * Documentation produit HTML : garde des rôles, intégrité des procédures et visuels.
 * Ces assertions de contrat ne remplacent pas le rendu Chromium sur staging.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const repo = path.join(__dirname, '../..');
const read = file => fs.readFileSync(path.join(repo, file), 'utf8');

describe('Documentation produit Canonical', () => {
  const html = read('public/dashboards/canonical/documentation.html');
  const nav = read('public/dashboards/canonical/js/navigation-policy-v4.js');
  const routes = read('bootstrap/html-routes.js');
  const guide = read('public/dashboards/canonical/js/documentation.js');

  test('coque documentaire visible : N1 borné avant le bootstrap asynchrone', () => {
    const styles = read('public/dashboards/canonical/css/documentation.css');
    expect(html).toContain('<body class="kmc-shell-v4" data-admin-generation="canonical">');
    expect(styles).toMatch(/\.kmc-admin-navigation\s*\{\s*width:var\(--kmc-shell-sidebar-width/);
    expect(styles).toContain('> .kmc-documentation { display:block;');
  });

  test('centre d’aide orienté tâches et première réception Hub sourcée', () => {
    const operations = read('public/dashboards/canonical/js/operations-workspace.js');
    const hub = read('public/dashboards/canonical/js/hub-workstation.js');
    const css = read('public/dashboards/canonical/css/documentation.css');
    expect(html).toContain('id="doc-help-home-title"');
    expect(html).toContain('id="fiche-reception-fournisseur"');
    expect(html).toContain('href="/admin/hub?branch=operations"');
    expect(hub).toContain("return HUB_PATH + '?' + params.toString()");
    [
      'Hub · Réception fournisseur', 'Identifier la référence reçue',
      'Enregistrer la réception', 'Arrivée fournisseur sans manifeste',
      'Attester l’arrivée sans manifeste', 'Saisie manuelle'
    ].forEach(label => {
      expect(html).toContain(label);
      expect(operations).toContain(label);
    });
    expect(html).toContain('data-guide-status="source-verified-chromium-pending"');
    expect(html).toContain('captures Chromium à certifier');
    expect(css).toContain('.doc-help-home');
    expect(css).toContain('.doc-task-step');
  });

  test('une seule entrée documentaire, hors des domaines métier', () => {
    expect(nav).toContain("label: 'Documentation', href: '/admin/documentation'");
    expect(nav).toContain("id: 'help'");
    expect(nav).toContain("if (path === '/admin/documentation') return 'documentation'");
    expect(nav).toContain("if (surface === 'documentation') return DOCUMENTATION_ROLES.includes(role)");
  });

  test('route staff avec session et rôle vérifiés par le serveur', () => {
    expect(routes).toMatch(/app\.get\('\/admin\/documentation',\s*documentationAuthenticate,\s*documentationRequireRole/);
    expect(routes).toContain("require('../middleware/auth').authenticate(req, res, next)");
    expect(routes).toContain("require('../middleware/auth').requireRole(DOCUMENTATION_ROLES)(req, res, next)");
    expect(routes).not.toContain("const { authenticate, requireRole } = require('../middleware/auth')");
    expect(routes).toContain("'admin', 'market_operator', 'finance', 'sourcing'");
    expect(routes).toContain("'agent_hub', 'agent_relais', 'agent_transitaire', 'support'");
    expect(routes).toContain("path.join(publicDir, 'dashboards', 'canonical', 'documentation.html')");
  });

  test('procédures détaillées et navigation interne complètes', () => {
    const processes = [
      'process-produit', 'process-import', 'process-local', 'process-cash',
      'process-procurement', 'process-retour', 'process-incident', 'process-marche'
    ];
    processes.forEach(id => {
      expect(html).toContain('id="' + id + '"');
      expect(html).toContain('href="#' + id + '"');
    });
    expect(html).toContain('17 chapitres');
    expect(html).toContain('data-roles="');
    expect(guide).toContain("input.addEventListener('input', apply)");
    expect(guide).toContain("printer.addEventListener('click'");
    expect(html).not.toMatch(/<script(?:\s[^>]*)?>\s*(?:function|const|let|var)/);
  });

  test('les onze visuels sont des maquettes explicitement étiquetées', () => {
    const fileNames = [
      '01_Pilotage.png', '02_Commerce.png', '03_Atelier_economique.png',
      '04_Catalogue_pays.png', '05_Commandes.png', '06_Marches.png',
      '07_Operations.png', '08_Hub_Relais.png', '09_Expeditions_Douane.png',
      '10_Sourcing.png', '11_Finance.png'
    ];
    fileNames.forEach(file => {
      expect(fs.existsSync(path.join(repo, 'public/dashboards/canonical/manual/screens', file))).toBe(true);
      expect(html).toContain('/dashboards/canonical/manual/screens/' + file);
    });
    expect(html).toContain('maquettes de référence validées');
    expect(html).toContain('ne sont pas des captures');
  });

  test('aucune mutation métier dans le module de lecture', () => {
    expect(guide).not.toMatch(/\bfetch\s*\(/);
    expect(guide).not.toMatch(/\b(localStorage|sessionStorage)\b/);
  });
});

test('documentation V43 : réutilise le contenu protégé sans le menu historique',()=>{
 const boot=read('scripts/v43-front/b5-boot.js');
 const html=read('public/dashboards/v43/docs/index.html');
 expect(boot).toContain("fetch('/admin/documentation'");
 expect(boot).toContain("source.querySelectorAll('script,iframe,object,embed,form,base,link,meta')");
 expect(boot).toContain("legacy.KomerceDocumentation.mount(content,fresh.role)");
 expect(boot).toContain("fresh.destinations");
 expect(html).not.toContain('/dashboards/canonical/js/documentation.js');
 expect(html).not.toContain('navigation-policy-v4');
});
