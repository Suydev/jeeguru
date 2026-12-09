"""Validated QIS-style Interactive Solution generation.

The model authors numbered step objects; this module checks every object
before it reaches the player. It never invents a diagram, an evidence page,
an answer option or a student attempt.
"""
from __future__ import annotations
import collections, hashlib, json, re, threading, time
from . import config, retrieve

WALK_CACHE_TTL=86400
WALK_CACHE_MAX=60
MAX_STEPS=16
MAX_LINES=10
MAX_OPTIONS=5
LINE_ROLES={'given','find','derivation','correct','wrong','key-point'}
GATE_TYPES={'your-turn','check-in'}
_FENCE='`'*3
_cache=collections.OrderedDict()
_lock=threading.Lock()
_CITE_RE=re.compile(r'[(]([^()]+[.]pdf)[ ]*,[ ]*p[.][ ]*([0-9]{1,4})[)]',re.I)

WALK_SYSTEM_PROMPT='''Build a live JEE Interactive Solution from only the supplied answer and notes. Return one JSON object, no prose or fences.
Top level: totalSteps, opening {intro,introHi?}, steps, keyPoints, keyPointsHi?, insight, insightHi?, notes {answer,method,keyFormula,keyPoints}, ending {confidencePrompt,nextQuestion?}, alternateSolutions? [{id,label}].
Each step: {id,title,titleHi?,lines,diagram?,stuck?,gate?}. Each line: {id,role,text?,textHi?,tex?,narration?,narrationHi?,referBackLineId?}; role is exactly one of given, find, derivation, correct, wrong, key-point. tex is raw TeX without dollar signs or citations; narration is what the teacher says while that line is written.
The board is continuous: each step appends only its new lines. Cite notes inside line text as (file.pdf, p.N), using only the supplied excerpts.
diagram may name only a file and page from DIAGRAMS AVAILABLE; omit it rather than guess.
stuck is {lineId,title,titleHi?,body,bodyHi?}: a detour named for that step, tied to a real line in it, with a shorter simpler explanation from the same evidence.
gate (at most one per step) is either {id,type:"your-turn",prompt,promptHi?,options,optionsHi?,correctIndex,hint?,hintHi?,wrongExplanation?,wrongExplanationHi?,correctExplanation?,correctExplanationHi?} with 2 to 5 full-row options and a valid 0-based correctIndex (hint is spoken only, never reveal the answer in it), or {id,type:"check-in",prompt,promptHi?} which collects feedback and must not reteach.
If STUDENT ATTEMPT is present, personalise the opening and derive that trap on the board; if it is (none), never claim what the student marked.
English is required; Roman-script Hinglish fields are optional and omitted rather than weakly translated. The last step boxes the answer (role correct) and ends with key-point lines. Notes must use the same answer and method. Never invent a next question.'''

def _s(v): return v.strip() if isinstance(v,str) and v.strip() else None
def _sl(v,n=12): return [x.strip() for x in v if isinstance(x,str) and x.strip()][:n] if isinstance(v,list) else []

def _loads(raw):
    if not raw: return None
    text=raw.strip()
    if text.startswith(_FENCE):
        text=text.split('\n',1)[-1]
        if text.rstrip().endswith(_FENCE): text=text.rstrip()[:-3]
    try: return json.loads(text)
    except Exception:
        a=text.find('{'); b=text.rfind('}')
        if a<0 or b<=a: return None
        try: return json.loads(text[a:b+1])
        except Exception: return None

def _attempt(v):
    if not isinstance(v,dict): return None
    out={}
    for dest,names in {'markedAnswer':('markedAnswer','marked_answer','selected'),'correctAnswer':('correctAnswer','correct_answer')}.items():
        for name in names:
            val=_s(v.get(name))
            if val: out[dest]=val[:120]; break
    if isinstance(v.get('correct'),bool): out['correct']=v['correct']
    return out or None

def _attempt_echo(a):
    if not a: return None
    marked=a.get('markedAnswer'); correct=a.get('correctAnswer')
    if marked and correct and marked!=correct: return f'You marked {marked}. The correct answer is {correct}; let us find where it slips.'
    if marked and a.get('correct') is True: return f'You marked {marked}, which is right. Let us make the method reusable.'
    if marked: return f'You marked {marked}. Let us check the reasoning one step at a time.'
    if a.get('correct') is True: return 'You got this one right. Let us make the method reusable.'
    if a.get('correct') is False: return 'This attempt went wrong. Let us find the exact step where it slips.'
    return None

def _key(q,a,kind,attempt):
    raw='qis-v2|'+str(kind or '')+'|'+json.dumps(_attempt(attempt),sort_keys=True)+'|'+re.sub(r'\s+',' ',(q+' '+a).lower())
    return hashlib.sha256(raw.encode()).hexdigest()

def cache_get(key):
    with _lock:
        hit=_cache.get(key)
        if not hit: return None
        if time.time()-hit[0]>WALK_CACHE_TTL: _cache.pop(key,None); return None
        _cache.move_to_end(key); return hit[1]

def cache_put(key,value):
    with _lock:
        _cache[key]=(time.time(),value)
        while len(_cache)>WALK_CACHE_MAX: _cache.popitem(last=False)

def _page_pair(item):
    try: return (str(item['file']),int(item['page']))
    except (KeyError,TypeError,ValueError): return None

def build_walk_messages(question,answer,passages,diagrams,cfg,attempt=None,student_context=None,
                        passage_limit=8,passage_chars=800,answer_chars=4500):
    """Prompt diet (D): top passage_limit passages, passage_chars each, answer_chars of the answer.
    DIAGRAMS AVAILABLE lists only pages that are actually in the sent passages."""
    passages=[p for p in list(passages or [])[:passage_limit] if _page_pair(p)]
    notes='\n\n---\n\n'.join('['+str(p['file'])+' | p.'+str(p['page'])+']\n'+str(p.get('text',''))[:passage_chars] for p in passages)
    allowed={_page_pair(p) for p in passages}
    diagrams=[d for d in (diagrams or []) if _page_pair(d) in allowed]
    figs='\n'.join(str(d['file'])+' p.'+str(d['page']) for d in diagrams) or '(none)'
    a=_attempt(attempt)
    context=student_context if isinstance(student_context,dict) else {}
    nextq=_s(context.get('nextQuestion'))
    safe={'nextQuestion':nextq[:500]} if nextq else {}
    user=('QUESTION: '+question+'\n\nANSWER TO TEACH (do not contradict it):\n'+answer[:answer_chars]+
          '\n\nSTUDENT ATTEMPT: '+(json.dumps(a) if a else '(none)')+
          '\nSTUDENT CONTEXT: '+(json.dumps(safe) if safe else '(none)')+
          '\n\nNOTES EXCERPTS:\n'+notes+'\n\nDIAGRAMS AVAILABLE:\n'+figs+'\n\nProduce the walk JSON now.')
    system=str(cfg.get('llm_walk_prompt') or '').strip() or WALK_SYSTEM_PROMPT
    # This step offers the model no tools. An agent-tuned model can still
    # answer a no-tools step with a native tool call (finish_reason=
    # tool_calls, empty content) — the teach step failed exactly that way
    # until build_messages in webapp.py said so plainly (measured there:
    # 5/5 failures without the line). llm.complete() would return '' and
    # both walk attempts would burn on unreadable output. Same line here.
    system+=("\n\nIMPORTANT: In this step you have NO tools available. Do not "
             "call any tool. Write the complete walk directly as your reply "
             "text.")
    return [{'role':'system','content':system},{'role':'user','content':user}]

def _diagram_index(items):
    out={}
    for d in items or []:
        try: out[(str(d['file']),int(d['page']))]=d
        except (KeyError,TypeError,ValueError): pass
    return out

def _pick_diagram(raw,index):
    if not isinstance(raw,dict): return None
    try: hit=index.get((_s(raw.get('file')),int(raw.get('page'))))
    except (TypeError,ValueError): return None
    if not hit or not _s(hit.get('url')): return None
    out={'src':hit['url']}
    caption=_s(raw.get('caption')) or _s(hit.get('caption'))
    if caption: out['caption']=caption
    return out

def _clean_lines(raw,sid):
    out=[]; cited=[]; seen=set()
    for i,x in enumerate(raw[:MAX_LINES] if isinstance(raw,list) else []):
        if not isinstance(x,dict): continue
        text=_s(x.get('text')); tex=_s(x.get('tex'))
        if not text and not tex: continue
        lid=_s(x.get('id')) or f'{sid}-l{i+1}'
        if lid in seen: lid=f'{sid}-l{i+1}'
        seen.add(lid); role=_s(x.get('role'))
        line={'id':lid,'role':role if role in LINE_ROLES else 'derivation'}
        if text: line['text']=text
        if tex: line['tex']=tex
        for field in ('textHi','narration','narrationHi','referBackLineId'):
            val=_s(x.get(field))
            if val: line[field]=val
        out.append(line)
        for source in (text or '',_s(x.get('narration')) or ''):
            cited.extend((f.strip(),int(p)) for f,p in _CITE_RE.findall(source))
    return out,cited

def _clean_gate(raw,sid):
    if not isinstance(raw,dict) or raw.get('type') not in GATE_TYPES: return None
    typ=raw['type']; gid=_s(raw.get('id')) or sid+'-gate'; prompt=_s(raw.get('prompt'))
    if typ=='check-in':
        out={'id':gid,'type':typ,'prompt':prompt or 'Clear so far?'}
        if _s(raw.get('promptHi')): out['promptHi']=_s(raw['promptHi'])
        return out
    options=_sl(raw.get('options'),MAX_OPTIONS)
    try: correct=int(raw.get('correctIndex'))
    except (TypeError,ValueError): return None
    if not prompt or len(options)<2 or correct<0 or correct>=len(options): return None
    out={'id':gid,'type':typ,'prompt':prompt,'options':options,'correctIndex':correct}
    hi=_sl(raw.get('optionsHi'),MAX_OPTIONS)
    if len(hi)==len(options): out['optionsHi']=hi
    for field in ('promptHi','hint','hintHi','wrongExplanation','wrongExplanationHi','correctExplanation','correctExplanationHi'):
        val=_s(raw.get(field))
        if val: out[field]=val
    return out

def _clean_stuck(raw,ids):
    if not isinstance(raw,dict): return None
    title=_s(raw.get('title')); body=_s(raw.get('body')); lid=_s(raw.get('lineId'))
    if not title or not body: return None
    if lid not in ids: lid=next(iter(ids),None)
    if not lid: return None
    out={'lineId':lid,'title':title,'body':body}
    for field in ('titleHi','bodyHi'):
        val=_s(raw.get(field))
        if val: out[field]=val
    return out

def _clean_steps(raw,diagrams):
    out=[]; cited=[]; seen=set(); index=_diagram_index(diagrams)
    for i,x in enumerate(raw[:MAX_STEPS] if isinstance(raw,list) else []):
        if not isinstance(x,dict): continue
        sid=_s(x.get('id')) or f's{i+1}'
        if sid in seen: sid=f's{i+1}'
        lines,refs=_clean_lines(x.get('lines'),sid)
        if not lines: continue
        seen.add(sid); step={'id':sid,'lines':lines}
        for field in ('title','titleHi'):
            val=_s(x.get(field))
            if val: step[field]=val
        fig=_pick_diagram(x.get('diagram'),index)
        if fig: step['diagram']=fig
        stuck=_clean_stuck(x.get('stuck'),[z['id'] for z in lines])
        if stuck: step['stuck']=stuck
        gate=_clean_gate(x.get('gate'),sid)
        if gate: step['gate']=gate
        out.append(step); cited.extend(refs)
    # validate referBackLineId against ALL line ids across all steps
    all_ids={line['id'] for step in out for line in step['lines']}
    for step in out:
        for line in step['lines']:
            if line.get('referBackLineId') not in all_ids:
                line.pop('referBackLineId',None)
    return out,cited

def _evidence(cited,passages):
    real=[]
    for p in passages:
        try: pair=(str(p['file']),int(p['page']))
        except (KeyError,TypeError,ValueError): continue
        if pair not in real: real.append(pair)
    chosen=[]
    for pair in cited:
        if pair in real and pair not in chosen: chosen.append(pair)
    if not chosen: chosen=real[:6]
    return [{'file':f,'page':p} for f,p in chosen]

def normalise_walk(raw,question,passages,diagrams,walk_id,attempt=None):
    data=raw if isinstance(raw,dict) else {}
    steps,cited=_clean_steps(data.get('steps'),diagrams)
    if not steps: raise ValueError('no usable steps')
    evidence=_evidence(cited,passages)
    keypoints=_sl(data.get('keyPoints'),8)
    insight=_s(data.get('insight')) or ''
    opening={}
    raw_open=data.get('opening') if isinstance(data.get('opening'),dict) else {}
    for field in ('intro','introHi'):
        val=_s(raw_open.get(field))
        if val: opening[field]=val
    safe=_attempt(attempt); echo=_attempt_echo(safe)
    if echo: opening['attemptEcho']=echo; opening['attempt']=safe
    raw_notes=data.get('notes') if isinstance(data.get('notes'),dict) else {}
    notes={'evidence':evidence,'keyPoints':_sl(raw_notes.get('keyPoints'),8) or keypoints or ([insight] if insight else [])}
    for field in ('answer','method','keyFormula'):
        val=_s(raw_notes.get(field))
        if val: notes[field]=val
    walk={'schemaVersion':2,'walkId':walk_id,'question':question,'opening':opening,'steps':steps,
          'keyPoints':keypoints,'insight':insight,'evidence':evidence,'notes':notes,
          'ending':{'confidencePrompt':'How sure are you now?'}}
    if _s(data.get('insightHi')): walk['insightHi']=_s(data['insightHi'])
    if _sl(data.get('keyPointsHi'),8): walk['keyPointsHi']=_sl(data['keyPointsHi'],8)
    ending=data.get('ending') if isinstance(data.get('ending'),dict) else {}
    if _s(ending.get('confidencePrompt')): walk['ending']['confidencePrompt']=_s(ending['confidencePrompt'])
    if _s(ending.get('nextQuestion')): walk['ending']['nextQuestion']=_s(ending['nextQuestion'])
    alts=[]
    for x in (data.get('alternateSolutions') if isinstance(data.get('alternateSolutions'),list) else []):
        if isinstance(x,dict) and _s(x.get('label')):
            alts.append({'id':_s(x.get('id')) or f'alt-{len(alts)+1}','label':_s(x['label'])})
    if alts: walk['alternateSolutions']=alts[:3]
    return walk

def _walk_tokens(cfg):
    try: return int(cfg.get('llm_walk_max_tokens') or cfg.get('llm_max_tokens') or 6144)
    except (TypeError,ValueError): return 6144

def _retry_walk_tokens(cfg):
    try: return int(cfg.get('llm_walk_retry_max_tokens') or min(_walk_tokens(cfg),4096))
    except (TypeError,ValueError): return 4096

def _walk_llm_cfg(cfg):
    """Bounded provider budget for the walk path only (B); the answer path never sees these keys.
    One streaming attempt per call, no non-streaming fallback, ~10 s connect + 85 s read."""
    out=dict(cfg or {})
    def _n(key,default):
        try: return int(out.get(key) or default)
        except (TypeError,ValueError): return default
    out['llm_retries']=_n('llm_walk_retries',0)
    out['llm_no_complete_fallback']=True
    out['llm_read_timeout']=_n('llm_walk_read_timeout',85)
    out['llm_first_event_timeout']=_n('llm_walk_first_event_timeout',20)
    return out

# P4: total budget across attempts. Vercel maxDuration is 300 s; one attempt can take
# connect 30 s + first-event 20 s + streaming with 85 s idle reads, so the retry may
# only START within the first 150 s, leaving room for one attempt before the cut.
WALK_TOTAL_BUDGET=150
_clock=time.monotonic

def _walk_total_budget(cfg):
    try: return float(cfg.get('llm_walk_total_budget') or WALK_TOTAL_BUDGET)
    except (TypeError,ValueError): return float(WALK_TOTAL_BUDGET)

# (passage_limit, passage_chars, answer_chars): the full attempt, then the reduced retry (A).
WALK_PLANS=((8,800,4500),(4,500,3000))
MIN_SALVAGE_STEPS=2

class _Unreadable(ValueError): pass
class _TooFewSteps(ValueError): pass

def _finish_walk(parsed,question,passages,diagrams,walk_id,attempt):
    """Salvage (C): MIN_SALVAGE_STEPS usable steps is a walk, flagged truncated when fewer than promised."""
    try: walk=normalise_walk(parsed,question,passages,diagrams,walk_id,attempt)
    except ValueError: raise _TooFewSteps('no usable steps')
    if len(walk['steps'])<MIN_SALVAGE_STEPS: raise _TooFewSteps('fewer than 2 usable steps')
    try: promised=int(parsed.get('totalSteps'))
    except (AttributeError,TypeError,ValueError): promised=None
    if promised and promised>len(walk['steps']):
        walk['truncated']=True; walk['expectedSteps']=promised
        walk['truncatedMessage']='The walk stopped before the last step was written.'
    return walk

def _walk_attempt(llm,question,answer,passages,diagrams,cfg,walk_id,attempt,student_context,plan,max_tokens):
    passage_limit,passage_chars,answer_chars=plan
    messages=build_walk_messages(question,answer,passages,diagrams,cfg,attempt,student_context,
                                 passage_limit=passage_limit,passage_chars=passage_chars,answer_chars=answer_chars)
    try: raw=llm.complete(messages,cfg=_walk_llm_cfg(cfg),max_tokens=max_tokens)
    finally:
        # llm_manager(cfg) caches the walk-bounded manager as the singleton; drop it so
        # cfg-less callers rebuild from config instead of inheriting the walk budget.
        reset=getattr(llm,'reset_manager',None)
        if reset: reset()
    parsed=_loads(raw)
    if parsed is None: raise _Unreadable('unreadable walk output')
    return _finish_walk(parsed,question,passages,diagrams,walk_id,attempt)

def generate_walk(question,answer,passages,diagrams,kind=None,cfg=None,attempt=None,student_context=None):
    cfg=cfg or config.load()
    key=_key(question,answer,kind,attempt)
    hit=cache_get(key)
    if hit: return hit
    from . import llm
    if not llm.configured(cfg): raise RuntimeError('no_llm')
    errors=[]
    deadline=_clock()+_walk_total_budget(cfg)
    for i,(plan,max_tokens) in enumerate(zip(WALK_PLANS,(_walk_tokens(cfg),_retry_walk_tokens(cfg)))):
        # P4: the reduced retry starts only while the total walk budget remains;
        # once it is spent, fail fast with the honest error below.
        if i and _clock()>=deadline: break
        try:
            walk=_walk_attempt(llm,question,answer,passages,diagrams,cfg,key[:16],attempt,student_context,plan,max_tokens)
            cache_put(key,walk)
            return walk
        except Exception as e:
            errors.append(e)
    last=errors[-1]
    if isinstance(last,_Unreadable): raise RuntimeError('The walk came back in a form jeerag could not read.')
    if isinstance(last,_TooFewSteps): raise RuntimeError('No usable steps were generated for this question.')
    raise RuntimeError('The walk could not be generated this time.')

def walk_for_request(body,cfg=None):
    """Entry point for the HTTP route. Retrieves only if no passages given."""
    cfg=cfg or config.load()
    question=str(body.get('question') or '').strip(); answer=str(body.get('answer') or '').strip()
    if not question: raise ValueError('question is required')
    if not answer: raise ValueError('answer is required')
    kind={'notes':'notes','notes-pyq':None}.get(body.get('scope'),None)
    supplied=body.get('passages')
    if isinstance(supplied,list) and supplied:
        passages=[p for p in supplied if isinstance(p,dict) and p.get('file') and p.get('page')]
    else:
        passages=retrieve.search(question,k=int(cfg.get('top_k',48)),kind=kind)
    diagrams=retrieve.diagrams_for(passages)
    if not passages: raise RuntimeError('Your notes have no pages matching this question, so there is nothing to walk through.')
    return generate_walk(question,answer,passages,diagrams,kind=kind,cfg=cfg,attempt=body.get('attempt'),student_context=body.get('studentContext'))
