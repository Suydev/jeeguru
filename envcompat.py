"""Environment-variable rename shim (jeerag -> JEE Guru, 2026-12-10).

Code reads JEEGURU_* names. Until the hosting dashboard values are
re-set under the new names, any JEERAG_* variable still present is
copied to its JEEGURU_* twin (only when the new name is unset, so a
new-name value always wins). Importing this module runs the copy;
entry modules import it before reading the environment.
"""
import os


def apply_env_rename() -> None:
    for key, value in list(os.environ.items()):
        if key.startswith("JEERAG_"):
            os.environ.setdefault("JEEGURU_" + key[len("JEERAG_"):], value)


apply_env_rename()
