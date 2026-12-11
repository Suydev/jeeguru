import json, sys, os
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))
from jeeguru import qis_live as q

def test_flag_off_by_default(monkeypatch=None):
    os.environ.pop('JEEGURU_QIS_LIVE', None)
    assert q.enabled({}) is False
    assert q.enabled({'qis_live': '1'}) is True

def test_gas_round_accepted():
    actions=[{"tool":"write_line","role":"given","say":"The cycle area is the net work.","tex":"W = area"},
             {"tool":"ask_gate","kind":"gate","prompt":"Which area is positive?","options":["Clockwise","Anticlockwise"],"correctIndex":0},
             {"tool":"speak","say":"never shown"}]
    acc,rej=q.validate_round(actions,{"option":"C","answerTex":"13/3"})
    assert [a['tool'] for a in acc]==["write_line","ask_gate"]

def test_finish_guard_blocks_wrong():
    acc,rej=q.validate_round([{"tool":"finish","say":"Done.","answerTex":"4","option":"B","keyPoint":"Area."}],{"option":"C","answerTex":"13/3"})
    assert acc==[] and 'known answer' in rej[0]['errors'][0]

def test_finish_guard_allows_gas():
    acc,_=q.validate_round([{"tool":"finish","say":"Done.","answerTex":"\\frac{13}{3}","option":"C","keyPoint":"Net area."}],{"option":"C","answerTex":"13/3"})
    assert len(acc)==1

def test_say_and_strip_rules():
    acc,rej=q.validate_round([{"tool":"speak","say":"see $x$ on youtube"}])
    assert acc==[]

def test_generate_retry_then_ok():
    replies=['not json', json.dumps({"actions":[{"tool":"speak","say":"Let us read it slowly."}]})]
    out=q.generate_round({"question":"gas P-V?"}, complete=lambda m: replies.pop(0))
    assert out['actions'][0]['tool']=='speak'

def test_round_limit():
    try:
        q.generate_round({"question":"x","round":99}, complete=lambda m:'{}')
        assert False
    except ValueError as e:
        assert 'round limit' in str(e)
