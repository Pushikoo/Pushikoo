"""A last-pip SQLite export shaped like the production inventory, with synthetic values."""

import json
import sqlite3
from contextlib import closing
from pathlib import Path
from uuid import UUID, uuid4

import pytest

WEIBO = "pushikoo-weibo-getter"
DING = "pushikoo-pusher-dingtalk"
BOT = "pushikoo-pusher-onebot"
SMS = "pushikoo-evative7cloud-aliyunsms-alert"
GH = "pushikoo-getter-gh"
EMAIL = "pushikoo-pusher-email"
ARK = WEIBO + ".ArkNGroup"
RE = "pushikoo-processer-re.common"
AMIYA = BOT + ".AmiyaToLangwo"
FLOWS = {
    "官号": ["pushikoo-getter-arkann.1", "pushikoo-getter-endfieldann.1", ARK, RE, AMIYA],
    "每个小时": [GH + ".ArknightsGameData", "pushikoo-getter-ncm.塞壬唱片", RE, AMIYA],
}
CRONS = [
    ("官号", "59 */5 7-22 * * *", True),
    ("官号", "0,30 23,0-6 * * *", False),
    ("每个小时", "0 * * * *", True),
]
RECIPIENTS = [DING + ".cloud", EMAIL + ".emergency", SMS + ".emergency"]
ORPHANS = [
    "pushikoo-getter-skland.0786",
    "pushikoo-adapter-testpusher.1",
    "pushikoo-adapter-testprocesser.1",
    BOT + ".amiya",
    "pushikoo-getter-ncm.yoasobi",
    GH + ".Github",
    WEIBO + ".arknights",
]
PLUGINS = {
    GH: {"auth": {"default": "private-auth"}},
    DING: {
        "oss": {"access_key": "private-id", "secret_key": "private-key", "bucket": "private-bucket"}
    },
    BOT: {"bots": {"amiya": {"url": "http://private-bot", "token": "private-token"}}},
    EMAIL: {"accounts": {"default": {"password": "private-password"}}},
    SMS: {
        "accounts": {"default": {"access_key_id": "private-id", "access_key_secret": "private-sms"}}
    },
}
ACTIVE = {
    ARK: {
        "get_gif": True,
        "api_config": {"type": "mygroups", "gid": "private-group"},
        "remove_prefix": ["private-prefix"],
    },
    RE: {"rules": [{"find": "private-rule", "process": {"type": "terminate"}}]},
    AMIYA: {"bot": "amiya", "contact": {"id": "12345", "private": False}},
    GH + ".ArknightsGameData": {"repo": "private-repo", "auth": "default"},
    "pushikoo-getter-ncm.塞壬唱片": {"artist_id": "private-artist"},
    DING + ".cloud": {"webhook_url": "https://private-webhook", "secret": "private-signature"},
    EMAIL + ".emergency": {"to": ["private-recipient@example.test"]},
    SMS + ".emergency": {"phone_number": "07000000000"},
}
SYSTEM = {
    "network": {
        "proxies": {
            "http": "http://private-proxy",
            "https": "https://private-proxy",
            "no_proxy": "private-local",
        }
    },
    "policy": {
        "article_max_ageday": 42,
        "attempt": {"getter_timeline": [2, 4], "getter_detail": 6, "getter_details": 8},
        "refresh_when_start": True,
        "flow_run_timeout_seconds": 360,
        "warning_retry_max_hours": 48,
        "skip_first": False,
        "perf_merged_details": True,
    },
}
STATE = Path(".playwright/weibo_storage_state.json")


class Export:
    def __init__(self, tmp):
        self.sqlite = tmp / "old #1.db"
        self.storage = tmp / "storage"
        self.volumes = tmp / "volumes"
        self.source = self.storage / WEIBO / STATE
        self.dest = self.volumes / WEIBO / "plugin" / STATE
        self.source.parent.mkdir(parents=True)
        self.source.write_bytes(b'{"cookies":[{"value":"private-cookie"}]}')
        pics = self.storage / WEIBO / "pics"
        pics.mkdir()
        (pics / "cache.jpg").write_bytes(b"ignored")
        self.flows = {name: uuid4() for name in FLOWS}
        self.ids: dict[str, UUID] = {key: uuid4() for chain in FLOWS.values() for key in chain}
        self.ids.update({key: uuid4() for key in RECIPIENTS})

    def populate(self, db):
        schema = Path(__file__).with_name("fixtures") / "last_pip.sql"
        db.executescript(schema.read_text(encoding="utf-8"))
        db.execute("PRAGMA foreign_keys = ON")
        idle = {
            WEIBO + f".idle{i}": {"uid": str(i), "repost": True, "remove_prefix": []}
            for i in range(17)
        }
        idle[BOT + ".AmiyaToEvATive7"] = {"bot": "private-unused"}
        for key, uid in (self.ids | {key: uuid4() for key in idle}).items():
            db.execute("INSERT INTO adapterinstance VALUES (?,?,?)", (uid.hex, *key.split(".", 1)))
        configs = {"system": SYSTEM, **PLUGINS, **ACTIVE, **idle}
        configs.update({key: {"token": "private-orphan"} for key in ORPHANS})
        db.executemany(
            "INSERT INTO config VALUES (?,?)",
            [(key, json.dumps(value)) for key, value in configs.items()],
        )
        for name, chain in FLOWS.items():
            nodes = json.dumps([str(self.ids[key]) for key in chain])
            db.execute("INSERT INTO flow VALUES (?,?,?)", (self.flows[name].hex, nodes, name))
        for name, cron, enabled in CRONS:
            db.execute(
                "INSERT INTO flowcron VALUES (?,?,?,?)",
                (uuid4().hex, self.flows[name].hex, cron, enabled),
            )
        for key in RECIPIENTS:
            db.execute(
                "INSERT INTO warningrecipient VALUES (?,?,NULL)", (uuid4().hex, self.ids[key].hex)
            )
        # Include every excluded table. None of the payloads should be loaded.
        msg, run, warning = (uuid4().hex for _ in range(3))
        flow = self.flows["官号"].hex
        db.execute("INSERT INTO message VALUES (?, 'private-post', ?, 1, '{}')", (msg, WEIBO))
        db.execute(
            "INSERT INTO flowmessage VALUES (?,?,?,CURRENT_TIMESTAMP)", (uuid4().hex, flow, msg)
        )
        db.execute("INSERT INTO file VALUES (?, 'private-file', NULL)", (uuid4().hex,))
        db.execute(
            "INSERT INTO flowinstance VALUES (?,?,'done',NULL,'[]',0,'normal',NULL)", (run, flow)
        )
        db.execute(
            "INSERT INTO flownodeexecution VALUES (?,?,?,0,'done',NULL,NULL,NULL,NULL,0,1)",
            (uuid4().hex, run, self.ids[ARK].hex),
        )
        db.execute(
            "INSERT INTO flowitem VALUES (?,?,?,'{}',0,'done',NULL,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,NULL)",
            (uuid4().hex, run, msg),
        )
        db.execute("INSERT INTO warning VALUES (?,'{}',CURRENT_TIMESTAMP)", (warning,))
        db.execute(
            "INSERT INTO warningdelivery VALUES (?,?,?,'sent',1,CURRENT_TIMESTAMP,NULL,NULL,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",
            (uuid4().hex, warning, self.ids[RECIPIENTS[0]].hex),
        )
        db.execute("INSERT INTO pipindex VALUES ('https://private-index')")


@pytest.fixture
def export(tmp_path):
    source = Export(tmp_path)
    with closing(sqlite3.connect(source.sqlite)) as db, db:
        source.populate(db)
    return source
