/* Diagnostic comptable des lots et parcelles — moteur pur (aucun DOM/réseau), LECTURE SEULE.
   Il reproduit les règles de comptabilisation de l'ERP (vente de terrain, vente de logement, mise en stock d'un terrain,
   acquisition d'une parcelle) pour dire, lot par lot : une écriture est-elle attendue, existe-t-elle, et sinon pourquoi.
   Il ne crée, ne modifie et ne supprime aucune écriture.
   Identifiants d'écriture attendus : ecr_vente_terrain_<lot>, ecr_vente_logement_<lot>, ecr_stock_terrain_<lot>, ecr_acq_parcelle_<parcelle>, ecr_vrs_<versement>. */
(function (root) {
  'use strict';

  var COMPTES = {
    client_lots:           { lib: 'Client — Souscripteurs (lots)', role: 'Toute vente de lot' },
    terrain_produit:       { lib: 'Terrain — Produit de la vente', role: 'Vente d\'un terrain' },
    vente_lot_produit:     { lib: 'Produit de la vente d\'un logement', role: 'Vente d\'un logement' },
    terrain_tva_collectee: { lib: 'Terrain — TVA collectée', role: 'Vente soumise à la TVA (terrain, ou logement sans compte dédié)' },
    terrain_stock:         { lib: 'Terrain — Compte de stock', role: 'Mise en stock et déstockage des terrains (vide : comptabilité de stock désactivée)', facultatif: true },
    terrain_variation:     { lib: 'Terrain — Variation de stock', role: 'Mise en stock et déstockage des terrains' },
    terrain_achat:         { lib: 'Terrain — Achat / charge', role: 'Mise en stock d\'un terrain, parcelle en traitement « stock »' },
    terrain_contrepartie:  { lib: 'Terrain — Contrepartie d\'acquisition', role: 'Mise en stock d\'un terrain, acquisition d\'une parcelle' },
    logement_stock:        { lib: 'Logement — Compte de stock', role: 'Sortie du coût de revient des logements (vide : fonction désactivée)', facultatif: true },
    logement_variation:    { lib: 'Logement — Variation de stock (production stockée)', role: 'Entrée en stock et sortie du coût des logements (requis si le compte de stock logement est saisi)' }
  };
  var LIBELLES = {
    vente_non_comptabilisee: 'Vendu sans écriture de vente', sans_prix: 'Vendu sans prix : aucune écriture possible', periode_close: 'Écriture de rattrapage à dater dans un exercice clos',
    date_vente_absente: 'Date de vente absente : un rattrapage daterait du jour', sans_client: 'Vendu sans souscripteur rattaché', vente_orpheline: 'Écriture de vente pour un lot non vendu',
    vente_sans_lot: 'Écriture de vente dont le lot n\'existe plus', sans_cout: 'Coût de revient absent : ni déstockage ni marge fiable', entree_stock_absente: 'Coût connu mais entrée en stock non écrite',
    logement_sans_destockage: 'Logement vendu : aucune sortie du coût de revient (fonction désactivée)',
    logement_entree_absente: 'Logement : coût connu mais entrée en stock non écrite', logement_sortie_absente: 'Logement vendu : entrée en stock écrite mais sortie du coût absente de la vente',
    sans_traitement: 'Parcelle avec un coût mais sans traitement comptable', acquisition_absente: 'Traitement choisi mais acquisition non comptabilisée', double_comptage: 'Foncier compté deux fois (parcelle en stock et entrées en stock des lots)',
    foncier_immobilise_et_en_stock: 'Foncier à la fois immobilisé (parcelle) et mis en stock (lots)', foncier_non_ventile: 'Lots en stock sans ventilation du foncier : vérifier que leur coût ne reprend pas le foncier',
    logement_sortie_foncier_absente: 'Logement vendu : part de foncier non sortie du stock des terrains'
  };
  var NIVEAU = { vente_non_comptabilisee: 'rouge', sans_prix: 'rouge', periode_close: 'rouge', vente_orpheline: 'rouge', vente_sans_lot: 'rouge', double_comptage: 'rouge',
    date_vente_absente: 'orange', sans_client: 'orange', sans_cout: 'orange', entree_stock_absente: 'orange', acquisition_absente: 'orange', sans_traitement: 'orange', logement_sans_destockage: 'info', logement_entree_absente: 'orange', logement_sortie_absente: 'rouge',
    foncier_immobilise_et_en_stock: 'rouge', foncier_non_ventile: 'info', logement_sortie_foncier_absente: 'orange' };

  function num(x) { return parseFloat(x) || 0; }
  function tx(x) { return String(x == null ? '' : x).trim(); }
  function isoJour(now) { return new Date(now).toISOString().slice(0, 10); }

  /* i : { params, lots, parcelles (avec cout_total précalculé), clients, programmes, ecritures, versements, now, estClos(date, division) } */
  function analyser(i) {
    var P = i.params || {}, cd = P.comptes_defaut || {}, lots = i.lots || [], parcelles = i.parcelles || [], now = i.now || Date.now(), jour = isoJour(now);
    var estClos = typeof i.estClos === 'function' ? i.estClos : function () { return false; };
    var ecr = {}; (i.ecritures || []).forEach(function (e) { if (e && e.id) ecr[e.id] = e; });
    var cli = {}; (i.clients || []).forEach(function (c) { if (c.lot_id) cli[c.lot_id] = c; });
    var prog = {}; (i.programmes || []).forEach(function (p) { prog[p.id] = p; });
    var lotParId = {}; lots.forEach(function (l) { lotParId[l.id] = l; });
    var has = function (k) { return tx(cd[k]) !== ''; };
    var avancement = P.vente_logement_methode === 'avancement';
    var tauxTva = cd.terrain_taux_tva != null ? num(cd.terrain_taux_tva) : null;
    var parc = {}; parcelles.forEach(function (p) { parc[p.id] = p; });
    var modeDe = function (p) { return p && (p.traitement_compta === 'immobilisation' || p.traitement_compta === 'stock') ? p.traitement_compta : ''; };
    var parcelleDe = function (l) { var pr = prog[l.programme_id]; return parc[l.parcelle_id || (pr && pr.parcelle_id) || '']; };
    var foncierEnStock = function (l) { var p = parcelleDe(l); return l._foncierVentile && num(l._coutFoncier) > 0 && modeDe(p) === 'stock' && !!ecr['ecr_acq_parcelle_' + p.id] ? num(l._coutFoncier) : 0; };
    var logementActif = has('logement_stock') && !avancement && has('logement_variation');   /* fonction de sortie du coût des logements en service */

    /* 1. Lots */
    var vendus = lots.filter(function (l) { return l.statut === 'vendu'; });
    var anomLots = [], parCode = {};
    var ajouter = function (lot, k, detail, extra) {
      var a = Object.assign({ lot: lot, k: k, niveau: NIVEAU[k], texte: LIBELLES[k] + (detail ? ' — ' + detail : '') }, extra || {});
      anomLots.push(a); parCode[k] = (parCode[k] || 0) + 1;
    };
    var comptesRequis = function (l) {
      var m = [], terrain = l.nature === 'terrain';
      if (!has('client_lots')) m.push('client_lots');
      if (terrain && !has('terrain_produit')) m.push('terrain_produit');
      if (!terrain && !has('vente_lot_produit')) m.push('vente_lot_produit');
      var tvaOn = terrain ? (!!l.terrain_tva && tauxTva !== 0) : (!!l.logement_tva && tauxTva !== 0);
      if (tvaOn && !(!terrain && has('logement_tva_collectee')) && !has('terrain_tva_collectee')) m.push('terrain_tva_collectee');
      if (terrain && has('terrain_stock') && num(l.cout_revient) > 0 && !has('terrain_variation')) m.push('terrain_variation');
      return m;
    };
    var impact = {}; var compter = function (k) { impact[k] = (impact[k] || 0) + 1; };

    vendus.forEach(function (l) {
      var terrain = l.nature === 'terrain', id = (terrain ? 'ecr_vente_terrain_' : 'ecr_vente_logement_') + l.id, existe = !!ecr[id], manquants = comptesRequis(l);
      var dateEff = tx(l.date_vente) || jour, division = (prog[l.programme_id] && prog[l.programme_id].division_id) || '';
      if (num(l.prix) <= 0) { ajouter(l, 'sans_prix'); }
      else {
        manquants.forEach(compter);
        if (!existe) {
          var cause = manquants.length ? 'compte(s) non paramétré(s) : ' + manquants.map(function (k) { return COMPTES[k] ? COMPTES[k].lib : k; }).join(', ') : 'comptes présents : lancer le rattrapage des ventes (Comptabilité)';
          ajouter(l, 'vente_non_comptabilisee', cause, { causes: manquants });
          if (estClos(dateEff, division)) ajouter(l, 'periode_close', 'date retenue ' + dateEff);
        }
      }
      if (!tx(l.date_vente)) ajouter(l, 'date_vente_absente');
      if (!cli[l.id] && !l.client_id) ajouter(l, 'sans_client');
      if (terrain) {
        if (num(l.cout_revient) <= 0) ajouter(l, 'sans_cout');
        else if (has('terrain_stock') && !ecr['ecr_stock_terrain_' + l.id]) ajouter(l, 'entree_stock_absente');
      } else if (!logementActif) ajouter(l, 'logement_sans_destockage', num(l.cout_revient) > 0 ? 'coût saisi non sorti : ' + Math.round(num(l.cout_revient)) + ' F' : 'coût de revient non saisi', { valeur: num(l.cout_revient) });
      else if (num(l.cout_revient) > 0 && ecr['ecr_stock_logement_' + l.id] && existe) {
        var lg = ecr[id].lignes || [], stockC = tx(cd.logement_stock);
        if (!lg.some(function (x) { return x.compte === stockC && x.sens === 'C'; })) ajouter(l, 'logement_sortie_absente', 'entrée ' + Math.round(num(ecr['ecr_stock_logement_' + l.id].montant)) + ' F, aucune ligne de sortie dans ' + id);
      }
      if (logementActif && existe && foncierEnStock(l) > 0 && has('terrain_stock') && !(ecr[id].lignes || []).some(function (x) { return x.compte === tx(cd.terrain_stock) && x.sens === 'C'; }))
        ajouter(l, 'logement_sortie_foncier_absente', Math.round(foncierEnStock(l)) + ' F de foncier restent dans le stock des terrains');
    });
    /* Logements (vendus ou non) dont le coût est connu : l'entrée en stock est attendue dès que la fonction est en service */
    if (logementActif) lots.forEach(function (l) { if (l.nature !== 'terrain' && num(l.cout_revient) > 0 && !ecr['ecr_stock_logement_' + l.id]) ajouter(l, 'logement_entree_absente'); });
    /* Écritures de vente sans lot vendu */
    Object.keys(ecr).forEach(function (id) {
      var m = /^ecr_vente_(terrain|logement)_(.+)$/.exec(id); if (!m) return;
      var l = lotParId[m[2]];
      if (!l) anomLots.push({ lot: { id: m[2], numero: '?' }, k: 'vente_sans_lot', niveau: NIVEAU.vente_sans_lot, texte: LIBELLES.vente_sans_lot + ' (' + id + ')' }), parCode.vente_sans_lot = (parCode.vente_sans_lot || 0) + 1;
      else if (l.statut !== 'vendu') ajouter(l, 'vente_orpheline', id);
    });
    /* Terrains non vendus : l'entrée en stock reste attendue dès que le coût est connu */
    lots.forEach(function (l) {
      if (l.statut === 'vendu' || l.nature !== 'terrain') return;
      if (has('terrain_stock') && num(l.cout_revient) > 0 && !ecr['ecr_stock_terrain_' + l.id]) ajouter(l, 'entree_stock_absente');
    });

    /* 2. Parcelles */
    var anomParc = [], doubles = [];
    var ajouterP = function (p, k, texte, extra) { anomParc.push(Object.assign({ parcelle: p, k: k, niveau: NIVEAU[k], texte: texte }, extra || {})); parCode[k] = (parCode[k] || 0) + 1; };
    parcelles.forEach(function (p) {
      var cout = num(p.cout_total), mode = modeDe(p), acq = ecr['ecr_acq_parcelle_' + p.id];
      if (cout > 0 && !mode) ajouterP(p, 'sans_traitement', LIBELLES.sans_traitement + ' — coût ' + Math.round(cout) + ' F');
      if (cout > 0 && mode && !acq) ajouterP(p, 'acquisition_absente', LIBELLES.acquisition_absente + ' (' + mode + ')');
      if (!acq || !mode) return;
      var lotsDeP = lots.filter(function (l) { var pr = prog[l.programme_id]; return l.parcelle_id === p.id || (pr && pr.parcelle_id === p.id); });
      var entreeDe = function (l) { return ecr[(l.nature === 'terrain' ? 'ecr_stock_terrain_' : 'ecr_stock_logement_') + l.id]; };
      var avecEntree = lotsDeP.filter(function (l) { return !!entreeDe(l); });
      /* Excédent = ce que l'entrée du lot contient au-delà de son coût hors foncier (coût de revient − quote-part de foncier). Exact pour les lots ventilés. */
      var excedent = 0, nbVentiles = 0, nonVentiles = 0;
      avecEntree.forEach(function (l) {
        if (l._foncierVentile && l._coutFoncier != null) { nbVentiles++; excedent += Math.min(num(l._coutFoncier), Math.max(0, num(entreeDe(l).montant) - Math.max(0, num(l.cout_revient) - num(l._coutFoncier)))); }
        else nonVentiles++;
      });
      if (excedent > 0 && mode === 'stock') {
        var d = { parcelle: p, lots: nbVentiles, acquisition: num(acq.montant), excedent: excedent, plafond: Math.min(num(acq.montant), excedent), exact: true };
        doubles.push(d);
        ajouterP(p, 'double_comptage', LIBELLES.double_comptage + ' — ' + Math.round(d.plafond) + ' F comptés deux fois (achat, dette et stock) sur ' + nbVentiles + ' lot(s). Correction : Paiements › Corriger le double comptage du foncier.', { detail: d });
      }
      if (excedent > 0 && mode === 'immobilisation')
        ajouterP(p, 'foncier_immobilise_et_en_stock', LIBELLES.foncier_immobilise_et_en_stock + ' — ' + Math.round(Math.min(num(acq.montant), excedent)) + ' F : la parcelle est en classe 22 et les lots reprennent le foncier en stock. À arbitrer (reclassement 22 → stock ou parcelle en traitement « stock »).');
      if (mode === 'stock' && nonVentiles > 0) ajouterP(p, 'foncier_non_ventile', LIBELLES.foncier_non_ventile + ' (' + nonVentiles + ' lot(s))');
    });

    /* 3. Comptes par défaut */
    var comptes = Object.keys(COMPTES).map(function (k) {
      var c = COMPTES[k], saisi = has(k), n = impact[k] || 0;
      if (k === 'terrain_stock') n = lots.filter(function (l) { return l.nature === 'terrain' && num(l.cout_revient) > 0; }).length;
      var nLog = lots.filter(function (l) { return l.nature !== 'terrain' && num(l.cout_revient) > 0; }).length;
      if (k === 'logement_stock') n = nLog;
      if (k === 'logement_variation') n = has('logement_stock') ? nLog : 0;
      if ((k === 'terrain_achat' || k === 'terrain_contrepartie') && has('terrain_stock')) n = lots.filter(function (l) { return l.nature === 'terrain' && num(l.cout_revient) > 0; }).length + parcelles.filter(function (p) { return p.traitement_compta === 'stock'; }).length;
      /* « manquant » seulement si des lots en dépendent ; sinon « à prévoir » (pas de bruit pour un compte dont aucun lot n'a besoin). */
      return { cle: k, lib: c.lib, role: c.role, valeur: tx(cd[k]), etat: saisi ? 'ok' : (c.facultatif ? 'facultatif' : (n > 0 ? 'manquant' : 'a_prevoir')), concernes: saisi ? 0 : n };
    });
    var versementsSans = (i.versements || []).filter(function (v) { return v.statut !== 'annule' && !ecr['ecr_vrs_' + v.id]; });

    var rouges = anomLots.concat(anomParc).filter(function (a) { return a.niveau === 'rouge'; }).length;
    return {
      resume: { lots: lots.length, vendus: vendus.length, vendus_sans_ecriture: parCode.vente_non_comptabilisee || 0, comptes_manquants: comptes.filter(function (c) { return c.etat === 'manquant'; }).length,
        doubles: doubles.length, double_plafond: doubles.reduce(function (t, d) { return t + d.plafond; }, 0), anomalies_rouges: rouges,
        logements_sans_destockage: parCode.logement_sans_destockage || 0, valeur_logements_non_sortie: anomLots.filter(function (a) { return a.k === 'logement_sans_destockage'; }).reduce(function (t, a) { return t + (a.valeur || 0); }, 0) },
      comptes: comptes, lots: anomLots, parcelles: anomParc, doubles: doubles, par_code: parCode, libelles: LIBELLES,
      info: { seuil_vendu_pct: num(P.seuil_immobilisation_pct) || 70, methode_logement: avancement ? 'avancement' : 'vente', sortie_logement_active: logementActif, sortie_logement_non_automatisee: has('logement_stock') && avancement, versements_sans_ecriture: versementsSans.length, versements_sans_ecriture_montant: versementsSans.reduce(function (t, v) { return t + num(v.montant); }, 0) }
    };
  }

  var API = { COMPTES: COMPTES, LIBELLES: LIBELLES, NIVEAU: NIVEAU, analyser: analyser };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.DiagnosticComptaLots = API;
})(typeof window !== 'undefined' ? window : globalThis);
