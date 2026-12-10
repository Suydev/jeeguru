"""Vercel entrypoint: routes every request to the jeeguru WSGI app.

The implementation lives in vercel_app.py (bootstrap + WSGI bridge around
jeeguru.webapp's handler); this file only re-exports it under the name the
Python runtime looks for.
"""
from vercel_app import app  # noqa: F401
