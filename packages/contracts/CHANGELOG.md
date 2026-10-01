# @tatva/contracts changelog

Records every contract change with date and reason (08 §1.18).

## 0.1.0 (1 October 2026, P1 Foundation)

- Error envelope and the complete ErrorCode catalogue (08 §1.8, §1.9).
- `GET /health`, `GET /health/ready` (operational, not in the member contract).
- `GET /app/status` with `maintenance` and `server_time` (08 §2.3). The native version fields
  (`min_supported_version`, `latest_version`, MVP-D-118) are added in P3 with force update.
- `settings.maintenance` value schema (08 §1.15).
