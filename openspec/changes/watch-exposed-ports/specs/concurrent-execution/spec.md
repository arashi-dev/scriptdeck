# Spec Delta

## MODIFIED Requirements

### Requirement: Execution status tracking
The system SHALL track and report the live execution status, start timestamp, duration, exit code, and live exposed listening endpoints of each script.

#### Scenario: Script process completes successfully
- **WHEN** a script finishes with exit code 0
- **THEN** its status transitions to success, final elapsed execution duration is recorded, and any tracked exposed endpoints are cleared

#### Scenario: Script process fails
- **WHEN** a script process exits with a non-zero code
- **THEN** its status transitions to failed with the reported exit code, and any tracked exposed endpoints are cleared

#### Scenario: Active script exposes listening ports
- **WHEN** a running or interaction-waiting script binds one or more listening sockets within its process tree
- **THEN** its tracked status includes the active endpoints and emits a status update when the endpoint set changes
