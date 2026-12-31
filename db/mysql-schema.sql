CREATE TABLE IF NOT EXISTS workspaces (
  id CHAR(36) NOT NULL,
  name VARCHAR(255) NOT NULL,
  root_path VARCHAR(1024) NOT NULL,
  created_at DATETIME(3) NOT NULL,
  updated_at DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  KEY idx_workspaces_updated (updated_at),
  KEY idx_workspaces_root (root_path(191))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS sessions (
  id CHAR(36) NOT NULL,
  title VARCHAR(255) NOT NULL,
  workspace_root VARCHAR(1024) NOT NULL,
  workspace_id CHAR(36) NULL,
  default_model VARCHAR(128) NOT NULL,
  created_at DATETIME(3) NOT NULL,
  updated_at DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  KEY idx_sessions_workspace (workspace_id, updated_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS session_preferences (
  session_id CHAR(36) NOT NULL PRIMARY KEY,
  custom_title VARCHAR(255) NULL,
  pinned BOOLEAN NOT NULL DEFAULT FALSE,
  archived BOOLEAN NOT NULL DEFAULT FALSE,
  CONSTRAINT fk_preferences_session FOREIGN KEY (session_id) REFERENCES sessions (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS events (
  id CHAR(36) NOT NULL,
  session_id CHAR(36) NOT NULL,
  run_id CHAR(36) NULL,
  seq BIGINT UNSIGNED NOT NULL,
  schema_version INT NOT NULL DEFAULT 1,
  type VARCHAR(64) NOT NULL,
  payload JSON NOT NULL,
  created_at DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_events_session_seq (session_id, seq),
  KEY idx_events_session_created (session_id, created_at),
  CONSTRAINT fk_events_session FOREIGN KEY (session_id) REFERENCES sessions (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS messages (
  id CHAR(36) NOT NULL,
  session_id CHAR(36) NOT NULL,
  run_id CHAR(36) NULL,
  seq BIGINT UNSIGNED NOT NULL,
  role VARCHAR(16) NOT NULL,
  content JSON NOT NULL,
  meta JSON NULL,
  created_at DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_messages_session_seq (session_id, seq),
  KEY idx_messages_session_created (session_id, created_at),
  CONSTRAINT fk_messages_session FOREIGN KEY (session_id) REFERENCES sessions (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
