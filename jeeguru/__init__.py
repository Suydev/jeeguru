"""jeeguru — RAG over Ambarish Sir's JEE notes (scanned PDFs)."""
import os as _os

# Env rename shim (jeerag -> JEE Guru, 2026-12-10): code reads
# JEEGURU_*; until hosting values are re-set under the new names, copy
# any JEERAG_* variable to its JEEGURU_* twin when the new name is
# unset (new-name values always win). Runs on any package import,
# before submodule env reads.
for _k, _v in list(_os.environ.items()):
    if _k.startswith("JEERAG_"):
        _os.environ.setdefault("JEEGURU_" + _k[len("JEERAG_"):], _v)
del _os

__version__ = "0.1.0"
