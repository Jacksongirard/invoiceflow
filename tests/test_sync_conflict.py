#!/usr/bin/env python3
"""Stale-save rejection, backups, retention, and outside-edit survival for /api/data."""

from __future__ import annotations

import json
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

import server  # noqa: E402


def sample(payments=None):
    return {
        "app": "invoiceflow",
        "version": 5,
        "invoices": [{"id": "inv1", "number": "INV-1"}],
        "clients": [],
        "distributions": {
            "months": [
                {
                    "month": "2026-12",
                    "payments": {
                        "gi": list(payments or []),
                        "sei": [],
                    },
                }
            ]
        },
    }


BOT_PAYMENTS = [
    {"date": "2026-12-29", "amount": 1500, "note": "bot 1"},
    {"date": "2026-12-29", "amount": 2200, "note": "bot 2"},
]


class HelperTests(unittest.TestCase):
    def test_etag_changes_when_bytes_change(self):
        a = server.compute_etag(b'{"x":1}\n')
        b = server.compute_etag(b'{"x":2}\n')
        self.assertNotEqual(a, b)
        self.assertEqual(len(a), 64)

    def test_normalize_etag_strips_quotes(self):
        h = "abc123"
        self.assertEqual(server.normalize_etag(f'"{h}"'), h)
        self.assertEqual(server.normalize_etag(f'W/"{h}"'), h)
        self.assertEqual(server.normalize_etag(h), h)
        self.assertEqual(server.normalize_etag(""), "")

    def test_is_empty_data(self):
        self.assertTrue(server.is_empty_data(None))
        self.assertTrue(server.is_empty_data({}))
        self.assertTrue(server.is_empty_data({"app": "invoiceflow", "version": 5, "updatedAt": "x"}))
        self.assertTrue(server.is_empty_data({"invoices": [], "clients": []}))
        self.assertFalse(server.is_empty_data({"invoices": [{"id": "1"}]}))
        self.assertFalse(server.is_empty_data({"distributions": {"months": [{"month": "2026-12"}]}}))

    def test_extract_put_data_wrapped_and_raw(self):
        inner = sample()
        self.assertEqual(server.extract_put_data({"data": inner, "expectedEtag": "abc"}), inner)
        self.assertEqual(server.extract_put_data(inner), inner)

    def test_backup_skipped_for_empty_placeholder(self):
        with tempfile.TemporaryDirectory() as td:
            path = Path(td) / "invoiceflow-data.json"
            path.write_text("{}\n", encoding="utf-8")
            self.assertIsNone(server.make_backup(path, keep=5))
            self.assertFalse(server.backup_dir_for(path).exists())

    def test_backup_created_and_retention_keeps_last_n(self):
        with tempfile.TemporaryDirectory() as td:
            path = Path(td) / "invoiceflow-data.json"
            path.write_text(json.dumps({"invoices": [{"id": "a"}]}) + "\n", encoding="utf-8")
            first = server.make_backup(path, keep=3)
            self.assertIsNotNone(first)
            self.assertTrue(first.exists())
            self.assertIn("invoiceflow-backups", str(first))
            for i in range(5):
                path.write_text(json.dumps({"invoices": [{"id": str(i)}]}) + "\n", encoding="utf-8")
                time.sleep(0.05)
                server.make_backup(path, keep=3)
            files = list(server.backup_dir_for(path).glob("*.json"))
            self.assertEqual(len(files), 3)


class HttpSyncTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.folder = Path(self.tmp.name)
        self.data_file = self.folder / "invoiceflow-data.json"
        self.data_file.write_text("{}\n", encoding="utf-8")
        server.DATA_FILE = self.data_file
        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
        self.port = self.httpd.server_address[1]
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()
        self.base = f"http://127.0.0.1:{self.port}"

    def tearDown(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        self.tmp.cleanup()

    def get(self):
        req = urllib.request.Request(self.base + "/api/data")
        with urllib.request.urlopen(req) as resp:
            body = json.loads(resp.read().decode("utf-8"))
            return resp.status, body

    def put(self, payload, etag=None):
        raw = json.dumps(payload).encode("utf-8")
        headers = {"Content-Type": "application/json"}
        if etag:
            headers["If-Match"] = etag
        req = urllib.request.Request(
            self.base + "/api/data", data=raw, headers=headers, method="PUT"
        )
        try:
            with urllib.request.urlopen(req) as resp:
                return resp.status, json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read().decode("utf-8"))

    def read_file(self):
        return json.loads(self.data_file.read_text(encoding="utf-8"))

    def test_normal_save_and_backup(self):
        status, body = self.get()
        self.assertEqual(status, 200)
        self.assertTrue(body["ok"])
        etag0 = body["etag"]
        self.assertTrue(etag0)

        status, body = self.put({"data": sample(), "expectedEtag": etag0}, etag=etag0)
        self.assertEqual(status, 200, body)
        self.assertTrue(body["ok"])
        etag1 = body["etag"]
        self.assertNotEqual(etag1, etag0)
        stored = self.read_file()
        self.assertEqual(stored["invoices"][0]["id"], "inv1")

        # Second save of different content creates a backup of the first real file.
        status, body = self.put(
            {"data": sample([{"date": "2026-12-01", "amount": 10, "note": "user"}]), "expectedEtag": etag1},
            etag=etag1,
        )
        self.assertEqual(status, 200, body)
        backups = list((self.folder / "invoiceflow-backups").glob("*.json"))
        self.assertGreaterEqual(len(backups), 1)
        restored = json.loads(backups[0].read_text(encoding="utf-8"))
        self.assertEqual(restored["invoices"][0]["id"], "inv1")

    def test_stale_save_rejected_outside_edits_kept(self):
        _status, body = self.get()
        etag0 = body["etag"]
        status, body = self.put({"data": sample(), "expectedEtag": etag0}, etag=etag0)
        self.assertEqual(status, 200, body)
        etag1 = body["etag"]

        # Outside tool (bot) edits the JSON file directly — no PUT, no rev bump.
        on_disk = self.read_file()
        on_disk["distributions"]["months"][0]["payments"]["gi"] = BOT_PAYMENTS
        self.data_file.write_text(json.dumps(on_disk, indent=2) + "\n", encoding="utf-8")

        # Stale tab still holds the pre-bot copy and the old etag.
        stale = sample()  # no bot payments
        status, body = self.put({"data": stale, "expectedEtag": etag1}, etag=etag1)
        self.assertEqual(status, 409, body)
        self.assertTrue(body.get("conflict"))
        kept = self.read_file()
        gi = kept["distributions"]["months"][0]["payments"]["gi"]
        self.assertEqual(len(gi), 2)
        self.assertEqual(gi[0]["note"], "bot 1")
        self.assertEqual(gi[1]["note"], "bot 2")
        # 409 body includes the newer file so the client can reload.
        self.assertEqual(len(body["data"]["distributions"]["months"][0]["payments"]["gi"]), 2)

        # Saving with the new etag still works.
        fresh = body["data"]
        fresh["invoices"].append({"id": "inv2", "number": "INV-2"})
        status, body = self.put({"data": fresh, "expectedEtag": body["etag"]}, etag=body["etag"])
        self.assertEqual(status, 200, body)
        kept = self.read_file()
        self.assertEqual(len(kept["invoices"]), 2)
        self.assertEqual(len(kept["distributions"]["months"][0]["payments"]["gi"]), 2)

    def test_put_without_if_match_rejected_when_file_has_data(self):
        _status, body = self.get()
        status, body = self.put({"data": sample(), "expectedEtag": body["etag"]}, etag=body["etag"])
        self.assertEqual(status, 200, body)

        status, body = self.put(sample())  # no If-Match, no expectedEtag
        self.assertEqual(status, 409, body)
        self.assertEqual(self.read_file()["invoices"][0]["id"], "inv1")

    def test_empty_file_allows_first_save_without_match(self):
        status, body = self.put({"data": sample()})
        self.assertEqual(status, 200, body)
        self.assertEqual(self.read_file()["invoices"][0]["id"], "inv1")


if __name__ == "__main__":
    unittest.main(verbosity=2)
