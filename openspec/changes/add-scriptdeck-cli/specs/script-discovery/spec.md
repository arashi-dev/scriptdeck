# Spec Delta

## ADDED Requirements

### Requirement: Cargo project script discovery
The system SHALL locate and parse `Cargo.toml` in the current active workspace directory to discover standard Rust targets and configured cargo aliases.

#### Scenario: Cargo.toml exists in workspace
- **WHEN** `Cargo.toml` is present in the workspace
- **THEN** standard cargo commands (`run`, `test`, `build`, `check`) and aliases declared under `.cargo/config.toml` are registered as discoverable scripts

### Requirement: Python project script discovery
The system SHALL locate and parse Python configuration files (`pyproject.toml`, `requirements.txt`) to discover runnable project tasks and scripts.

#### Scenario: pyproject.toml exists in workspace
- **WHEN** `pyproject.toml` is present in the workspace
- **THEN** project scripts declared under `[project.scripts]`, `[tool.poetry.scripts]`, or standard task runners (`uv run`) are registered as discoverable scripts

### Requirement: Multi-ecosystem script provider registry
The system SHALL aggregate scripts discovered across all supported ecosystem providers into a unified project script list.

#### Scenario: Hybrid project with multiple manifests
- **WHEN** a workspace contains both `package.json` and `Cargo.toml`
- **THEN** scripts from both providers are returned with their respective runners identified
