/* Diagnostic comptable des lots et parcelles — interface (page Lots). LECTURE SEULE : n'appelle jamais dbPut, ne crée ni ne modifie aucune écriture. */
var DCL = { filtre: '' };
function dclH(x) { return typeof escHtml === 'function' ? escHtml(x) : String(x == null ? '' : x).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
function dclF(n) { return (typeof fmtF === 'function' ? fmtF(Math.round(n || 0)) : String(Math.round(n || 0))) + ' F'; }
var DCL_NIV = { rouge: ['#fee2e2', '#b91c1c', '🔴'], orange: ['#fef3c7', '#92400e', '🟠'], info: ['#e0f2fe', '#075985', 'ℹ️'] };

function dclDonnees() {
  var parcelles = (DATA.parcelles || []).map(function (p) {
    var c = 0; try { c = (typeof fonCoutAcquisition === 'function') ? (fonCoutAcquisition(p).total || 0) : (parseFloat(p.prix_acq) || 0); } catch (e) { c = parseFloat(p.prix_acq) || 0; }
    return Object.assign({}, p, { cout_total: c });
  });
  return DiagnosticComptaLots.analyser({ now: Date.now(), params: DATA.params || {}, lots: DATA.lots || [], parcelles: parcelles, clients: DATA.clients || [], programmes: DATA.programmes || [],
    ecritures: DATA.ecritures || [], versements: DATA.versements || [], estClos: function (d, div) { return typeof exerciceEstClos === 'function' ? !!exerciceEstClos(d, div) : false; } });
}
function dclNomProg(id) { var p = (DATA.programmes || []).find(function (x) { return x.id === id; }); return p ? (p.nom || id) : '—'; }

function dclOuvrir() {
  var m = document.getElementById('modal-dcl');
  if (!m) {
    m = document.createElement('div'); m.className = 'modal-overlay'; m.id = 'modal-dcl';
    m.innerHTML = '<div class="modal" style="max-width:1100px;width:97vw;"><div class="modal-header"><h3>🩺 Compta des lots et parcelles — diagnostic</h3><button class="btn btn-secondary btn-icon" onclick="closeModal(\'modal-dcl\')">✕</button></div>'
      + '<div class="modal-body" id="dcl-body"></div><div class="modal-footer"><button class="btn btn-secondary" onclick="dclExporter()">⬇ CSV</button><button class="btn btn-secondary" onclick="closeModal(\'modal-dcl\')">Fermer</button></div></div>';
    document.body.appendChild(m);
  }
  DCL.filtre = ''; openModal('modal-dcl'); dclRendre();
}
function dclFiltre(v) { DCL.filtre = v; dclRendre(); }

function dclRendre() {
  var b = document.getElementById('dcl-body'); if (!b) return;
  var r = dclDonnees(), R = r.resume, kpi = function (l, v, c) { return '<div class="kpi-card"><div class="kpi-label">' + l + '</div><div class="kpi-value" style="font-size:16px;' + (c ? 'color:' + c + ';' : '') + '">' + dclH(v) + '</div></div>'; };
  var h = '<div class="alert alert-info" style="margin-bottom:10px;">🔒 <strong>Lecture seule.</strong> Cet écran n\'écrit ni ne modifie aucune écriture. Il dit ce que l\'ERP devrait avoir comptabilisé et ce qui manque. Les corrections se font ensuite par les rattrapages existants, après validation de l\'expert-comptable.</div>'
    + '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;margin-bottom:12px;">'
    + kpi('Lots vendus', R.vendus + ' / ' + R.lots) + kpi('Vendus sans écriture de vente', R.vendus_sans_ecriture, R.vendus_sans_ecriture ? 'var(--rouge)' : 'var(--vert)')
    + kpi('Comptes à paramétrer', R.comptes_manquants, R.comptes_manquants ? 'var(--rouge)' : 'var(--vert)') + kpi('Doubles comptages possibles', R.doubles + (R.doubles ? ' (≤ ' + dclF(R.double_plafond) + ')' : ''), R.doubles ? 'var(--rouge)' : 'var(--vert)')
    + kpi('Logements : coût non sorti', R.logements_sans_destockage + (R.valeur_logements_non_sortie ? ' (' + dclF(R.valeur_logements_non_sortie) + ')' : '')) + kpi('Anomalies rouges', R.anomalies_rouges, R.anomalies_rouges ? 'var(--rouge)' : 'var(--vert)') + '</div>';

  /* 1. Comptes */
  h += '<h4 style="margin:10px 0 6px;">1. Comptes par défaut</h4><div class="table-wrap"><table style="font-size:12px;"><thead><tr><th>Compte</th><th>Sert à</th><th>État</th><th style="text-align:right;">Lots concernés</th></tr></thead><tbody>'
    + r.comptes.map(function (c) {
      var s = c.etat === 'ok' ? ['#dcfce7', '#166534', '✓ ' + c.valeur] : c.etat === 'facultatif' ? ['#e0f2fe', '#075985', 'Vide : stock désactivé'] : c.etat === 'a_prevoir' ? ['#e2e8f0', '#475569', 'Non saisi (aucun lot concerné)'] : ['#fee2e2', '#b91c1c', '✗ Non paramétré'];
      return '<tr><td>' + dclH(c.lib) + ' <span style="color:var(--blanc-dim);font-size:11px;">(' + dclH(c.cle) + ')</span></td><td>' + dclH(c.role) + '</td><td><span class="pl-chip" style="background:' + s[0] + ';color:' + s[1] + ';">' + dclH(s[2]) + '</span></td><td style="text-align:right;">' + (c.etat === 'ok' ? '—' : c.concernes) + '</td></tr>';
    }).join('') + '</tbody></table></div><div style="font-size:11px;color:var(--blanc-dim);margin-top:4px;">Paramètres › Comptes par défaut. Le numéro exact se choisit avec l\'expert-comptable (l\'aide cite 332 et 335, le plan propose 331, 341 et 361).</div>';

  /* 2. Lots */
  var codes = Object.keys(r.par_code).filter(function (k) { return r.lots.some(function (a) { return a.k === k; }); });
  var visibles = r.lots.filter(function (a) { return !DCL.filtre || a.k === DCL.filtre; });
  var ordre = { rouge: 0, orange: 1, info: 2 }; visibles = visibles.slice().sort(function (a, b) { return (ordre[a.niveau] - ordre[b.niveau]) || String(a.lot.numero).localeCompare(String(b.lot.numero), 'fr', { numeric: true }); });
  h += '<h4 style="margin:14px 0 6px;">2. Lots (' + r.lots.length + ' point(s))</h4><div style="margin-bottom:6px;"><select class="form-control" style="max-width:420px;" onchange="dclFiltre(this.value)"><option value="">Tous les points</option>'
    + codes.map(function (k) { return '<option value="' + dclH(k) + '"' + (DCL.filtre === k ? ' selected' : '') + '>' + dclH(r.libelles[k]) + ' (' + r.par_code[k] + ')</option>'; }).join('') + '</select></div>';
  if (!visibles.length) h += '<p style="color:var(--vert);font-size:12px;">✅ Aucun point sur les lots.</p>';
  else h += '<div class="table-wrap"><table style="font-size:12px;"><thead><tr><th></th><th>Lot</th><th>Programme</th><th>Nature</th><th style="text-align:right;">Prix</th><th>Point</th><th></th></tr></thead><tbody>'
    + visibles.slice(0, 300).map(function (a) {
      var s = DCL_NIV[a.niveau], l = a.lot;
      return '<tr><td>' + s[2] + '</td><td><strong>' + dclH(l.numero || l.id) + '</strong></td><td>' + dclH(dclNomProg(l.programme_id)) + '</td><td>' + dclH(l.nature === 'terrain' ? 'Terrain' : 'Logement') + '</td><td style="text-align:right;">' + (l.prix ? dclH(dclF(l.prix)) : '—') + '</td>'
        + '<td>' + dclH(a.texte) + '</td><td>' + ((DATA.lots || []).some(function (x) { return x.id === l.id; }) ? '<button class="btn btn-secondary btn-sm" onclick="closeModal(\'modal-dcl\');openLotModal(\'' + dclH(l.id) + '\')">Ouvrir</button>' : '') + '</td></tr>';
    }).join('') + '</tbody></table></div>' + (visibles.length > 300 ? '<p style="font-size:11px;color:var(--blanc-dim);">300 premiers sur ' + visibles.length + ' : utilisez le filtre ou l\'export CSV.</p>' : '');

  /* 3. Parcelles */
  h += '<h4 style="margin:14px 0 6px;">3. Parcelles (' + r.parcelles.length + ' point(s))</h4>';
  if (!r.parcelles.length) h += '<p style="color:var(--vert);font-size:12px;">✅ Aucun point sur les parcelles.</p>';
  else h += '<div class="table-wrap"><table style="font-size:12px;"><tbody>' + r.parcelles.map(function (a) {
    var s = DCL_NIV[a.niveau], p = a.parcelle;
    return '<tr><td>' + s[2] + '</td><td><strong>' + dclH(p.nom || p.reference || p.designation || p.id) + '</strong></td><td>' + dclH(a.texte) + '</td></tr>'; }).join('') + '</tbody></table></div>'
    + (r.doubles.length ? '<div style="font-size:11px;color:var(--blanc-dim);margin-top:4px;">Double comptage : la parcelle en traitement « stock » met tout son foncier en stock à l\'acquisition ; le coût de revient des lots (qui reprend leur quote-part de foncier) l\'a mis en stock une seconde fois, achat et dette compris. Le montant affiché est exact (lots ventilés). Correction : Paiements › 🧹 Corriger le double comptage du foncier (aperçu et confirmation ; entrées visées ou en exercice clos exclues, à contre-passer).</div>' : '');

  /* 4. Informations */
  h += '<h4 style="margin:14px 0 6px;">4. À savoir</h4><ul style="font-size:12px;line-height:1.7;margin-left:18px;">'
    + '<li>Un lot passe « vendu » dès que le % encaissé atteint <strong>' + dclH(r.info.seuil_vendu_pct) + ' %</strong> (<code>seuil_immobilisation_pct</code>) : le produit est constaté à ce moment, pas à la signature ni à la livraison.</li>'
    + '<li>Produit des logements : <strong>' + (r.info.methode_logement === 'avancement' ? 'à l\'avancement des travaux' : 'à la vente') + '</strong>. Sortie du coût de revient des logements : <strong>' + (r.info.sortie_logement_active ? 'en service' : r.info.sortie_logement_non_automatisee ? 'non automatisée avec le produit à l\'avancement' : 'désactivée (comptes « Logement — Stock » et « Variation » vides)') + '</strong>.</li>'
    + '<li>Versements sans écriture : <strong>' + r.info.versements_sans_ecriture + '</strong> (' + dclH(dclF(r.info.versements_sans_ecriture_montant)) + '). Détail dans Paiements › Contrôles.</li></ul>';
  b.innerHTML = h;
}

function dclExporter() {
  var r = dclDonnees(), q = function (v) { var s = String(v == null ? '' : v); return /^[=+\-@]/.test(s) ? "'" + s : s; };
  var rows = [['Type', 'Niveau', 'Élément', 'Programme', 'Nature', 'Prix', 'Point']];
  r.lots.forEach(function (a) { rows.push(['Lot', a.niveau, a.lot.numero || a.lot.id, dclNomProg(a.lot.programme_id), a.lot.nature === 'terrain' ? 'Terrain' : 'Logement', a.lot.prix || '', a.texte]); });
  r.parcelles.forEach(function (a) { rows.push(['Parcelle', a.niveau, a.parcelle.nom || a.parcelle.reference || a.parcelle.id, '', '', '', a.texte]); });
  r.comptes.filter(function (c) { return c.etat !== 'ok'; }).forEach(function (c) { rows.push(['Compte', c.etat === 'manquant' ? 'rouge' : 'info', c.lib, '', '', '', 'Non paramétré — ' + c.concernes + ' lot(s) concerné(s)']); });
  var csv = '﻿' + rows.map(function (l) { return l.map(q).join(';'); }).join('\r\n');
  var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })); a.download = 'diagnostic-compta-lots-' + new Date().toISOString().slice(0, 10) + '.csv';
  document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}
