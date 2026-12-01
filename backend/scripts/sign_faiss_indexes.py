"""
Sign existing FAISS indexes so they pass the integrity check.

Indexes written before index signing was introduced have no ``index.sig`` and
are refused at load time, because their pickled ``index.pkl`` could have been
replaced. Re-ingesting documents rebuilds and signs an index automatically.
Use this script only for index files you trust: signing a tampered index
makes it loadable.

Usage (from backend/):
    python -m scripts.sign_faiss_indexes          # list unsigned indexes
    python -m scripts.sign_faiss_indexes --yes    # sign them

Copyright (C) 2024 Sarthak Doshi (github.com/SdSarthak)
SPDX-License-Identifier: AGPL-3.0-only
"""
import argparse
import sys

from app.modules.rag.vector_store import (
    _SIGNATURE_FILE,
    _verify_index_integrity,
    _write_integrity_hash,
    find_index_dirs,
)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--yes", action="store_true", help="sign the unsigned indexes")
    parser.add_argument(
        "--resign",
        action="store_true",
        help="also re-sign indexes whose signature no longer matches (e.g. after a key change)",
    )
    args = parser.parse_args(argv)

    targets = []
    for index_dir in find_index_dirs():
        signed = (index_dir / _SIGNATURE_FILE).is_file()
        if not signed or (args.resign and not _verify_index_integrity(str(index_dir))):
            targets.append(index_dir)

    if not targets:
        print("All FAISS indexes are signed.")
        return 0

    for index_dir in targets:
        print(f"{'signing' if args.yes else 'unsigned'}: {index_dir}")
        if args.yes:
            _write_integrity_hash(str(index_dir))

    if not args.yes:
        print("\nRe-run with --yes to sign these indexes (only if you trust the files).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
