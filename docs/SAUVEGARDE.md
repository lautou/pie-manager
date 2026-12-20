# Guide de sauvegarde et restauration — PIE Manager

## Sommaire

1. [Stratégie de sauvegarde recommandée](#1-stratégie-de-sauvegarde-recommandée)
2. [Où sont stockées les données](#2-où-sont-stockées-les-données)
3. [Sauvegarde depuis l'interface](#3-sauvegarde-depuis-linterface)
4. [Sauvegarde manuelle en ligne de commande](#4-sauvegarde-manuelle-en-ligne-de-commande)
5. [Sauvegarde complète du dossier d'installation — Windows](#5-sauvegarde-complète-du-dossier-dinstallation--windows)
6. [Sauvegarde de la machine Podman — macOS](#6-sauvegarde-de-la-machine-podman--macos)
7. [Restauration depuis l'interface](#7-restauration-depuis-linterface)
8. [Restauration manuelle en ligne de commande](#8-restauration-manuelle-en-ligne-de-commande)
9. [Migration entre versions majeures de PostgreSQL](#9-migration-entre-versions-majeures-de-postgresql)

---

## 1. Stratégie de sauvegarde recommandée

PIE Manager propose deux niveaux de sauvegarde complémentaires.

### Sauvegarde logique — quotidienne (tous OS)

La sauvegarde logique est un fichier `.dump` contenant l'intégralité de la base de données. C'est la sauvegarde de référence.

| Quand | Pourquoi |
|---|---|
| **Chaque jour** | Fausse manip sur les données → restauration immédiate |
| **Avant chaque mise à jour** | L'installateur le rappelle automatiquement |
| **Après une saisie importante** | Transactions, prix manuels, modifications de configuration |

Le fichier `.dump` (de quelques centaines de Ko à quelques Mo) est indépendant de la machine et de la plateforme. Il peut être restauré sur n'importe quelle installation de PIE Manager, y compris sur une machine différente. Il est conseillé de le stocker dans un répertoire synchronisé (cloud personnel, clé USB dédiée).

### Sauvegarde de la machine — avant une mise à jour (macOS uniquement)

Sur macOS, les données vivent à l'intérieur d'une Podman Machine (une VM utilisant l'hyperviseur natif d'Apple). Une sauvegarde supplémentaire de cette machine protège contre les problèmes de migration lors d'une mise à jour logicielle — voir [Sauvegarde de la machine Podman — macOS](#6-sauvegarde-de-la-machine-podman--macos).

Sur Windows, l'app native (distribuée via le Microsoft Store) n'utilise ni VM ni containers —
les données PostgreSQL vivent directement sur le disque, dans `%USERPROFILE%\PieManager\`. Il
n'y a donc pas de "machine" à sauvegarder séparément ; voir
[Sauvegarde complète du dossier d'installation — Windows](#5-sauvegarde-complète-du-dossier-dinstallation--windows)
pour une sauvegarde optionnelle allant au-delà du `.dump` quotidien.

### Tableau récapitulatif

| Fréquence | Action | Durée | Protège contre |
|---|---|---|---|
| **Quotidien** | Télécharger sauvegarde depuis l'UI | 2 secondes | Fausse manip données |
| **Avant chaque upgrade (Windows)** | Sauvegarde logique (voir section 3) — copie optionnelle du dossier `%USERPROFILE%\PieManager\` en complément | 2 secondes | Migration DB échouée |
| **Avant chaque upgrade (macOS)** | Sauvegarde logique renforcée (pas d'export machine natif — voir [Sauvegarde de la machine Podman — macOS](#6-sauvegarde-de-la-machine-podman--macos)) | 2 secondes | Migration DB échouée |
| **Archivage mensuel** | Conserver 1 sauvegarde par mois | — | Historique long terme |

---

## 2. Où sont stockées les données

Toutes les données de PIE Manager sont dans la base de données PostgreSQL 19, stockée dans le volume Podman `pie-manager_postgres19_data`. Le nom du volume suit la version majeure de PostgreSQL (voir [section 9](#9-migration-entre-versions-majeures-de-postgresql)).

Ce volume est géré par Podman et persiste indépendamment du cycle de vie des containers :

- `podman-compose down` (ou `podman compose down`) — **conserve** les données (volume intact)
- `podman-compose down --volumes` — **supprime** les données (irréversible)

**Sur Linux**, le volume est dans `~/.local/share/containers/storage/volumes/` — directement accessible sur le système de fichiers.

**Sur Windows**, l'app native (distribuée via le Microsoft Store) n'utilise ni VM ni Podman —
les données PostgreSQL sont directement sur le disque, accessibles depuis l'Explorateur :
```
%USERPROFILE%\PieManager\pgdata\
```
Ce dossier n'est jamais placé sous `AppData`/`LocalAppData` : Windows y effectue une
réinitialisation transparente au moindre repackaging MSIX, ce qui effacerait les données à
chaque mise à jour de l'app. `%USERPROFILE%\PieManager\` survit aussi à une désinstallation —
les données restent en place tant qu'elles ne sont pas supprimées manuellement.

> ⚠️ Supprimer `%USERPROFILE%\PieManager\pgdata\` **détruit irrémédiablement** les données. La sauvegarde logique quotidienne est donc indispensable.

**Sur macOS**, le volume est à l'intérieur de la Podman Machine (une VM utilisant l'hyperviseur natif d'Apple) et n'est donc **pas accessible directement depuis le Finder**. Pour l'atteindre, il faut passer par la VM elle-même :
```bash
podman machine ssh
# puis, dans le shell de la VM :
ls ~/.local/share/containers/storage/volumes/pie-manager_postgres19_data/
```

> ⚠️ Sur macOS, supprimer la Podman Machine (`podman machine rm`) **détruit irrémédiablement** le volume et toutes les données. La sauvegarde logique quotidienne est donc indispensable.

Le format de sauvegarde est `.dump` — format binaire compressé de `pg_dump`. Il est plus compact et plus fiable pour la restauration que le format SQL texte.

---

## 3. Sauvegarde depuis l'interface

C'est la méthode recommandée. Elle ne nécessite pas d'accès au terminal.

1. Ouvrir PIE Manager
2. Cliquer sur **Administration système** (bouton en bas de l'écran d'accueil, ou menu de navigation d'un portefeuille)
3. Cliquer sur **Télécharger une sauvegarde**
4. Le fichier `pie_backup_AAAAMMJJ_HHMMSS.dump` est téléchargé dans le dossier de téléchargements

La sauvegarde est effectuée par le backend via `pg_dump`, puis transmise directement au navigateur.

> Sur Linux avec WebKitGTK (fenêtre native), le fichier est enregistré dans `~/Downloads/` automatiquement avec une notification de bureau.

---

## 4. Sauvegarde manuelle en ligne de commande

Pour automatiser la sauvegarde ou la lancer sans interface graphique :

```bash
# Sauvegarder via l'API (recommandé)
# Linux ; sur macOS : ~/Library/Application\ Support/PieManager/.env
PORT=$(grep APP_PORT ~/.local/share/pie-manager/.env | cut -d= -f2)
curl -o ~/Downloads/pie-backup-$(date +%Y-%m-%d).dump \
  "http://localhost:${PORT}/api/admin/backup"
```

### Sauvegarde directe via pg_dump (accès container)

```bash
podman exec -e PGPASSWORD=pie_password pie-manager_backend_1 pg_dump \
  -h postgres -U pie -d pie_db \
  --format=custom --compress=9 \
  -f /tmp/backup.dump && \
podman cp pie-manager_backend_1:/tmp/backup.dump \
  ~/Downloads/pie-backup-$(date +%Y-%m-%d).dump
```

> Note : utiliser le container **backend** (qui dispose de `pg_dump` v19) et non le container postgres directement. `pie` et `pie_password` sont les identifiants par défaut : si `POSTGRES_USER`/`POSTGRES_PASSWORD` sont définis dans `.env`, utilisez ces valeurs. Les noms de containers sont ceux de `podman-compose` (`podman ps --format '{{.Names}}'` liste les noms réels).

**Sur Windows (app native)** : ces méthodes en ligne de commande ne s'appliquent pas — il n'y a
ni `.env` ni containers Podman. Le port de l'app est choisi dynamiquement à chaque lancement et
n'est pas exposé dans un fichier prévu pour être lu de l'extérieur. La sauvegarde depuis
l'interface (section 3) est donc la méthode recommandée et pratiquement la seule sur Windows.

---

## 5. Sauvegarde complète du dossier d'installation — Windows

L'app native Windows n'a pas de "machine" à sauvegarder — pas de VM, pas de containers. La
sauvegarde logique quotidienne (`.dump`, section 3) est déjà la protection principale et
suffisante. Pour une sauvegarde
plus large, allant au-delà des seules données PostgreSQL (utile avant une mise à jour majeure,
ou pour un archivage complet), copier l'intégralité du dossier d'installation :

```powershell
# 1. Fermer PIE Manager (sinon Postgres a des fichiers ouverts)

# 2. Copier tout le dossier d'installation
Copy-Item -Recurse "$env:USERPROFILE\PieManager" "C:\Backups\PieManager-$(Get-Date -Format 'yyyyMMdd')"

# 3. Relancer PIE Manager normalement
```

### En cas de problème — restaurer le dossier

```powershell
# Fermer PIE Manager, puis :
Remove-Item -Recurse -Force "$env:USERPROFILE\PieManager"
Copy-Item -Recurse "C:\Backups\PieManager-20260601" "$env:USERPROFILE\PieManager"
# Relancer PIE Manager
```

### Ce que cette sauvegarde protège

| Protège contre | Ne protège pas contre |
|---|---|
| Migration Alembic échouée | Perte de la copie elle-même |
| Mise à jour Store qui casse le backend/Postgres bundlés | Corruption du disque Windows |

---

## 6. Sauvegarde de la machine Podman — macOS

**Podman n'a pas de commande officielle pour exporter ou importer une Podman Machine sur macOS.** En conséquence :

> **La sauvegarde logique quotidienne (`.dump`, voir [Stratégie de sauvegarde recommandée](#1-stratégie-de-sauvegarde-recommandée) et [Sauvegarde depuis l'interface](#3-sauvegarde-depuis-linterface)) est la protection principale et suffisante sur macOS**. En cas de problème avec la Podman Machine elle-même (VM corrompue, mise à jour cassée), la solution la plus simple et la plus fiable est de **réinstaller l'installateur** (`./pie-manager-darwin-arm64 install`, recrée une Podman Machine saine) puis de **restaurer la dernière sauvegarde `.dump`** — plutôt que de tenter de récupérer la VM elle-même.

### Localiser les fichiers de la machine (optionnel, pour sauvegarde avancée)

Podman documente l'emplacement de la configuration de la machine dans `$XDG_CONFIG_HOME/containers/podman/machine/` (par défaut `~/.config/containers/podman/machine/` sur macOS). L'emplacement exact du disque virtuel dépend de la version de Podman et du fournisseur de VM utilisé (`libkrun` ou `applehv`) — pour l'obtenir de façon fiable sans dépendre d'un chemin codé en dur :

```bash
podman machine inspect
```

Cette commande affiche notamment le chemin du disque virtuel de la machine active. Pour une sauvegarde avancée (optionnelle, en complément de la sauvegarde `.dump`) :

```bash
# 1. Arrêter la machine Podman
podman machine stop

# 2. Copier le disque virtuel (chemin obtenu via `podman machine inspect` ci-dessus)
cp <chemin-du-disque> ~/Backups/podman-machine-$(date +%Y%m%d).raw

# 3. Redémarrer la machine
podman machine start
```

### Ce que la sauvegarde logique protège (macOS)

| Protège contre | Ne protège pas contre |
|---|---|
| Fausse manipulation sur les données | Perte du fichier `.dump` lui-même |
| Migration Alembic échouée (via réinstallation + restauration) | Corruption matérielle du disque Mac |

---

## 7. Restauration depuis l'interface

> **Attention** : la restauration remplace intégralement la base de données actuelle. Faites une sauvegarde avant de restaurer.

1. Ouvrir PIE Manager
2. Cliquer sur **Administration système** (bouton en bas de l'écran d'accueil, ou menu de navigation d'un portefeuille)
3. Cliquer sur **Restaurer une sauvegarde**, qui ouvre le sélecteur de fichier
4. Sélectionner le fichier `.dump`
5. Confirmer dans la fenêtre qui s'affiche

La restauration vide entièrement le schéma de la base (toutes les tables existantes sont supprimées, y compris celles absentes du fichier `.dump`), puis reconstruit tout depuis la sauvegarde, le tout en une seule transaction : si elle échoue, la base reste dans son état précédent.

---

## 8. Restauration manuelle en ligne de commande

### Via l'API

```bash
# Linux ; sur macOS : ~/Library/Application\ Support/PieManager/.env
PORT=$(grep APP_PORT ~/.local/share/pie-manager/.env | cut -d= -f2)
curl -X POST "http://localhost:${PORT}/api/admin/restore" \
  -F "file=@$HOME/Downloads/pie-backup-2026-01-15.dump"
```

### Directement via pg_restore

```bash
# Copier le fichier dans le container backend (qui a pg_restore v19)
podman cp ~/Downloads/pie-backup-2026-01-15.dump \
  pie-manager_backend_1:/tmp/backup.dump

# Vider le schéma puis restaurer, en une seule transaction, comme l'endpoint
# /api/admin/restore : sans la remise à zéro, une table ajoutée après la date de la
# sauvegarde resterait orpheline ; sans la transaction unique, le worker peut écrire dans
# une base à moitié restaurée et faire échouer la restauration.
podman exec -e PGPASSWORD=pie_password pie-manager_backend_1 sh -c '
  { echo "DROP SCHEMA public CASCADE; CREATE SCHEMA public;"
    pg_restore --no-owner --no-privileges --file=- /tmp/backup.dump; } |
  psql -h postgres -U pie -d pie_db --single-transaction -v ON_ERROR_STOP=1 --quiet'
```

### Restauration sur une nouvelle machine

1. Installer PIE Manager sur la nouvelle machine (voir [INSTALLATION.md](INSTALLATION.md))
2. Attendre que les services démarrent
3. Restaurer la sauvegarde via l'interface ou l'API

---

## 9. Migration entre versions majeures de PostgreSQL

Une mise à jour de PIE Manager peut, occasionnellement, changer la version majeure de PostgreSQL (par exemple 18 → 19). PostgreSQL ne démarre pas sur des données écrites par une autre version majeure : c'est une règle de PostgreSQL lui-même, pas un bug.

**Sur Linux et macOS, l'installateur migre les données automatiquement**, en suivant la procédure officielle de PostgreSQL (sauvegarde avec le `pg_dump` de la nouvelle version, puis restauration) :

1. Il arrête PIE Manager et démarre l'ancienne et la nouvelle version de PostgreSQL côte à côte.
2. Il sauvegarde les données de l'ancienne version et garde ce fichier dans `~/.local/share/pie-manager/backups/` (`~/Library/Application Support/PieManager/backups/` sur macOS).
3. Il les restaure dans un **nouveau** volume, nommé d'après la nouvelle version (par exemple `pie-manager_postgres19_data`).
4. Il compare chaque table (nombre de lignes et empreinte du contenu) avant et après, et ne continue la mise à jour que si tout est identique.

L'ancien volume (par exemple `pie-manager_postgres_data` pour PostgreSQL 18) n'est jamais modifié ni supprimé. Faites quand même une sauvegarde `.dump` avant la mise à jour (section 3) : l'installateur vous le rappelle et attend que vous appuyiez sur Entrée.

**Sur Windows, l'app native migre ses données au premier lancement après la mise à jour**, selon la même procédure. L'écran de chargement affiche « Upgrading the local database to PostgreSQL 19 » sous l'étape « Checking database compatibility… » pendant l'opération (quelques secondes à quelques minutes selon la taille de la base) :

1. Elle démarre une dernière fois l'ancienne version de PostgreSQL, embarquée pour l'occasion, sur vos données.
2. Elle les sauvegarde avec le `pg_dump` de la nouvelle version, dans `%USERPROFILE%\PieManager\backups\`.
3. Elle les restaure dans une base neuve, construite à part (`pgdata-new`), et compare chaque table avant et après.
4. Seulement si tout est identique, elle met la nouvelle base en place : l'ancienne est renommée `%USERPROFILE%\PieManager\pgdata-pg18` et n'est jamais supprimée.

Si une étape échoue, l'app affiche l'erreur : vos données dans `pgdata` n'ont pas été modifiées, et la migration recommence au prochain lancement. Les journaux de la migration sont dans `%USERPROFILE%\PieManager\logs\pg-migration\`. Gardez quand même des sauvegardes `.dump` récentes (section 3) : le Microsoft Store installe les mises à jour de lui-même, sans vous demander.

### Si la migration échoue (Linux et macOS)

L'installateur affiche l'erreur et s'arrête **avant** d'installer la nouvelle version : la version déjà installée reste en place et redémarre avec `pie-manager start`, sur ses données d'origine. Relancer l'installateur reprend la migration depuis le début.

Si l'installateur indique que la migration ne peut pas être automatique, il affiche une procédure manuelle et ne modifie rien. Elle consiste à :

1. Télécharger une sauvegarde depuis la version installée (**Administration système → Télécharger une sauvegarde**, voir [Sauvegarde depuis l'interface](#3-sauvegarde-depuis-linterface)).
2. Arrêter PIE Manager, supprimer le volume indiqué, puis relancer l'installateur.
3. Restaurer la sauvegarde dans la nouvelle version (**Administration système → Restaurer une sauvegarde**, voir [Restauration depuis l'interface](#7-restauration-depuis-linterface)).

### Revenir à la version précédente

Relancez l'installateur de la version précédente : il réutilise l'ancien volume, resté intact. Les modifications faites depuis la migration n'y figurent pas.

### Supprimer l'ancien volume

Une fois la nouvelle version vérifiée, vous pouvez libérer l'espace disque de l'ancien volume. L'installateur affiche la commande à la fin de la migration, par exemple :

```bash
podman volume rm pie-manager_postgres_data
```

Après cette suppression, revenir à la version précédente n'est plus possible que par restauration d'une sauvegarde `.dump`.
