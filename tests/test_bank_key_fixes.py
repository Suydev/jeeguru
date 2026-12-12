"""Bank defect fixes (2026-12-11): truncated multi-correct keys restored
from each record's own stored solution, plus chapter spillover mapping.

Every qid below was typed mcq with a single-letter key while its stored
solution explicitly proved the full multi-correct set (summary sentence
or per-option verdicts for all four options, current letter a subset).
Main statement-combo questions, all-four-correct extractions and
key/solution conflicts were deliberately excluded.
"""
import json
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

EXPECTED = {
    '11G5OLeVNxJrqBmQ': ['A', 'C'],
    '1Gebxf54wXuxRyKpGU1kjcbf5iz': ['A', 'C'],
    '1kuccacd5': ['A', 'D'],
    '1kudzvlxh': ['A', 'B', 'C'],
    '1kufevaj1': ['A', 'B'],
    '1kz178s38': ['A', 'C', 'D'],
    '7qJ55EnbM8Py35vm1L1kjlhd6qy': ['A', 'B', 'C'],
    '8PtlPBQDIo34cJhydv1kjca2kcd': ['A', 'B', 'C'],
    '9o28zKCInEEBK159': ['A', 'B'],
    'BeP0saUIjGzparKS': ['B', 'C'],
    'C4YGBD9wul9rVNoU': ['B', 'C'],
    'ClOAyZALZJVWzI3U': ['A', 'C', 'D'],
    'DcQ8PecVT3th0hlyc41kjlhjy13': ['A', 'D'],
    'EYnWWs9gNFHPscSdLf1kjlhth6i': ['A', 'B', 'C'],
    'EjWPj8ctixGl14QV': ['A', 'C', 'D'],
    'LEFdbZaSN40ySChi4z1kjcan4op': ['C', 'D'],
    'PUKJElvaCBkQSk2dGH1klmjjw02': ['A', 'B', 'C'],
    'PnewA7dgqnOJBg1UzM1kjcatanf': ['A', 'C', 'D'],
    'PynHqSorfmS3cl4y': ['A', 'D'],
    'ShjR9lFSZtGREo6C2Z1kjlhvq8m': ['A', 'C'],
    'T3NpF6cEBcnPGR2wY31kjjyrvis': ['A', 'B'],
    'Tp6DXfJOwqAK6LYg7X1kk0zwhrq': ['A', 'B', 'C'],
    'WoXG2p3HZ4b78RN7t01kjtfo280': ['B', 'C'],
    'XEfLsdPRB2kJua8U': ['A', 'C', 'D'],
    'YMVV3KozPCDPdANi': ['A', 'C'],
    'dnd7ebq2pSty5p4XOK1kjxo3gg9': ['C', 'D'],
    'gwuxcaDUdXFuNFeRvY1kk2dbi4m': ['A', 'B', 'D'],
    'l7eiuq4m': ['B', 'C', 'D'],
    'l7emjlhk': ['A', 'D'],
    'l7emlzis': ['A', 'D'],
    'l7g9z2xy': ['A', 'B', 'C'],
    'l7ga974a': ['B', 'C', 'D'],
    'l7hlzw90': ['B', 'C', 'D'],
    'l7hm29ds': ['A', 'B', 'C'],
    'mQtKgnd5d0bYdKra': ['A', 'B', 'D'],
    'maxehrdl': ['C', 'D'],
    'mp9u5cn0': ['A', 'D'],
    'mp9u9lac': ['A', 'C', 'D'],
    'mp9vh7uw': ['A', 'C'],
    'mp9vjxn6': ['A', 'B'],
    'mp9vnzjb': ['A', 'B', 'C'],
    'mp9vr8ns': ['A', 'C'],
    'mp9wi896': ['A', 'C', 'D'],
    'mp9wn1pk': ['A', 'B', 'C'],
    'mp9wot44': ['B', 'D'],
    'mp9ws3xg': ['A', 'B', 'C'],
    'mp9y229s': ['A', 'B', 'D'],
    'qgC4fYYIw4Or0YWReU1kjlh709s': ['B', 'C', 'D'],
    't5HhmBkLgfcVbnOI': ['A', 'B', 'D'],
    'tgh3rnxSmt98yo8DJ01kjcb9rrh': ['A', 'C', 'D'],
    'ulbGmZh0T43KcyaH': ['A', 'D'],
    'ykoY42fJ4ACLbj01': ['B', 'C'],
    'mp9ya3q8': ['A', 'B', 'C'],
    'mp9y5b4p': ['A', 'C'],
    'mp9y721q': ['B', 'C'],
    'mp9u48x2': ['A', 'C'],
    'mp9u7555': ['B', 'D'],
    'mp9yattr': ['C', 'D'],
    'mp9ydwqc': ['A', 'B'],
    'mp9yd0sr': ['A', 'C', 'D'],
    'mp9yg1at': ['B', 'D'],
    'mp9ygvhg': ['B', 'C'],
    'mp9uzovh': ['A', 'B', 'C'],
    'mp9v1rf1': ['A', 'D'],
    'mp9v3kcq': ['B', 'D'],
    'mp9wlazo': ['A', 'C'],
    'MuRAB4HcwZEovwkO': ['B', 'D'],
    'cZznm243ERdk6OyV': ['A', 'B', 'C'],
    'fvdL55yRDO8MpTkP': ['B', 'D'],
    'BOBufs5L6XeIYqYo': ['B', 'D'],
    'YXbCzeIZ3uVYlkuk': ['B', 'C'],
    'KHjaRHvIxXnhbgrh': ['A', 'B', 'D'],
    'hm4qNsOwiwmf7WlS': ['A', 'B'],
    'jhlgKYa1yYUuKD14': ['A', 'B'],
    'wCGRPqbntzrTyusU': ['B', 'C'],
    'fxsvko3mn6qcPnxc': ['A', 'B'],
}

EXTRA_CHAPTERS = {
    'l7hlnlxo': ['p-block-elements'],
    'l7hloiw4': ['chemical-bonding-and-molecular-structure'],
    'IbQp0czqZgb5XhpS': ['isolation-of-elements'],
    'l7emlzis': ['isolation-of-elements'],
    '1l0w0mnro': ['salt-analysis'],
    '1ky7cx8p2': ['salt-analysis'],
    '1l1p07d2a': ['salt-analysis'],
}


class BankKeyFixTests(unittest.TestCase):
    def test_restored_multi_correct_keys_in_source(self):
        found = {}
        for path in (ROOT / "pyq-bank" / "papers").glob("*.json"):
            data = json.loads(path.read_text(encoding="utf-8"))
            records = data.values() if isinstance(data, dict) else data
            for rec in records:
                if isinstance(rec, dict) and rec.get("id") in EXPECTED:
                    found[rec["id"]] = rec
        self.assertEqual(sorted(found), sorted(EXPECTED))
        for qid, letters in EXPECTED.items():
            rec = found[qid]
            self.assertEqual(rec.get("type"), "mcqm", qid)
            self.assertEqual(rec.get("correct"), letters, qid)
            self.assertEqual(rec.get("answer"), ", ".join(letters), qid)

    def test_spillover_extra_chapters(self):
        data = json.loads((ROOT / "jeeguru" / "extra_chapters.json")
                          .read_text(encoding="utf-8"))
        for qid, chapters in EXTRA_CHAPTERS.items():
            self.assertEqual(data.get(qid), chapters, qid)


if __name__ == "__main__":
    unittest.main()
