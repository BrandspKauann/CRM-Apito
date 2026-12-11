import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import connection_watch as watch


class CentralWatchTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.state = Path(folder.name) / "state.json"
        self.live = "open"
        self.clock = 1000
        self.calls = []
        self.connect_reply = {}
        self.metadata = (True, 401, 100, True)
        for mock in (patch.object(watch, "STATE", self.state),
                     patch.object(watch, "request", side_effect=self.service),
                     patch.object(watch, "metadata", side_effect=lambda: self.metadata),
                     patch.object(watch.time, "time", side_effect=lambda: self.clock)):
            mock.start()
            self.addCleanup(mock.stop)

    def service(self, endpoint):
        self.calls.append(endpoint)
        if endpoint == "connectionState":
            return {"instance": {"instanceName": watch.INSTANCE, "state": self.live}}
        self.assertEqual(endpoint, "connect")
        return self.connect_reply

    def step(self, live):
        self.live = live
        self.clock += 60
        watch.tick()
        return json.loads(self.state.read_text())

    def test_saved_connection_and_provider_request_for_pairing(self):
        self.assertGreater(self.step("open")["last_open"], 0)
        self.connect_reply = {"qrcode": {"code": "fixture"}}
        for _ in range(6):
            state = self.step("close")
        self.assertEqual(self.calls.count("connect"), 1)
        self.assertTrue(state["pairing_required"])
        for _ in range(12):
            self.step("close")
        self.assertEqual(self.calls.count("connect"), 1)
        self.assertFalse(self.step("open")["pairing_required"])

    def test_online_and_native_reconnect_are_left_alone(self):
        for live in ("open", "connecting", "connecting", "open"):
            self.step(live)
        self.assertNotIn("connect", self.calls)

    def test_recovery_race_cancels_request(self):
        self.step("open")
        for _ in range(5):
            self.step("close")
        with patch.object(watch, "connection", side_effect=["close", "open"]):
            state = self.step("close")
        self.assertEqual(state["monitor_status"], "open")
        self.assertEqual(state["attempts"], [])
        self.assertNotIn("connect", self.calls)

    def test_recent_logout_stops_retries(self):
        self.step("open")
        self.metadata = (True, 401, self.clock + 1, False)
        for _ in range(10):
            state = self.step("close")
        self.assertTrue(state["pairing_required"])
        self.assertNotIn("connect", self.calls)


if __name__ == "__main__":
    unittest.main()
