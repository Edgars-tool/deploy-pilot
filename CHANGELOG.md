# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.1.0] - 2026-06-19

### Added
- YAML frontmatter (`name`, `description`, `version`, `platforms`, `metadata.hermes.tags`) to comply with Hermes SKILL.md spec
- Snapshot rotation: keep latest 5 snapshots automatically (`BACKUP_KEEP` env var)
- `print_systemd_manual_steps()` for graceful degradation when sudo unavailable or non-Linux host
- `recommended_mode` priority table in detect step
- `experimental/nodejs/` parking lot for the Node.js prototype implementation

### Changed
- Restructured to **Compose-first**: main path is `detect → compose → healthcheck → rollback`
- PM2 / systemd downgraded to "advanced modes" (require explicit positional mode, e.g. `deploy pm2` / `deploy systemd`)
- Trimmed from 593 → ~520 lines by removing duplicated examples
- Health check now combines HTTP probe + mode-specific status check
- `cleanup_old_backups()` uses `BACKUP_KEEP` (default 5) instead of unbounded growth

### Fixed
- `[[ -f "*.service" ]]` glob bug — globs don't expand inside `[[ ]]`. Replaced with `ls *.service 2>/dev/null | grep -q .`
- systemd deploy no longer hard-fails when sudo unavailable; prints manual steps instead

## [1.0.0] - 2026-06-18

### Added
- Initial release with Docker, PM2, systemd deployment modes
- Environment detection (Docker / PM2 / systemd availability + project type inference)
- Config generators for Dockerfile, docker-compose.yml, ecosystem.config.js, *.service
- Health check (HTTP + mode-specific: container / pm2 process / systemd active)
- Rollback mechanism with backup-before-deploy strategy

[1.1.0]: https://github.com/Edgars-tool/deploy-pilot/releases/tag/v1.1.0
[1.0.0]: https://github.com/Edgars-tool/deploy-pilot/releases/tag/v1.0.0
