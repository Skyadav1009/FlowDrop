"""Compare benchmark source and destination SHA-256 using a bounded buffer."""

import argparse
import hashlib
from pathlib import Path


def checksum(path):
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    source, destination = checksum(args.source), checksum(args.destination)
    print(f"Source       {source}")
    print(f"Destination  {destination}")
    if source != destination:
        raise SystemExit("SHA-256 mismatch")
    print("SHA-256 match")


if __name__ == "__main__":
    main()
