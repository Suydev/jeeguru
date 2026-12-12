# Agent app-control tools

Suyash, 2026-12-12: teacher agent may open/control every study part
of the app, excluding Settings. `web/src/lib/agentAppTools.ts` parses
student intent (revise/open/practice/navigate); `AuthenticatedApp`
`runAgentAppTool` executes with existing openers, plain toast status,
answer keeps running behind the opened page, back returns via the
existing page/return-stack behaviour. Tools: open_concept_sheet
(spoken chapter name, fuzzy bank-chapter match in ConceptSheetDialog),
open_drill, open_walk, navigate studio/saved/search/deck/notebook/
tools/stats/missed/daily/past-chats/pyq/concepts. HARD BLOCK:
Settings, account, password, payment, sign-out — parser returns
blocked, executor has no path to them. Teacher prompt
`jeeguru/agent_prompt.md` announces opening in one plain line.
