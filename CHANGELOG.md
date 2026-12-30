# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- GitHub Actions CI/CD workflow (`.github/workflows/ci-cd.yml`) to build, test, smoke-test the Docker image, and publish multi-arch (`linux/amd64`, `linux/arm64`) images to GHCR (`ghcr.io/cachamber/bedrock_monitor`) ([#1](https://github.com/cachamber/bedrock_monitor/pull/1)).
- Zero-dependency API smoke test suite (`test/smoke.test.js`) wired to `npm test`, covering `/api/health`, `/api/config`, `/api/events` validation and player/lifecycle events, `/api/player-data`, and serving the built frontend ([#1](https://github.com/cachamber/bedrock_monitor/pull/1)).
- `vite.config.mjs` to output production builds to `build/` and proxy `/api` and `/wallpapers` to `http://localhost:3001` during development.
- `"engines": { "node": ">=22" }` field in `package.json`.

### Changed
- Upgraded runtime and CI from Node.js 18 to Node.js 22 (`Dockerfile` base image `node:22-alpine` and `actions/setup-node` `node-version: '22'`).
- Switched `Dockerfile` dependency installation from `npm install` to `npm ci` for reproducible builds.
- Migrated frontend build tooling from deprecated `react-scripts@5.0.1` to Vite (`vite@^8.4.6` and `@vitejs/plugin-react@^6.4.0`), eliminating all npm deprecation warnings and cutting installed dependencies from 1,355 packages (42,655 files) to 140 packages (2,731 files):
  - Updated `start` and `build` scripts in `package.json` to `vite` and `vite build`.
  - Moved `public/index.html` to `index.html` with module script entry `/src/index.jsx`.
  - Renamed `src/App.js` to `src/App.jsx` and `src/index.js` to `src/index.jsx`.
  - Removed the CRA-specific `proxy` field from `package.json`.
  - Regenerated `package-lock.json`.
- Updated the CI Docker container smoke test to run the real `entrypoint.sh` with `UID=1001`/`GID=1001` and verify the built `/assets/*.js` bundle returns HTTP 200.

### Fixed
- Synced missing `express-rate-limit` and `helmet` entries in `package-lock.json` so `npm ci` succeeds ([#1](https://github.com/cachamber/bedrock_monitor/pull/1)).
- Resolved 22 npm deprecation warnings originating from `react-scripts@5.0.1`.

## [1.0.0] - 2025-07-14

### Added
- Initial Minecraft Server Event Monitor application (React frontend + Express backend) with MQTT and direct HTTP (`POST /api/events`) event ingestion.
- Persistent player data storage in `data/player-data.json`, health check endpoint (`GET /api/health`), config endpoint (`GET /api/config`), and rate limiting / security headers (`express-rate-limit`, `helmet`).
- Docker and `docker-compose.yml` deployment configuration with configurable `UID`/`GID` via `entrypoint.sh` and `su-exec`.
- Startup cache loading from saved player data and sortable columns in the All Players table.
