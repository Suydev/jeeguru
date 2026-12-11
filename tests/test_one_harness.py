"""One harness: every surface, all tools, context follows, no death."""
from jeeguru.harness import ALL_TOOLS, SURFACES, SurfaceContext, system_prompt

def test_all_surfaces_get_all_tools():
    for surface in SURFACES:
        p = system_prompt(SurfaceContext(surface=surface))
        for tool in ALL_TOOLS:
            assert f"TOOL {tool}" in p, (surface, tool)

def test_page_move_follows_not_restarts():
    ctx = SurfaceContext("explain_page", "f.pdf", page=4, start_page=3)
    assert ctx.moved()
    p = system_prompt(ctx)
    assert "moved to page 4" in p and "do not restart" in p

def test_same_page_no_follow_note():
    ctx = SurfaceContext("explain_page", "f.pdf", page=3, start_page=3)
    assert not ctx.moved() and ctx.follow_note() == ""
