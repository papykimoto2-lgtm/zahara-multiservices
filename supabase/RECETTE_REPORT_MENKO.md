# Report des évolutions Menko : exécution des scripts SQL sur la base de Zahara

**Statut : EXÉCUTÉ le 01/12/2026 sur la base de Zahara (lots 1 à 6, 8 et 9 ; lot 7 sans objet), après recette locale.** Résultat : 221 tables `pi_*` (185 avant), données inchangées (2 parcelles, 210 clients, 313 lots, 3 dossiers fonciers), aucune des nouvelles tables ouverte au rôle `anon`.

### Écarts entre ce mode opératoire et l'exécution réelle (à lire)
1. **`pi_documents_meta.sql` : la fermeture de `pull_incremental` N'A PAS été appliquée.** Le script remplace `pull_incremental` par une version réservée au personnel connecté et retire le droit d'exécution à `anon`. L'ERP de Zahara synchronise avec un repli anonyme (`IMMO_SYNC_ANON_FALLBACK`) : la fermeture aurait coupé la synchronisation de certains postes. Appliqué : tables, déclencheur et mode « documents légers », **sans** garde et **sans** changement des droits (`anon` peut toujours exécuter, comme avant). La fermeture reste à faire dans le chantier de sécurité, après désactivation du repli anonyme.
2. **`pi_smq.sql` n'a PAS été exécuté tel quel** : il crée les 12 tables du contrôle qualité avec une politique ouverte à `anon` (lecture, écriture et suppression sans authentification). Les 12 tables ont été créées **fermées** : règle `personnel_tout` (jeton du personnel), sécurité par ligne forcée, aucun droit pour `anon`.
3. **Lot 7 (`foncier_sduga_recalage_abidjan87`) non exécuté** : il ne corrige que des couches SDUGA déjà chargées ; Zahara n'en avait aucune (tables créées vides au lot 5). Le SDUGA fourni avec l'application est déjà recalé.
4. Les scripts ont été envoyés sans leurs commentaires (résultat vérifié identique en recette : fonctions, déclencheurs, politiques, colonnes, contraintes, index).

Ce document est le mode opératoire initial, conservé pour mémoire ; il reste la référence pour le retour arrière de chaque script (section « Retour arrière » de chacun).

## 0. Avant de commencer
1. **Point de restauration** de la base de Zahara (sauvegarde Supabase ou export) : à faire AVANT le premier script.
2. **Ne pas déployer l'ERP reporté** (PR #198) avant la fin des lots 1 à 8 : il écrit dans des tables qui n'existent pas encore.
3. Exécuter dans l'éditeur SQL du projet de Zahara, **un script à la fois**, dans l'ordre ci-dessous, et lire le résultat avant le suivant. Tous les scripts sont **idempotents** (rejouables) et portent leur propre section « Retour arrière ».
4. Heure creuse conseillée : certains scripts posent des gardes (déclencheurs) sur `pi_parcelles`, `pi_clients`, etc.

## 1. Ce que la recette locale a établi
- Base reconstruite pour ressembler à celle de Zahara : mêmes tables `pi_*` (structure générique), mêmes schémas (`portail_rls`, `attestation_garde`, `rls_fermeture`, `cron`), mêmes fonctions (les 36 fonctions de la production y figurent ; les 5 absentes localement sont des restes sans script : `_tmp_restaurer_depuis_copie`, `tmp_tok`, `pull_incremental_v1`, `portal_trouver_compte`, `portal_trouver_proprio`).
- **25 scripts rejoués dans l'ordre : 0 erreur. Second passage : 0 erreur** (idempotence confirmée).
- **36 des 44 tables manquantes sont créées.** Les 8 restantes (`pi_activations`, `pi_af_suivi_proprietaire`, `pi_suivi_amenageur_identite`, `pi_suivi_conventions_amenagement`, `pi_suivi_partenaire_identite`, `pi_suivi_partenaire_lot`, `pi_suivi_rapports_lot`, `pi_suivi_situations_amenagement`) n'ont aucun script et **aucun code de l'ERP, du portail ni des fonctions serveur ne les utilise** : ne pas les créer.
- **7 jeux de tests SQL passent (216 vérifications)** : audit L8, chevauchement PostGIS, cohérence L12, documents L10, suppression L13, correctifs L15, garde des attestations (lot B).
- Limite : la recette locale n'a pas les données de Zahara ni ses 547 politiques d'accès ; elle valide l'ordre, la syntaxe, les dépendances et les gardes, pas la volumétrie.

## 2. Prérequis à contrôler sur la base de Zahara avant le lot 1
```sql
select (select count(*) from pg_namespace where nspname = 'portail_rls') as portail_rls,   -- doit valoir 1 (requis par le lot 6)
       (select count(*) from pg_extension where extname = 'postgis') as postgis,            -- doit valoir 1 (lot 2)
       (select count(*) from pg_extension where extname = 'pg_cron') as pg_cron;            -- 1 attendu
select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.proname = 'fc__dossier_du_client';                         -- doit valoir 1 (lot 8)
```
`portail_rls` n'est créé par aucun script du dépôt : il existe sur la base de Zahara (vérifié). S'il manquait, **s'arrêter**.

## 3. Ordre d'exécution
| Lot | Scripts (dans cet ordre) | Contenu |
|---|---|---|
| 1 | `foncier_urbain_rural_l1`, `l3`, `l5` | régime urbain/rural, titres, villages, ayants droit, exploitations |
| 2 | `foncier_audit_l8`, `foncier_chevauchement_postgis` | audit pré-acquisition (19 points), contrôle de chevauchement des contours (PostGIS) |
| 3 | `foncier_documents_l10`, `foncier_coherence_l12`, `foncier_suppression_l13` | protocoles et PV, contrôle de cohérence, suppressions encadrées |
| 4 | `foncier_correctifs_l15`, `foncier_dossier_rattachement_l16`, `foncier_personnes_l17` | correctifs de revue, rattachement des dossiers, référentiel des personnes |
| 5 | `foncier_territoire_l18`, `foncier_territoire_exact`, `foncier_secteurs_veille`, `foncier_sondages_sols`, `foncier_plans_fonciers` | module Territoire (couches, zones, veille, sols, plans) |
| 6 | `foncier_portail_proprietaire`, `portail_plan_ensemble`, `pi_documents_meta` | portail propriétaire, plan d'ensemble, métadonnées des documents |
| 7 | `foncier_sduga_recalage_abidjan87` | recalage du SDUGA (sans effet si aucune couche SDUGA n'est chargée) — **non exécuté, sans objet** |
| 8 | `foncier_depot_fichiers_portail` (version mise à jour), `foncier_datum_parcelles`, `foncier_recherches_territoriales`, `foncier_demandes_portail_garde` | dépôt de fichiers et demandes du portail, système géodésique, recherches enregistrées |
| 9 | `pi_smq` | tables du contrôle qualité ISO 9001 — **exécuté en version fermée** (voir écart 2) |

## 4. Contrôle après chaque lot
```sql
-- tables créées (cumul attendu : lot 1 → +5, lot 2 → +1, lot 3 → +4 ... voir le script)
select count(*) from information_schema.tables where table_schema = 'public' and table_name like 'pi\_%';
-- aucune erreur affichée par l'éditeur ; les gardes sont actives :
select tgname from pg_trigger t join pg_class c on c.oid = t.tgrelid
 where c.relnamespace = 'public'::regnamespace and not t.tgisinternal order by 1;
```
Après le lot 9, la base doit compter **209 tables `pi_*`** (173 existantes + 36 créées) et ne plus manquer que les 8 tables inutilisées citées plus haut.

## 5. À ne PAS faire dans ce lot
- Les scripts de **fermeture des politiques d'accès** (`rls_03_fermeture`, `securite_acces_anon_a_valider`, `documents_fermeture`, `hub_users_cloture`…) : chantier de sécurité séparé, avec sa propre recette. La base de Zahara garde ses politiques ouvertes tant qu'il n'est pas mené.
- Le script `lot_b_garde_attestation` : la production n'a que la première version du garde (9 fonctions dans `attestation_garde`) alors que le dépôt contient la version 2 (20 fonctions) ; c'est un écart antérieur à ce report, à traiter séparément.

## 6. Après les lots 1 à 9
1. Vérifier l'ERP sur une copie (page de préparation du Territoire, ouverture d'une fiche parcelle, création d'un audit).
2. Déployer l'ERP (fusion de la PR #198) ; recharger tous les postes (la base locale passe en version 180).
3. Charger les couches du Territoire depuis l'ERP (le SDUGA inclus dans l'application est indicatif).
