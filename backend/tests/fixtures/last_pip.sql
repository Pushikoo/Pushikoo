-- sqlite3.iterdump() after running last-pip's SQLite Alembic migrations to head.
-- Keep the empty schema here so shallow CI checkouts need neither git tags nor v0 dependencies.
BEGIN TRANSACTION;
CREATE TABLE adapterinstance (
    id CHAR(32) NOT NULL,
    adapter_name VARCHAR NOT NULL,
    identifier VARCHAR NOT NULL,
    PRIMARY KEY (id),
    CONSTRAINT uix_adapter_identifier UNIQUE (adapter_name, identifier)
);
CREATE TABLE alembic_version (
    version_num VARCHAR(32) NOT NULL,
    CONSTRAINT alembic_version_pkc PRIMARY KEY (version_num)
);
INSERT INTO "alembic_version" VALUES('0601f5b3f633');
CREATE TABLE config (
    "key" VARCHAR NOT NULL,
    value JSON,
    PRIMARY KEY ("key")
);
CREATE TABLE "file" (
    id CHAR(32) NOT NULL,
    filename VARCHAR NOT NULL,
    expire_at DATETIME,
    PRIMARY KEY (id)
);
CREATE TABLE "flow" (
    id CHAR(32) NOT NULL,
    nodes TEXT,
    name VARCHAR NOT NULL,
    PRIMARY KEY (id)
);
CREATE TABLE "flowcron" (
    id CHAR(32) NOT NULL,
    flow_id CHAR(32) NOT NULL,
    cron VARCHAR NOT NULL,
    enabled BOOLEAN NOT NULL,
    PRIMARY KEY (id),
    CONSTRAINT uix_flow_cron UNIQUE (flow_id, cron),
    FOREIGN KEY(flow_id) REFERENCES flow (id)
);
CREATE TABLE "flowinstance" (
    id CHAR(32) NOT NULL,
    flow_id CHAR(32),
    status VARCHAR NOT NULL,
    created_at DATETIME,
    nodes TEXT NOT NULL,
    cursor INTEGER NOT NULL,
    kind VARCHAR NOT NULL,
    parent_instance_id CHAR(32),
    PRIMARY KEY (id),
    CONSTRAINT fk_flowinstance_parent FOREIGN KEY(parent_instance_id) REFERENCES flowinstance (id),
    FOREIGN KEY(flow_id) REFERENCES flow (id)
);
CREATE TABLE "flowitem" (
    id CHAR(32) NOT NULL,
    flow_instance_id CHAR(32) NOT NULL,
    message_id CHAR(32),
    content JSON NOT NULL,
    cursor INTEGER NOT NULL,
    status VARCHAR NOT NULL,
    last_error VARCHAR,
    created_at DATETIME NOT NULL,
    updated_at DATETIME NOT NULL,
    retried_by CHAR(32),
    PRIMARY KEY (id),
    CONSTRAINT fk_flowitem_retried_by FOREIGN KEY(retried_by) REFERENCES flowitem (id),
    FOREIGN KEY(message_id) REFERENCES message (id),
    FOREIGN KEY(flow_instance_id) REFERENCES flowinstance (id)
);
CREATE TABLE flowmessage (
    id CHAR(32) NOT NULL,
    flow_id CHAR(32) NOT NULL,
    message_id CHAR(32) NOT NULL,
    created_at DATETIME NOT NULL,
    PRIMARY KEY (id),
    FOREIGN KEY(flow_id) REFERENCES flow (id),
    FOREIGN KEY(message_id) REFERENCES message (id),
    CONSTRAINT uix_flow_message UNIQUE (flow_id, message_id)
);
CREATE TABLE flownodeexecution (
    id CHAR(32) NOT NULL,
    flow_instance_id CHAR(32) NOT NULL,
    adapter_instance_id CHAR(32) NOT NULL,
    node_index INTEGER NOT NULL,
    status VARCHAR NOT NULL,
    started_at DATETIME,
    finished_at DATETIME,
    message VARCHAR,
    error_message VARCHAR,
    items_in INTEGER NOT NULL,
    items_out INTEGER NOT NULL,
    PRIMARY KEY (id),
    FOREIGN KEY(flow_instance_id) REFERENCES flowinstance (id)
);
CREATE TABLE message (
    id CHAR(32) NOT NULL,
    message_identifier VARCHAR NOT NULL,
    getter_name VARCHAR NOT NULL,
    ts FLOAT NOT NULL,
    content JSON,
    PRIMARY KEY (id),
    CONSTRAINT uix_message_identifier_getter UNIQUE (message_identifier, getter_name)
);
CREATE TABLE "pipindex" (
    url VARCHAR NOT NULL,
    PRIMARY KEY (url),
    CONSTRAINT uix_pip_index UNIQUE (url)
);
CREATE TABLE warning (
    id CHAR(32) NOT NULL,
    content JSON NOT NULL,
    created_at DATETIME NOT NULL,
    PRIMARY KEY (id)
);
CREATE TABLE warningdelivery (
    id CHAR(32) NOT NULL,
    warning_id CHAR(32) NOT NULL,
    adapter_instance_id CHAR(32) NOT NULL,
    status VARCHAR NOT NULL,
    attempts INTEGER NOT NULL,
    next_attempt_at DATETIME NOT NULL,
    last_error VARCHAR,
    sent_at DATETIME,
    created_at DATETIME NOT NULL,
    updated_at DATETIME NOT NULL,
    PRIMARY KEY (id),
    FOREIGN KEY(adapter_instance_id) REFERENCES adapterinstance (id),
    FOREIGN KEY(warning_id) REFERENCES warning (id)
);
CREATE TABLE "warningrecipient" (
    id CHAR(32) NOT NULL,
    adapter_instance_id CHAR(32) NOT NULL,
    created_at DATETIME,
    PRIMARY KEY (id),
    CONSTRAINT uix_warning_recipient UNIQUE (adapter_instance_id),
    FOREIGN KEY(adapter_instance_id) REFERENCES adapterinstance (id)
);
CREATE INDEX ix_warningdelivery_status_next_attempt_at ON warningdelivery (status, next_attempt_at);
COMMIT;
