const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { ouvrirApp, fermerNavigateur } = require('../tests-compta/harness');
after(fermerNavigateur);

test('diagnostic compta des lots : lu dans la vraie compta, filtre, export, lecture seule stricte, XSS inerte', async () => {
  const app = await ouvrirApp();
  try {
    const r = await app.page.evaluate(async function () {
      const origPut = window.dbPut, origSync = window.syncToSupabase; window.__ecritures = 0; window.__sync = 0;
      window.dbPut = function () { window.__ecritures++; return origPut.apply(this, arguments); };
      window.syncToSupabase = function () { window.__sync++; return origSync && origSync.apply(this, arguments); };
      DATA.params = Object.assign(DATA.params || {}, { comptes_defaut: { client_lots: '4111', terrain_produit: '', vente_lot_produit: '701', terrain_stock: '335', terrain_variation: '6031', terrain_achat: '601', terrain_contrepartie: '401' } });
      DATA.programmes = [{ id: 'P', nom: 'Eden <img src=x onerror=window.__xss=1>', statut: 'actif' }];
      DATA.parcelles = [{ id: 'pc', nom: 'Parcelle A', prix_acq: 50000000, traitement_compta: 'stock' }];
      DATA.lots = [
        { id: 'L1', numero: 'T1', programme_id: 'P', parcelle_id: 'pc', nature: 'terrain', statut: 'vendu', prix: 20000000, cout_revient: 12000000, date_vente: '2026-10-01' },
        { id: 'L2', numero: 'M1', programme_id: 'P', nature: 'logement', statut: 'vendu', prix: 60000000, cout_revient: 40000000, date_vente: '2026-10-05' },
        { id: 'L3', numero: 'T2', programme_id: 'P', parcelle_id: 'pc', nature: 'terrain', statut: 'disponible', prix: 15000000, cout_revient: 9000000, _foncierVentile: true, _coutFoncier: 5000000, _coutBati: 4000000 }];
      DATA.clients = [{ id: 'c1', lot_id: 'L1' }, { id: 'c2', lot_id: 'L2' }];
      DATA.ecritures = [{ id: 'ecr_acq_parcelle_pc', montant: 50000000, lignes: [] }, { id: 'ecr_stock_terrain_L3', montant: 9000000, lignes: [] }, { id: 'ecr_vente_logement_L2', montant: 60000000, lignes: [] }];
      DATA.versements = [{ id: 'v1', montant: 1000, statut: 'valide' }];
      const avant = JSON.stringify(DATA.ecritures);
      dclOuvrir();
      const html1 = document.getElementById('dcl-body').innerHTML, d = dclDonnees();
      dclFiltre('vente_non_comptabilisee');
      const html2 = document.getElementById('dcl-body').innerHTML;
      dclExporter();
      return { res: d.resume, comptes: d.comptes.filter(c => c.etat === 'manquant').map(c => c.cle), codes: Object.keys(d.par_code).sort(), doubles: d.doubles.length,
        html1, html2, xss: window.__xss || 0, ecr: window.__ecritures, sync: window.__sync, intact: JSON.stringify(DATA.ecritures) === avant,
        bouton: !!document.querySelector('[onclick="dclOuvrir()"]') };
    });
    assert.equal(r.res.vendus, 2); assert.equal(r.res.vendus_sans_ecriture, 1);            // L1 : pas d'écriture, compte produit terrain manquant
    assert.deepEqual(r.comptes, ['terrain_produit']);
    assert.ok(r.codes.includes('double_comptage')); assert.equal(r.doubles, 1);
    assert.ok(r.codes.includes('logement_sans_destockage')); assert.ok(r.codes.includes('entree_stock_absente'));
    assert.match(r.html1, /Lecture seule/); assert.match(r.html1, /Non paramétré/); assert.match(r.html2, /Vendu sans écriture de vente/); assert.doesNotMatch(r.html2, /Lot.*M1.*sans souscripteur/);
    assert.doesNotMatch(r.html1, /<img src=x/); assert.equal(r.xss, 0);
    assert.equal(r.ecr, 0, 'aucun dbPut'); assert.equal(r.sync, 0, 'aucune synchro'); assert.equal(r.intact, true); assert.equal(r.bouton, true);
    assert.deepEqual(app.etat.erreursPage, []);
  } finally { await app.fermer(); }
});
