const { test } = require('node:test');
const assert = require('node:assert/strict');
const D = require('../diagnostic-compta-lots.js');
const NOW = Date.parse('2026-12-03T12:00:00');
const CD = { client_lots: '4111', terrain_produit: '702', vente_lot_produit: '701', terrain_tva_collectee: '4431', terrain_stock: '335', terrain_variation: '6031', terrain_achat: '601', terrain_contrepartie: '401' };
const lot = (id, o) => Object.assign({ id, numero: id, nature: 'terrain', statut: 'vendu', prix: 20000000, cout_revient: 12000000, date_vente: '2026-10-01', programme_id: 'P', parcelle_id: 'pc' }, o);
const cl = (lotId) => ({ id: 'c' + lotId, lot_id: lotId });
const e = (id, montant) => ({ id, montant: montant || 1 });
const an = (o) => D.analyser({ now: NOW, params: { comptes_defaut: CD }, lots: [], parcelles: [], clients: [], programmes: [{ id: 'P' }], ecritures: [], versements: [], ...o });
const codes = (r) => r.lots.map(a => a.k).sort();

test('tout en règle : aucune anomalie rouge', () => {
  const r = an({ lots: [lot('a')], clients: [cl('a')], ecritures: [e('ecr_vente_terrain_a'), e('ecr_stock_terrain_a')] });
  assert.deepEqual(codes(r), []); assert.equal(r.resume.anomalies_rouges, 0); assert.equal(r.resume.vendus_sans_ecriture, 0);
});

test('vendu sans écriture : cause = comptes manquants nommés ; sinon rattrapage', () => {
  const sans = an({ params: { comptes_defaut: { ...CD, terrain_produit: '' } }, lots: [lot('a')], clients: [cl('a')], ecritures: [e('ecr_stock_terrain_a')] });
  const a = sans.lots.find(x => x.k === 'vente_non_comptabilisee'); assert.match(a.texte, /Produit de la vente|Terrain — Produit/); assert.deepEqual(a.causes, ['terrain_produit']);
  assert.equal(sans.comptes.find(c => c.cle === 'terrain_produit').etat, 'manquant'); assert.equal(sans.comptes.find(c => c.cle === 'terrain_produit').concernes, 1); assert.equal(sans.resume.comptes_manquants, 1);
  const ok = an({ lots: [lot('a')], clients: [cl('a')], ecritures: [e('ecr_stock_terrain_a')] });
  assert.match(ok.lots.find(x => x.k === 'vente_non_comptabilisee').texte, /lancer le rattrapage/);
});

test('logement : compte produit logement, TVA avec repli sur le compte terrain', () => {
  const l = lot('L', { nature: 'logement', logement_tva: true });
  assert.deepEqual(an({ params: { comptes_defaut: { ...CD, vente_lot_produit: '' } }, lots: [l], clients: [cl('L')] }).lots.find(x => x.k === 'vente_non_comptabilisee').causes, ['vente_lot_produit']);
  const sansTva = an({ params: { comptes_defaut: { ...CD, terrain_tva_collectee: '' } }, lots: [l], clients: [cl('L')] });
  assert.deepEqual(sansTva.lots.find(x => x.k === 'vente_non_comptabilisee').causes, ['terrain_tva_collectee']);
  const repli = an({ params: { comptes_defaut: { ...CD, terrain_tva_collectee: '', logement_tva_collectee: '4432' } }, lots: [l], clients: [cl('L')] });
  assert.deepEqual(repli.lots.find(x => x.k === 'vente_non_comptabilisee').causes, []);
});

test('logement vendu : sortie du coût non prévue, valeur non sortie chiffrée', () => {
  const r = an({ lots: [lot('L1', { nature: 'logement', cout_revient: 30000000 }), lot('L2', { nature: 'logement', cout_revient: 0 })], clients: [cl('L1'), cl('L2')], ecritures: [e('ecr_vente_logement_L1'), e('ecr_vente_logement_L2')] });
  assert.equal(r.resume.logements_sans_destockage, 2); assert.equal(r.resume.valeur_logements_non_sortie, 30000000);
  assert.ok(r.lots.every(a => a.niveau === 'info' || a.k !== 'logement_sans_destockage'));
});

test('prix absent, date de vente absente, sans souscripteur', () => {
  const r = an({ lots: [lot('a', { prix: 0, date_vente: '' })] });
  assert.deepEqual(codes(r), ['date_vente_absente', 'entree_stock_absente', 'sans_client', 'sans_prix']);   // + coût connu sans entrée en stock
});

test('rattrapage dans un exercice clos : détecté avec la date retenue', () => {
  const r = an({ lots: [lot('a', { date_vente: '' })], clients: [cl('a')], ecritures: [e('ecr_stock_terrain_a')], estClos: (d) => d.startsWith('2026') });
  const p = r.lots.find(x => x.k === 'periode_close'); assert.ok(p); assert.match(p.texte, /2026-12-03/);
  assert.equal(an({ lots: [lot('a')], clients: [cl('a')], ecritures: [e('ecr_stock_terrain_a')], estClos: () => false }).lots.some(x => x.k === 'periode_close'), false);
});

test('terrain : coût absent ou entrée en stock non écrite ; compte de stock vide = comptabilité de stock désactivée', () => {
  assert.ok(an({ lots: [lot('a', { cout_revient: 0 })], clients: [cl('a')], ecritures: [e('ecr_vente_terrain_a')] }).lots.some(x => x.k === 'sans_cout'));
  assert.ok(an({ lots: [lot('a')], clients: [cl('a')], ecritures: [e('ecr_vente_terrain_a')] }).lots.some(x => x.k === 'entree_stock_absente'));
  const off = an({ params: { comptes_defaut: { ...CD, terrain_stock: '' } }, lots: [lot('a')], clients: [cl('a')], ecritures: [e('ecr_vente_terrain_a')] });
  assert.equal(off.lots.some(x => x.k === 'entree_stock_absente'), false); assert.equal(off.comptes.find(c => c.cle === 'terrain_stock').etat, 'facultatif');
  assert.ok(an({ lots: [lot('d', { statut: 'disponible' })], ecritures: [] }).lots.some(x => x.k === 'entree_stock_absente'));     // terrain non vendu avec coût
});

test('écritures orphelines : vente d\'un lot non vendu ou disparu', () => {
  const r = an({ lots: [lot('a', { statut: 'reserve' })], ecritures: [e('ecr_vente_terrain_a'), e('ecr_vente_logement_zzz')] });
  assert.ok(r.lots.some(x => x.k === 'vente_orpheline')); assert.ok(r.lots.some(x => x.k === 'vente_sans_lot'));
});

test('parcelle : sans traitement, acquisition absente', () => {
  const p = (o) => Object.assign({ id: 'pc', cout_total: 50000000, traitement_compta: '' }, o);
  assert.deepEqual(an({ parcelles: [p()] }).parcelles.map(x => x.k), ['sans_traitement']);
  assert.deepEqual(an({ parcelles: [p({ traitement_compta: 'immobilisation' })] }).parcelles.map(x => x.k), ['acquisition_absente']);
  assert.deepEqual(an({ parcelles: [p({ traitement_compta: 'immobilisation' })], ecritures: [e('ecr_acq_parcelle_pc', 50000000)] }).parcelles, []);
  assert.deepEqual(an({ parcelles: [p({ cout_total: 0 })] }).parcelles, []);
});

test('double comptage : parcelle en stock ET lots en stock, plafond = le plus petit des deux', () => {
  const r = an({ parcelles: [{ id: 'pc', cout_total: 50000000, traitement_compta: 'stock' }], lots: [lot('a', { statut: 'disponible' }), lot('b', { statut: 'disponible' })],
    ecritures: [e('ecr_acq_parcelle_pc', 50000000), e('ecr_stock_terrain_a', 12000000), e('ecr_stock_terrain_b', 18000000)] });
  assert.equal(r.doubles.length, 1); assert.equal(r.doubles[0].plafond, 30000000); assert.equal(r.resume.doubles, 1); assert.equal(r.resume.double_plafond, 30000000);
  assert.equal(r.parcelles[0].niveau, 'rouge');
  // parcelle en immobilisation : jamais de double comptage de ce type
  assert.equal(an({ parcelles: [{ id: 'pc', cout_total: 5e7, traitement_compta: 'immobilisation' }], lots: [lot('a', { statut: 'disponible' })], ecritures: [e('ecr_acq_parcelle_pc'), e('ecr_stock_terrain_a')] }).doubles.length, 0);
});

test('informations : seuil de passage à « vendu », méthode logement, versements sans écriture', () => {
  const r = an({ params: { comptes_defaut: CD, seuil_immobilisation_pct: 50, vente_logement_methode: 'avancement' }, versements: [{ id: 'v1', montant: 100 }, { id: 'v2', montant: 50, statut: 'annule' }, { id: 'v3', montant: 70 }], ecritures: [e('ecr_vrs_v3')] });
  assert.equal(r.info.seuil_vendu_pct, 50); assert.equal(r.info.methode_logement, 'avancement'); assert.equal(r.info.versements_sans_ecriture, 1); assert.equal(r.info.versements_sans_ecriture_montant, 100);
  assert.equal(an({}).info.seuil_vendu_pct, 70);
});

test('lecture seule : les données d\'entrée ne sont jamais modifiées', () => {
  const entree = { lots: [lot('a')], clients: [cl('a')], ecritures: [e('ecr_vente_terrain_a')], parcelles: [{ id: 'pc', cout_total: 1, traitement_compta: 'stock' }] };
  const avant = JSON.stringify(entree); an(entree); assert.equal(JSON.stringify(entree), avant);
});

test('compte non saisi mais sans lot concerné : « à prévoir », pas « manquant »', () => {
  const r = an({ params: { comptes_defaut: { ...CD, terrain_tva_collectee: '' } }, lots: [lot('a')], clients: [cl('a')], ecritures: [e('ecr_vente_terrain_a'), e('ecr_stock_terrain_a')] });   // aucune vente avec TVA
  assert.equal(r.comptes.find(c => c.cle === 'terrain_tva_collectee').etat, 'a_prevoir'); assert.equal(r.resume.comptes_manquants, 0);
  const avec = an({ params: { comptes_defaut: { ...CD, terrain_tva_collectee: '' } }, lots: [lot('a', { terrain_tva: true })], clients: [cl('a')] });
  assert.equal(avec.comptes.find(c => c.cle === 'terrain_tva_collectee').etat, 'manquant');
});

/* ── Sortie du coût de revient des logements ── */
const CDL = { ...CD, logement_stock: '341', logement_variation: '73' };
const lg = (id, o) => lot(id, { nature: 'logement', cout_revient: 30000000, ...o });
const ventes = (id, avecSortie) => ({ id: 'ecr_vente_logement_' + id, montant: 1, lignes: [{ compte: '4111', sens: 'D', montant: 1 }].concat(avecSortie ? [{ compte: '73', sens: 'D', montant: 3e7 }, { compte: '341', sens: 'C', montant: 3e7 }] : []) });

test('logement : fonction désactivée → information seulement ; en service → entrée et sortie contrôlées', () => {
  const off = an({ lots: [lg('L')], clients: [cl('L')], ecritures: [ventes('L', false)] });
  assert.ok(off.lots.some(x => x.k === 'logement_sans_destockage')); assert.equal(off.info.sortie_logement_active, false);
  const on = an({ params: { comptes_defaut: CDL }, lots: [lg('L')], clients: [cl('L')], ecritures: [ventes('L', true), e('ecr_stock_logement_L', 3e7)] });
  assert.deepEqual(codes(on), []); assert.equal(on.info.sortie_logement_active, true);
});

test('logement en service : entrée absente (vendu ou non), sortie absente de la vente', () => {
  const p = { comptes_defaut: CDL };
  assert.ok(an({ params: p, lots: [lg('L', { statut: 'disponible' })], ecritures: [] }).lots.some(x => x.k === 'logement_entree_absente'));
  const sansSortie = an({ params: p, lots: [lg('L')], clients: [cl('L')], ecritures: [ventes('L', false), e('ecr_stock_logement_L', 3e7)] });
  const a = sansSortie.lots.find(x => x.k === 'logement_sortie_absente'); assert.ok(a); assert.equal(a.niveau, 'rouge');
  assert.equal(an({ params: p, lots: [lg('L', { cout_revient: 0 })], clients: [cl('L')], ecritures: [ventes('L', false)] }).lots.some(x => /logement_(entree|sortie)/.test(x.k)), false);   // coût inconnu : rien d'attendu
});

test('logement : produit à l\'avancement → sortie non automatisée, signalée', () => {
  const r = an({ params: { comptes_defaut: CDL, vente_logement_methode: 'avancement' }, lots: [lg('L')], clients: [cl('L')], ecritures: [ventes('L', false)] });
  assert.equal(r.info.sortie_logement_active, false); assert.equal(r.info.sortie_logement_non_automatisee, true);
  assert.equal(r.lots.some(x => x.k === 'logement_entree_absente'), false);
});

test('comptes logement : stock facultatif, variation « manquante » si le stock est saisi sans elle', () => {
  const r = an({ params: { comptes_defaut: { ...CD, logement_stock: '341' } }, lots: [lg('L')], clients: [cl('L')] });
  assert.equal(r.comptes.find(c => c.cle === 'logement_variation').etat, 'manquant'); assert.equal(r.comptes.find(c => c.cle === 'logement_variation').concernes, 1);
  assert.equal(an({ lots: [lg('L')] }).comptes.find(c => c.cle === 'logement_stock').etat, 'facultatif');
});

test('double comptage du foncier : exact quand le coût des lots est ventilé (coût bâti + part de foncier)', () => {
  const lots = [lot('a', { statut: 'disponible', _foncierVentile: true, _coutBati: 4000000 }), lot('b', { statut: 'disponible', _foncierVentile: true, _coutBati: 6000000 })];
  const r = an({ parcelles: [{ id: 'pc', cout_total: 50000000, traitement_compta: 'stock' }], lots,
    ecritures: [e('ecr_acq_parcelle_pc', 50000000), e('ecr_stock_terrain_a', 12000000), e('ecr_stock_terrain_b', 18000000)] });
  const d = r.doubles[0]; assert.equal(d.exact, true); assert.equal(d.part_foncier_lots, (12000000 - 4000000) + (18000000 - 6000000)); assert.equal(d.plafond, 20000000);
  assert.match(r.parcelles[0].texte, /foncier compté deux fois : 20000000 F/);
  const mixte = an({ parcelles: [{ id: 'pc', cout_total: 5e7, traitement_compta: 'stock' }], lots: [lots[0], lot('c', { statut: 'disponible' })], ecritures: [e('ecr_acq_parcelle_pc', 5e7), e('ecr_stock_terrain_a', 12e6), e('ecr_stock_terrain_c', 9e6)] });
  assert.equal(mixte.doubles[0].exact, false); assert.equal(mixte.doubles[0].part_foncier_lots, null);
});
