"""Download the third-party GPR test files listed in testdata/*/sources.json.

The files are not in the repository (licences vary, some archives are large).
Run this once, then the format tests also read real files:

    python testdata/fetch.py
    cd python && pytest

Each sources.json is a list of entries:

    {"url": "...", "file": "local name (may include a subfolder)", "license": "...", "note": "...",
     "member": "path/inside/archive.zip",   # optional: take one file out of a zip
     "gunzip": true}                        # optional: the download is .gz

For "member", only the bytes of that file are downloaded (HTTP range requests),
so one small file can be taken out of a multi-gigabyte zip. The member is
matched on the end of its path. Files that are already there are skipped.
"""

import gzip
import io
import json
import sys
import urllib.request
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
UA = {"User-Agent": "gpro-testdata-fetch"}


class RemoteFile(io.RawIOBase):
    """A read-only, seekable view of a URL, read with HTTP range requests."""

    def __init__(self, url):
        self.url = url
        self.pos = 0
        req = urllib.request.Request(url, method="HEAD", headers=UA)
        with urllib.request.urlopen(req, timeout=60) as r:
            self.size = int(r.headers["Content-Length"])

    def readable(self):
        return True

    def seekable(self):
        return True

    def tell(self):
        return self.pos

    def seek(self, offset, whence=io.SEEK_SET):
        base = {io.SEEK_SET: 0, io.SEEK_CUR: self.pos, io.SEEK_END: self.size}[whence]
        self.pos = max(0, base + offset)
        return self.pos

    def read(self, n=-1):
        if self.pos >= self.size:
            return b""
        end = self.size - 1 if n is None or n < 0 else min(self.size, self.pos + n) - 1
        req = urllib.request.Request(self.url, headers={**UA, "Range": f"bytes={self.pos}-{end}"})
        with urllib.request.urlopen(req, timeout=120) as r:
            chunk = r.read()
        self.pos += len(chunk)
        return chunk

    def readinto(self, buffer):
        chunk = self.read(len(buffer))
        buffer[:len(chunk)] = chunk
        return len(chunk)


def download(entry) -> bytes:
    url = entry["url"]
    if entry.get("member"):
        remote = io.BufferedReader(RemoteFile(url), buffer_size=1 << 16)
        with zipfile.ZipFile(remote) as z:
            names = [n for n in z.namelist() if n.replace("\\", "/").endswith(entry["member"])]
            if len(names) != 1:
                raise ValueError(f"{len(names)} members match {entry['member']}")
            blob = z.read(names[0])
    else:
        with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=120) as r:
            blob = r.read()
    return gzip.decompress(blob) if entry.get("gunzip") else blob


def main() -> int:
    failed = 0
    for listing in sorted(HERE.glob("*/sources.json")):
        for entry in json.loads(listing.read_text(encoding="utf8")):
            if not str(entry.get("url", "")).startswith(("http://", "https://")):
                continue
            target = (listing.parent / entry["file"]).resolve()
            if HERE not in target.parents:
                print(f"skip (path outside testdata): {entry['file']}")
                continue
            if target.exists():
                continue
            print(f"{listing.parent.name}/{entry['file']}")
            try:
                blob = download(entry)
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(blob)
            except Exception as e:  # keep going; report at the end
                print(f"  failed: {e}")
                failed += 1
    print("done" if not failed else f"{failed} file(s) failed")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
