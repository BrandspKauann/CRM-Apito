import unittest

from connection_policy import DAY, decide


class ReconnectionTest(unittest.TestCase):
    def setUp(self):
        self.state = {}
        self.step(100, "open", None, None)

    def step(self, now, live="close", reason=428, stamp=101, paired=True, stored=False):
        self.state, action = decide(self.state, now, live, paired, reason, stamp, stored)
        return action

    def test_three_observations_over_two_minutes(self):
        self.assertEqual(self.step(110), "observe")
        self.assertEqual(self.step(110), "observe")
        self.assertEqual(self.step(200), "observe")
        self.assertEqual(self.step(229), "observe")
        self.assertEqual(self.step(230), "reconnect")
        self.assertEqual(self.state["attempts"], [230])

    def test_rolling_limit_and_cooldown(self):
        for t in (110, 160, 230):
            self.step(t)
        for t in range(290,830,60):
            self.assertEqual(self.step(t), "observe")
        self.assertEqual(self.step(830), "reconnect")
        for t in range(890,2630,60):
            self.assertEqual(self.step(t), "observe")
        self.assertEqual(self.step(2630), "reconnect")
        for t in range(2690, DAY + 230, 60):
            self.assertEqual(self.step(t), "observe")
        self.assertEqual(self.step(DAY + 230), "reconnect")
        self.assertEqual(len(self.state["attempts"]), 3)

    def test_probe_gap_discards_prior_closed_observations(self):
        self.step(110)
        self.step(170)
        for t in (351,411):
            self.assertEqual(self.step(t),"observe")
        self.assertEqual(self.step(471),"reconnect")

    def test_stored_open_fallback_requires_five_minutes(self):
        for reason,stamp in ((None,None),(401,99),(401,100),(428,98)):
            with self.subTest(reason=reason,stamp=stamp):
                self.setUp()
                for t in range(110,410,60):
                    self.assertEqual(self.step(t,reason=reason,stamp=stamp,stored=True),"observe")
                self.assertEqual(self.step(410,reason=reason,stamp=stamp,stored=True),"reconnect")

    def test_stored_open_does_not_override_new_logout_or_uncertain_data(self):
        for code in (401,402,403,406,411,440,500,999):
            self.setUp()
            self.assertEqual(self.step(110,reason=code,stamp=109,stored=True),"pairing")
            self.assertEqual(self.step(500,reason=None,stamp=None,stored=True),"pairing")
        for reason,stamp,live,paired,stored in (
            (None,None,"close",True,False),(None,102,"close",True,True),
            (428,None,"close",True,True),(500,1000,"close",True,True),
            (None,None,"close",None,True),(None,None,"unknown",True,True),
            ("invalid",99,"close",True,True)):
            self.setUp()
            for t in range(110,471,60):
                self.assertEqual(self.step(t,live,reason,stamp,paired,stored),"observe")
            self.assertEqual(self.state["closed_probes"],0)

    def test_fail_closed(self):
        for code in (401, 403, 440, 411, 500, 999):
            with self.subTest(code=code):
                self.state = {"last_open": 100}
                self.assertEqual(self.step(110, reason=code), "pairing")
                self.assertEqual(self.step(500), "pairing")
                self.assertTrue(self.state["pairing_required"])
                self.assertEqual(self.step(510, "open", None, None), "observe")
                self.assertFalse(self.state["pairing_required"])
                self.assertEqual(self.step(520, reason=code, stamp=101), "observe")

    def test_fresh_qr_and_unknown_inputs(self):
        self.assertEqual(self.step(110, paired=False), "pairing")
        self.assertEqual(self.step(120, "connecting"), "pairing")
        self.step(125, "open", None, None)
        for t, reason, stamp, live, paired in (
            (130,None,None,"close",True),(170,428,190,"close",True),
            (180,428,126,"unknown",True),(310,428,126,"close",None),
            (320,401,121,"close",True),(330,428,121,"close",True),
        ):
            self.assertEqual(self.step(t,live,reason,stamp,paired), "observe")
        self.assertFalse(self.state["pairing_required"])
        self.assertEqual(self.state["closed_probes"], 0)

    def test_cold_start_and_unreliable_quota(self):
        self.state = {}
        for t in (110, 170, 250, 400):
            self.assertEqual(self.step(t), "observe")
        previous={"last_open":110,"attempts":"corrupted"}
        next_state, action = decide(previous, 500, "close", True, 408, 400)
        self.assertEqual(action,"observe")
        self.assertEqual(next_state["attempts"],[500]*3)
        self.assertEqual(previous["attempts"],"corrupted")

    def test_discontinuities_require_new_sequence(self):
        self.step(110)
        self.step(150)
        self.assertEqual(self.step(250, "unknown", None, None, None), "observe")
        self.assertEqual(self.step(300), "observe")
        self.assertEqual(self.step(350), "observe")
        self.assertEqual(self.step(420), "reconnect")
        self.step(450, "open", None, None)
        self.assertEqual(self.state["attempts"],[420])


if __name__ == "__main__":
    unittest.main()
