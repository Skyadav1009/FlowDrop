"""Write a deterministic benchmark fixture using a bounded buffer."""

import argparse
import hashlib
import random
import shutil
from pathlib import Path

SIZES = {"1mb": 1024**2, "10mb": 10 * 1024**2, "100mb": 100 * 1024**2,
         "1gb": 1024**3, "10gb": 10 * 1024**3}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("size", help="A size label or the exact number of bytes")
    parser.add_argument("path", type=Path)
    parser.add_argument("--allow-large", action="store_true", help="Confirm generation of at least 1 GiB")
    args = parser.parse_args()
    try:
        size = SIZES[args.size.lower()] if args.size.lower() in SIZES else int(args.size)
    except ValueError:
        parser.error("Use a supported size label or an integer number of bytes.")
    if size <= 0 or size >= 1024**3 and not args.allow_large:
        parser.error("Specify a positive size and pass --allow-large for fixtures of at least 1 GiB.")
    target = args.path.resolve()
    if not target.parent.is_dir():
        parser.error("The output directory must exist.")
    if shutil.disk_usage(target.parent).free < size + 128 * 1024**2:
        parser.error("Insufficient free space for the fixture.")
    digest = hashlib.sha256()
    random_bytes = random.Random(2026)
    with target.open("xb") as output:
        remaining = size
        while remaining:
            block = random_bytes.randbytes(min(remaining, 1024**2))
            digest.update(block)
            output.write(block)
            remaining -= len(block)
    print(f"{size} bytes  SHA-256 {digest.hexdigest()}  {target}")


if __name__ == "__main__":
    main()
