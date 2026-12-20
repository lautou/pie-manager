# PIE Manager

**Portefeuille Investissement Épargne** — Application de suivi de portefeuille d'investissement auto-hébergée.

PIE Manager permet de suivre plusieurs portefeuilles d'investissement depuis une interface web locale, sans dépendance à un service tiers. Toutes les données restent sur votre machine.

---

## Fonctionnalités

- **Multi-portefeuille** — suivi de plusieurs portefeuilles (foyers fiscaux séparés)
- **Positions et titres** — actions, ETF, devises, or, SICAV
- **Espèces multi-devises** — chaque compte détient ses espèces dans plusieurs devises (EUR, USD…), valorisées au cours du jour
- **Composition des ETF** — top 10 des avoirs et répartition sectorielle (clic sur un ticker)
- **Allocation réelle par pool** — recoupement des actions détenues en direct avec leur poids dans chaque ETF du pool, par secteur et par entreprise
- **Indicateurs macro** — croissance (actions/pétrole) et inflation (obligations/or) par zone géographique, zones entièrement configurables par l'utilisateur, écran indépendant du portefeuille
- **Performance des marchés** — classement Top 15 des pays dont la bourse a le plus progressé sur un an glissant, performance ajustée en EUR, univers de pays configurable
- **Dashboard** — vue synthétique de la valeur totale, répartition par compte et par pool
- **Plus-values (CUMP/WACOP)** — calcul automatique des plus-values latentes et réalisées
- **Rééquilibrage** — outil de rééquilibrage par rapport aux allocations cibles
- **Prix manuels** — saisie manuelle des prix pour les produits non cotés
- **Import Excel** — import en masse de transactions depuis un modèle Excel téléchargeable, avec prévisualisation, détection de doublons et validation avant import
- **Synchronisation Yahoo Finance** — mise à jour des cours toutes les 15 minutes
- **Snapshots journaliers** — historique de valorisation (jours ouvrés)
- **Sauvegarde et restauration** — depuis l'interface d'administration
- **Interface en français, en anglais ou en espagnol** — sélecteur FR/EN/ES dans le bandeau, choix mémorisé ; nombres et dates au format de la langue choisie

---

## Prérequis

| Élément | Détail |
|---------|--------|
| Linux | Fedora, Ubuntu ou toute distribution compatible Podman |
| Windows | Windows 11 64-bit — installation via le [Microsoft Store](https://apps.microsoft.com/detail/9PM8GPSMJG0N), aucun prérequis manuel |
| macOS | Apple Silicon (arm64), macOS 14 Sonoma ou ultérieur (Podman installé automatiquement) |

---

## Installation rapide

### Linux (x86_64)

```bash
# Avec curl (recommandé — disponible sur toutes les distributions)
curl -LO https://github.com/lautou/pie-manager/releases/latest/download/pie-manager-linux-amd64
chmod +x pie-manager-linux-amd64
./pie-manager-linux-amd64 install
```

```bash
# Avec wget
wget https://github.com/lautou/pie-manager/releases/latest/download/pie-manager-linux-amd64
chmod +x pie-manager-linux-amd64
./pie-manager-linux-amd64 install
```

```bash
# Avec GitHub CLI (si gh est installé)
gh release download v1.0.0 --repo lautou/pie-manager \
  --pattern 'pie-manager-linux-amd64' --dir ~/Downloads/ --clobber
chmod +x ~/Downloads/pie-manager-linux-amd64
~/Downloads/pie-manager-linux-amd64 install
```

Après l'installation, l'application est accessible via l'icône GNOME ou :
```bash
pie-manager start
```

### Windows 11 (x86_64)

Installer [PIE Manager depuis le Microsoft Store](https://apps.microsoft.com/detail/9PM8GPSMJG0N) — un clic sur **Obtenir**, aucune configuration manuelle.

Aucun prérequis : contrairement à l'ancien installateur, l'app Store embarque directement son propre backend Python et sa propre base PostgreSQL — pas de WSL2, pas de Podman, pas de containers à télécharger.

Après l'installation, utiliser l'icône **PIE Manager** dans le menu Démarrer. Les mises à jour sont automatiques via le Microsoft Store.

Pour le guide détaillé : [docs/INSTALLATION.md](docs/INSTALLATION.md).

### macOS (Apple Silicon)

```bash
curl -LO https://github.com/lautou/pie-manager/releases/latest/download/pie-manager-darwin-arm64
chmod +x pie-manager-darwin-arm64
xattr -d com.apple.quarantine pie-manager-darwin-arm64
./pie-manager-darwin-arm64 install
```

L'étape `xattr` est nécessaire une seule fois : le binaire n'est pas signé (voir "Sécurité et
signature de code" ci-dessous), et macOS Gatekeeper refuse sinon de l'exécuter en affichant
« impossible d'ouvrir » ou « fichier endommagé ».

L'installateur gère tout automatiquement : téléchargement et installation de Podman (paquet
officiel `.pkg`, mot de passe administrateur demandé une fois), configuration de la machine
Podman (VM légère via l'Hypervisor Framework d'Apple, aucun redémarrage requis), démarrage des
services. Après l'installation, lancer via **PIE Manager** dans `~/Applications` ou :
```bash
pie-manager start
```

Uniquement Apple Silicon (arm64) — les Mac Intel ne sont pas supportés (Apple abandonne
lui-même le support Intel dès macOS 27, prévu fin 2026).

---

## Mise à jour

Même commande que l'installation initiale. L'installateur détecte la version existante et propose de faire une sauvegarde avant de mettre à jour.

```bash
~/Downloads/pie-manager-linux-amd64 install
```

---

## Désinstallation

```bash
# Arrêter et supprimer les containers
podman compose -f ~/.local/share/pie-manager/compose-prod.yaml down --volumes

# Supprimer les fichiers installés
rm -rf ~/.local/share/pie-manager
rm -f ~/.local/bin/pie-manager
rm -f ~/.local/share/applications/pie-manager.desktop
rm -f ~/.local/share/icons/hicolor/scalable/apps/pie-manager.svg
rm -f ~/.local/share/icons/hicolor/64x64/apps/pie-manager.png
rm -rf ~/.config/pie-manager
```

macOS :
```bash
# Arrêter et supprimer les containers
podman compose -f ~/Library/Application\ Support/PieManager/compose-prod.yaml down --volumes

# Supprimer les fichiers installés
rm -rf ~/Library/Application\ Support/PieManager
rm -f ~/.local/bin/pie-manager
rm -rf ~/Applications/PIE\ Manager.app
launchctl unload ~/Library/LaunchAgents/com.pie-manager.podman-start.plist
rm -f ~/Library/LaunchAgents/com.pie-manager.podman-start.plist
```

---

## Stack technique

| Couche | Technologie |
|--------|-------------|
| Frontend | React 19 + TypeScript + PatternFly 6 |
| Backend | Python FastAPI + SQLAlchemy 2.0 async + PgQueuer |
| Base de données | PostgreSQL 19 |
| Déploiement | Podman Compose + HAProxy |
| Installateur | Go (binaire statique, aucun prérequis) |

---

## Architecture

En production, un seul port est exposé, sur `127.0.0.1` uniquement (14943 par défaut, détection automatique si occupé ; voir `APP_BIND` dans `docs/INSTALLATION.md`). HAProxy sert de point d'entrée unique et route les requêtes vers le frontend et le backend. Les containers backend et frontend n'ont pas de port exposé directement.

```
Navigateur / Fenêtre native
        │
        ▼
   haproxy :14943
   ├── /api/* → backend :8000 (FastAPI)
   └── /*     → frontend (Vite dev server)
```

Les images sont versionnées et publiées sur Quay.io (`quay.io/ltourreau/pie-manager-*`).

---

## Développement

```bash
# Démarrer tous les services en mode développement (le backend applique les migrations au démarrage)
podman-compose up -d

# Reconstruire l'image backend après une modification et recréer les conteneurs qui l'utilisent
# (sans --force-recreate, les conteneurs restent sur l'ancienne image)
podman-compose up -d --build --force-recreate backend pgq-worker

# Accéder à la base de données de développement
podman exec pie-manager-dev_postgres_1 psql -U pie -d pie_db
```

Frontend accessible sur `http://localhost:5173`, backend sur `http://localhost:8000`.

---

## Sauvegarde

L'interface d'administration (Administration système → Télécharger une sauvegarde) permet de télécharger une sauvegarde complète de la base de données au format `.dump`.

Guide détaillé : [docs/SAUVEGARDE.md](docs/SAUVEGARDE.md).

---

---

## Sécurité et signature de code

**Windows (Microsoft Store) :** l'app distribuée via le Store est signée et certifiée par
Microsoft dans le cadre du processus de publication — aucun avertissement SmartScreen, aucune
étape de contournement nécessaire (l'ancien installateur WSL2/Podman a été retiré). Une
alternative existe pour installer directement depuis une release GitHub sans passer par le
Store — dans ce cas le package `.msix` est signé par un certificat auto-signé, pas par
Microsoft, et nécessite une étape manuelle de mise en confiance : voir
[docs/INSTALLATION.md](docs/INSTALLATION.md#alternative--installation-manuelle-depuis-github-sideload).

Le binaire macOS n'est ni signé ni notarié — cela nécessiterait un compte Apple Developer
Program payant (99$/an), qui n'est pas utilisé pour ce projet. macOS Gatekeeper bloquera donc
le premier lancement ; la commande `xattr -d com.apple.quarantine` (voir la section
Installation ci-dessus) est le contournement documenté et sûr, à exécuter une seule fois.

Le code source est public et consultable dans son intégralité — vous pouvez vérifier ce qui
est exécuté sur votre machine avant de l'installer.

---

## Licence

[AGPL-3.0-or-later](LICENSE) — Copyright © 2025-2026 Laurent Tourreau.
