# Shared Revise Concept cards

This branch holds jeerag's generated Revise Concept ("Missed Concept")
cards — one JSON file per question at `cards/<subject>/<chapter>/<qid>.json`,
written automatically by the jeerag server when a student misses a question
and no shared card exists yet (generate once, serve everyone).

Cards are data, not code: master never merges this branch. Each file is an
envelope {generationVersion, qid, subject, chapter, topic, model,
generatedAt, card}. A card whose generationVersion is older than the
server's current version is ignored and regenerated on the next miss.
