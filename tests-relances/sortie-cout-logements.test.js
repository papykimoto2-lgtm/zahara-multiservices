const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { ouvrirApp, fermerNavigateur } = require('../tests-compta/harness');
after(fermerNavigateur);

/* Jeu commun : un programme, deux logements (coût 30 M et 20 M), comptes de vente paramétrés. */
function preparer(cdExtra, extraParams) {
  DATA.params = Object.assign(DATA.params || {}, { comptes_defaut: Object.assign({ client_lots: '4111', vente_lot_produit: '701', terrain_tva_collectee: '4431' }, cdExtra || {}) }, extraParams || {});
  DATA.programmes = [{ id: 'P', nom: 'Eden', statut: 'actif' }];
  DATA.clients = [{ id: 'c1', nom: 'Awa', prenoms: 'K', lot_id: 'L1' }];
  DATA.lots = [{ id: 'L1', numero: 'M1', programme_id: 'P', nature: 'logement', statut: 'disponible', prix: 60000000, cout_revient: 30000000, created_at: '2026-06-01' },
               { id: 'L2', numero: 'M2', programme_id: 'P', nature: 'logement', statut: 'disponible', prix: 40000000, cout_revient: 20000000, created_at: '2026-06-01' }];
  DATA.ecritures = [];
}
const solde = (compte) => DATA.ecritures.reduce((t, e) => t + ecrLignes(e).filter(l => l.compte === compte).reduce((s, l) => s + (l.sens === 'D' ? 1 : -1) * l.montant, 0), 0);

test('fonction désactivée par défaut : aucune écriture de stock, la vente reste inchangée', async () => {
  const app = await ouvrirApp();
  try {
    const r = await app.page.evaluate(async function (f) {
      eval('(' + f + ')')();
      const lot = DATA.lots[0]; lot.statut = 'vendu'; lot.date_vente = '2026-10-01';
      const ent = await comptabiliserEntreeStockLogement(lot), v = await comptabiliserVenteLogement(lot);
      return { ent, lignes: v.lignes.map(l => l.compte + l.sens), nb: DATA.ecritures.length, actif: logementStockConfig() };
    }, preparer.toString());
    assert.equal(r.ent, null); assert.deepEqual(r.lignes, ['4111D', '701C']); assert.equal(r.nb, 1); assert.equal(r.actif, null);
    assert.deepEqual(app.etat.erreursPage, []);
  } finally { await app.fermer(); }
});

test('en service : entrée en stock, sortie à la vente au même montant, stock soldé, annulation de la vente, lot non vendu garde son stock', async () => {
  const app = await ouvrirApp();
  try {
    const r = await app.page.evaluate(async function (f) {
      eval('(' + f + ')')({ logement_stock: '341', logement_variation: '73' });
      const sol = (c) => DATA.ecritures.reduce((t, e) => t + ecrLignes(e).filter(l => l.compte === c).reduce((s, l) => s + (l.sens === 'D' ? 1 : -1) * l.montant, 0), 0);
      const [a, b] = DATA.lots;
      await comptabiliserEntreeStockLogement(a); await comptabiliserEntreeStockLogement(b);
      const apresEntree = { stock: sol('341'), variation: sol('73') };
      a.statut = 'vendu'; a.date_vente = '2026-10-01';
      const v = await comptabiliserVenteLogement(a);
      const apresVente = { stock: sol('341'), variation: sol('73'), lignes: v.lignes.map(l => l.compte + l.sens + l.montant), sorti: v.cout_sorti, equilibre: v.lignes.reduce((t, l) => t + (l.sens === 'D' ? 1 : -1) * l.montant, 0) };
      a.statut = 'disponible'; await supprimerVenteLogement(a.id);
      const apresAnnulation = { stock: sol('341'), vente: DATA.ecritures.some(e => e.id === 'ecr_vente_logement_L1') };
      a.cout_revient = 35000000; await comptabiliserEntreeStockLogement(a);          // coût corrigé avant la vente : l'entrée suit
      const corrige = sol('341');
      a.cout_revient = 0; await comptabiliserEntreeStockLogement(a);                  // coût retiré : l'entrée disparaît
      return { apresEntree, apresVente, apresAnnulation, corrige, retire: sol('341') };
    }, preparer.toString());
    assert.deepEqual(r.apresEntree, { stock: 50000000, variation: -50000000 });
    assert.equal(r.apresVente.stock, 20000000);                                       // seul le logement non vendu reste en stock
    assert.equal(r.apresVente.variation, -20000000); assert.equal(r.apresVente.sorti, 30000000);
    assert.ok(r.apresVente.lignes.includes('73D30000000') && r.apresVente.lignes.includes('341C30000000')); assert.equal(r.apresVente.equilibre, 0);
    assert.deepEqual(r.apresAnnulation, { stock: 50000000, vente: false });         // vente annulée : le stock revient
    assert.equal(r.corrige, 55000000); assert.equal(r.retire, 20000000);
  } finally { await app.fermer(); }
});

test('garde-fous : pas de sortie sans entrée, méthode à l\'avancement, comptes non conformes, écriture visée ou exercice clos intacts', async () => {
  const app = await ouvrirApp();
  try {
    const r = await app.page.evaluate(async function (f) {
      eval('(' + f + ')')({ logement_stock: '341', logement_variation: '73' });
      const a = DATA.lots[0]; a.statut = 'vendu'; a.date_vente = '2026-10-01';
      const sansEntree = await comptabiliserVenteLogement(a);                          // aucune entrée : la vente passe, sans sortie (jamais de stock négatif)
      const out1 = { lignes: sansEntree.lignes.map(l => l.compte), sorti: sansEntree.cout_sorti === undefined };
      await comptabiliserEntreeStockLogement(a);
      const ent = DATA.ecritures.find(e => e.id === 'ecr_stock_logement_L1'); ent.valide_le = '2026-11-01T00:00:00Z';   // visée
      a.cout_revient = 99000000; await comptabiliserEntreeStockLogement(a);
      const visee = DATA.ecritures.find(e => e.id === 'ecr_stock_logement_L1').montant;
      DATA.params.vente_logement_methode = 'avancement';
      const avanc = { cfg: logementStockConfig(), sortie: (await comptabiliserVenteLogement(a)).cout_sorti };
      DATA.params.vente_logement_methode = 'vente';
      DATA.params.comptes_defaut.logement_stock = '601';                                // classe 6 : refusé
      const classe = logementStockConfig();
      DATA.params.comptes_defaut.logement_stock = '341'; DATA.params.comptes_defaut.logement_variation = '';
      const sansVar = logementStockConfig();
      DATA.params.comptes_defaut.logement_variation = '73'; DATA.params.cloture_2026 = true;     // exercice 2026 clos
      const b = DATA.lots[1], clos = await comptabiliserEntreeStockLogement(b);
      return { out1, visee, avanc, classeOk: classe && classe.ok, classeMsg: classe && classe.msg, sansVar: sansVar && sansVar.ok, clos, toasts: window.__toasts };
    }, preparer.toString());
    assert.deepEqual(r.out1, { lignes: ['4111', '701'], sorti: true });
    assert.equal(r.visee, 30000000, 'écriture visée jamais réécrite');
    assert.equal(r.avanc.cfg, null); assert.equal(r.avanc.sortie, undefined);
    assert.equal(r.classeOk, false); assert.match(r.classeMsg, /classe 3/); assert.equal(r.sansVar, false);
    assert.equal(r.clos, null, 'exercice clos : entrée non passée');
    assert.ok(r.toasts.some(t => /exercice 2026 clos/.test(t)));
    assert.deepEqual(app.etat.erreursPage, []);
  } finally { await app.fermer(); }
});

test('rattrapage explicite : entrées manquantes + sortie sur les ventes déjà passées ; clos et sans date ignorés', async () => {
  const app = await ouvrirApp();
  try {
    const r = await app.page.evaluate(async function (f) {
      eval('(' + f + ')')();                                                            // fonction d'abord désactivée : on passe les ventes
      const [a, b] = DATA.lots; a.statut = 'vendu'; a.date_vente = '2026-10-01'; b.statut = 'vendu';   // b : vendu SANS date de vente
      await comptabiliserVenteLogement(a); await comptabiliserVenteLogement(b);
      const avant = DATA.ecritures.map(e => e.id).sort();
      DATA.params.comptes_defaut.logement_stock = '341'; DATA.params.comptes_defaut.logement_variation = '73';   // on active ensuite
      await backfillStockLogements();
      const sol = (c) => DATA.ecritures.reduce((t, e) => t + ecrLignes(e).filter(l => l.compte === c).reduce((s, l) => s + (l.sens === 'D' ? 1 : -1) * l.montant, 0), 0);
      const vA = DATA.ecritures.find(e => e.id === 'ecr_vente_logement_L1'), vB = DATA.ecritures.find(e => e.id === 'ecr_vente_logement_L2');
      return { avant, entrees: DATA.ecritures.filter(e => e._auto === 'stock_logement').map(e => e.lot_id).sort(), sortieA: vA.lignes.some(l => l.compte === '341' && l.sens === 'C'),
        sortieB: vB.lignes.some(l => l.compte === '341' && l.sens === 'C'), stock: sol('341') };
    }, preparer.toString());
    assert.deepEqual(r.entrees, ['L1', 'L2']);              // les deux entrées en stock sont créées
    assert.equal(r.sortieA, true);                          // vente datée : sortie ajoutée
    assert.equal(r.sortieB, false);                         // vente sans date : ignorée, jamais redatée au jour du rattrapage
    assert.equal(r.stock, 20000000);                        // 50 M entrés − 30 M sortis (L1) ; L2 reste en stock en attendant sa date
    assert.deepEqual(app.etat.erreursPage, []);
  } finally { await app.fermer(); }
});
