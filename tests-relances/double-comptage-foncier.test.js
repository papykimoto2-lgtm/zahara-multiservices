const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { ouvrirApp, fermerNavigateur } = require('../tests-compta/harness');
after(fermerNavigateur);

/* Jeu : parcelle de 50 M en traitement « stock » ; programme avec 2 terrains (surface 100 chacun, coût bâti 4 M et 6 M) et 1 logement (surface 200, coût bâti 20 M).
   Ventilation du foncier au prorata des surfaces : 12,5 M + 12,5 M + 25 M. */
function preparer(traitement) {
  DATA.params = Object.assign(DATA.params || {}, { comptes_defaut: { client_lots: '4111', terrain_produit: '702', vente_lot_produit: '701', terrain_tva_collectee: '4431',
    terrain_stock: '335', terrain_variation: '6031', terrain_achat: '601', terrain_contrepartie: '401', parcelle_immo: '221', logement_stock: '341', logement_variation: '73' } });
  DATA.parcelles = [{ id: 'pc', ref: 'PC-1', prix_acq: 50000000, traitement_compta: traitement, created_at: '2026-01-10' }];
  DATA.programmes = [{ id: 'P', nom: 'Eden', statut: 'actif', parcelle_id: 'pc' }];
  const base = { programme_id: 'P', parcelle_id: 'pc', statut: 'disponible', created_at: '2026-02-01', prix: 40000000 };
  DATA.lots = [Object.assign({ id: 'T1', numero: 'T1', nature: 'terrain', surface: 100, cout_revient: 4000000 }, base), Object.assign({ id: 'T2', numero: 'T2', nature: 'terrain', surface: 100, cout_revient: 6000000 }, base),
               Object.assign({ id: 'M1', numero: 'M1', nature: 'logement', surface: 200, cout_revient: 20000000, prix: 90000000 }, base)];
  DATA.clients = []; DATA.ecritures = []; DATA.conventions = []; DATA.situations = [];
}
const solde = (compte) => DATA.ecritures.reduce((t, e) => t + ecrLignes(e).filter(l => l.compte === compte).reduce((s, l) => s + (l.sens === 'D' ? 1 : -1) * l.montant, 0), 0);
const montant = (id) => { const e = DATA.ecritures.find(x => x.id === id); return e ? e.montant : null; };

test('parcelle en stock : l\'entrée des lots ne reprend plus le foncier ; tout est soldé après les ventes', async () => {
  const app = await ouvrirApp();
  try {
    const r = await app.page.evaluate(async function ([f, g, h]) {
      eval('(' + f + ')')('stock'); window.solde = eval('(' + g + ')'); window.montant = eval('(' + h + ')');
      await comptabiliserAcquisitionParcelle(DATA.parcelles[0]);
      const apresAcq = { stock: solde('335'), achat: solde('601'), dette: solde('401') };
      await ventilerCoutFoncierProgramme('P');
      const parts = DATA.lots.map(l => l._coutFoncier), couts = DATA.lots.map(l => l.cout_revient);
      const entrees = { T1: montant('ecr_stock_terrain_T1'), T2: montant('ecr_stock_terrain_T2'), M1: montant('ecr_stock_logement_M1') };
      const apresVentil = { stock335: solde('335'), stock341: solde('341'), achat: solde('601'), dette: solde('401') };
      for (const l of DATA.lots) { l.statut = 'vendu'; l.date_vente = '2026-10-01'; l.nature === 'terrain' ? await comptabiliserVenteTerrain(l) : await comptabiliserVenteLogement(l); }
      const vM1 = DATA.ecritures.find(e => e.id === 'ecr_vente_logement_M1');
      return { apresAcq, parts, couts, entrees, apresVentil, final: { stock335: solde('335'), stock341: solde('341') }, foncierSorti: vM1.foncier_sorti, batiSorti: vM1.cout_sorti,
        equilibre: vM1.lignes.reduce((t, l) => t + (l.sens === 'D' ? 1 : -1) * l.montant, 0), toasts: window.__toasts };
    }, [preparer.toString(), solde.toString(), montant.toString()]);
    assert.deepEqual(r.apresAcq, { stock: 60000000, achat: 60000000, dette: -60000000 });          // 50 M de foncier + 4 M et 6 M de coût hors foncier des terrains (resynchronisés à l'acquisition)
    assert.deepEqual(r.parts, [12500000, 12500000, 25000000]); assert.deepEqual(r.couts, [16500000, 18500000, 45000000]);
    assert.deepEqual(r.entrees, { T1: 4000000, T2: 6000000, M1: 20000000 });                     // coût hors foncier uniquement
    assert.deepEqual(r.apresVentil, { stock335: 60000000, stock341: 20000000, achat: 60000000, dette: -60000000 });   // le foncier n'est compté qu'une fois
    assert.equal(r.batiSorti, 20000000); assert.equal(r.foncierSorti, 25000000); assert.equal(r.equilibre, 0);
    assert.deepEqual(r.final, { stock335: 0, stock341: 0 });                                       // tout est sorti : aucun reliquat, aucun stock négatif
    assert.deepEqual(app.etat.erreursPage, []);
  } finally { await app.fermer(); }
});

test('parcelle immobilisée ou sans traitement : aucune exclusion (comportement inchangé)', async () => {
  const app = await ouvrirApp();
  try {
    const r = await app.page.evaluate(async function ([f, g]) {
      window.solde = eval('(' + g + ')'); const out = {};
      for (const t of ['immobilisation', '']) {
        eval('(' + f + ')')(t);
        await comptabiliserAcquisitionParcelle(DATA.parcelles[0]); await ventilerCoutFoncierProgramme('P');
        out[t || 'vide'] = { part: foncierDejaEnStock(DATA.lots[0]), entreeT1: (DATA.ecritures.find(e => e.id === 'ecr_stock_terrain_T1') || {}).montant };
      }
      return out;
    }, [preparer.toString(), solde.toString()]);
    assert.deepEqual(r.immobilisation, { part: 0, entreeT1: 16500000 }); assert.deepEqual(r.vide, { part: 0, entreeT1: 16500000 });
  } finally { await app.fermer(); }
});

test('l\'acquisition posée APRÈS les entrées des lots les corrige ; son retrait les rétablit', async () => {
  const app = await ouvrirApp();
  try {
    const r = await app.page.evaluate(async function (f) {
      eval('(' + f + ')')('');                                                                        // d'abord sans traitement : lots ventilés, entrées complètes
      await comptabiliserAcquisitionParcelle(DATA.parcelles[0]); await ventilerCoutFoncierProgramme('P');
      const avant = (DATA.ecritures.find(e => e.id === 'ecr_stock_terrain_T1') || {}).montant;
      DATA.parcelles[0].traitement_compta = 'stock'; await comptabiliserAcquisitionParcelle(DATA.parcelles[0]);
      const apres = (DATA.ecritures.find(e => e.id === 'ecr_stock_terrain_T1') || {}).montant, m1 = (DATA.ecritures.find(e => e.id === 'ecr_stock_logement_M1') || {}).montant;
      DATA.parcelles[0].traitement_compta = ''; await comptabiliserAcquisitionParcelle(DATA.parcelles[0]);
      const retire = (DATA.ecritures.find(e => e.id === 'ecr_stock_terrain_T1') || {}).montant;
      return { avant, apres, m1, retire };
    }, preparer.toString());
    assert.equal(r.avant, 16500000); assert.equal(r.apres, 4000000); assert.equal(r.m1, 20000000); assert.equal(r.retire, 16500000);
  } finally { await app.fermer(); }
});

test('rattrapage des entrées déjà doublées : corrigées, sauf visées / exercice clos / vente sans date, jamais écrasées', async () => {
  const app = await ouvrirApp();
  try {
    const r = await app.page.evaluate(async function ([f, g]) {
      eval('(' + f + ')')('stock'); window.solde = eval('(' + g + ')');
      await comptabiliserAcquisitionParcelle(DATA.parcelles[0]); await ventilerCoutFoncierProgramme('P');
      // état hérité : entrées complètes (foncier compté deux fois)
      const gonfler = (id, total) => { const e = DATA.ecritures.find(x => x.id === id); e.montant = total; e.lignes.forEach(l => { l.montant = total; }); };
      gonfler('ecr_stock_terrain_T1', 16500000); gonfler('ecr_stock_terrain_T2', 18500000); gonfler('ecr_stock_logement_M1', 45000000);
      DATA.ecritures.find(x => x.id === 'ecr_stock_terrain_T2').valide_le = '2026-11-01T00:00:00Z';            // T2 : entrée visée → bloquée
      const avant = { stock335: solde('335'), stock341: solde('341') };
      await corrigerDoubleComptageFoncier();
      const apres = { T1: DATA.ecritures.find(e => e.id === 'ecr_stock_terrain_T1').montant, T2: DATA.ecritures.find(e => e.id === 'ecr_stock_terrain_T2').montant, M1: DATA.ecritures.find(e => e.id === 'ecr_stock_logement_M1').montant };
      const encore = await (async () => { const n0 = DATA.ecritures.length; await corrigerDoubleComptageFoncier(); return DATA.ecritures.length === n0; })();       // idempotent
      return { avant, apres, encore, stock: { s335: solde('335'), s341: solde('341') } };
    }, [preparer.toString(), solde.toString()]);
    assert.deepEqual(r.avant, { stock335: 50000000 + 16500000 + 18500000, stock341: 45000000 });
    assert.deepEqual(r.apres, { T1: 4000000, T2: 18500000, M1: 20000000 });         // T2 visée : intacte
    assert.equal(r.encore, true); assert.equal(r.stock.s341, 20000000);
    assert.deepEqual(app.etat.erreursPage, []);
  } finally { await app.fermer(); }
});

test('logement déjà vendu avec sa sortie complète : la correction régénère la vente de façon cohérente', async () => {
  const app = await ouvrirApp();
  try {
    const r = await app.page.evaluate(async function ([f, g]) {
      eval('(' + f + ')')('stock'); window.solde = eval('(' + g + ')');
      await comptabiliserAcquisitionParcelle(DATA.parcelles[0]); await ventilerCoutFoncierProgramme('P');
      const m1 = DATA.lots[2]; m1.statut = 'vendu'; m1.date_vente = '2026-10-01';
      // état hérité : entrée complète 45 M et sortie complète 45 M depuis le stock logement
      const ent = DATA.ecritures.find(x => x.id === 'ecr_stock_logement_M1'); ent.montant = 45000000; ent.lignes.forEach(l => { l.montant = 45000000; });
      const v = await comptabiliserVenteLogement(m1);                                                            // régénère avec la config actuelle
      const sortieAvant = v.cout_sorti;
      await corrigerDoubleComptageFoncier();
      const v2 = DATA.ecritures.find(e => e.id === 'ecr_vente_logement_M1');
      return { sortieAvant, entree: DATA.ecritures.find(e => e.id === 'ecr_stock_logement_M1').montant, bati: v2.cout_sorti, foncier: v2.foncier_sorti, s341: solde('341'), s335parcelle: solde('335') };
    }, [preparer.toString(), solde.toString()]);
    assert.equal(r.entree, 20000000); assert.equal(r.bati, 20000000); assert.equal(r.foncier, 25000000);
    assert.equal(r.s341, 0, 'le stock logement est soldé'); 
    assert.deepEqual(app.etat.erreursPage, []);
  } finally { await app.fermer(); }
});
