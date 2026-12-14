import unittest
from watch import decision, matches_close


class WatchTest(unittest.TestCase):
    stamp = 1797180418138
    log = "2026-12-13T16:46:58.148325039Z WhatsApp encerrou a sessão. Código informado: 500"

    def check(self, ledger=None, **values):
        return decision(dict({"state": "disconnected", "supported": True,
                              "stamp": self.stamp}, **values), ledger or {}, self.stamp/1000+2)

    def test_match(self):
        self.assertTrue(matches_close(self.log, self.stamp))
        for other in ["", self.log.replace("500", "401"), self.log.replace("500", "403"),
                      self.log+"\n"+self.log, self.log+"\nWhatsApp solicitou novo vínculo"]:
            self.assertFalse(matches_close(other, self.stamp))
        self.assertFalse(matches_close(self.log, self.stamp-3000))

    def test_eligibility(self):
        self.assertEqual(self.check(), "verify")
        for state in ["connected", "different", "stale", "pairing", "idle"]:
            self.assertNotEqual(self.check(state=state), "verify")
        self.assertNotEqual(self.check(supported=False), "verify")
        self.assertNotEqual(self.check(stamp=None), "verify")
        self.assertEqual(self.check(stamp=0), "native_retry")

    def test_duplicate_and_backoff(self):
        self.assertEqual(self.check({"stamp": self.stamp}), "already_attempted")
        t = self.stamp/1000
        self.assertEqual(self.check({"attempts": [t-10]}), "cooldown")
        self.assertEqual(self.check({"attempts": [t-3000,t-2100,t-1500,t-600]}), "cooldown")
        self.assertEqual(self.check({"attempts": [t-4000,t-2100,t-1500,t-600]}), "verify")

    def test_inbound_failure_does_not_change_decision(self):
        check = {'state': 'connected', 'supported': True, 'stamp': None,
                 'inbound': {'unavailable': True}}
        self.assertEqual(decision(check, {}, self.stamp/1000), 'connected')
