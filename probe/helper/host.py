#!/usr/bin/env python3
"""Stand-in helper for the markSCW stage 0 probe.

Speaks the browser native-messaging protocol (4-byte length + JSON on stdin/stdout) and answers
every message with an echo plus basic facts about this computer. It reads and writes no files.
"""
import json
import platform
import struct
import sys


def read_message():
    raw = sys.stdin.buffer.read(4)
    if len(raw) < 4:
        return None
    (length,) = struct.unpack("=I", raw)
    return json.loads(sys.stdin.buffer.read(length).decode("utf-8"))


def send_message(obj):
    data = json.dumps(obj).encode("utf-8")
    sys.stdout.buffer.write(struct.pack("=I", len(data)))
    sys.stdout.buffer.write(data)
    sys.stdout.buffer.flush()


def main():
    while True:
        msg = read_message()
        if msg is None:
            return
        send_message({
            "ok": True,
            "echo": msg,
            "host": {
                "os": platform.system(),
                "release": platform.release(),
                "python": platform.python_version(),
            },
            # Chromium passes the calling extension's origin; Firefox passes the manifest path
            # and the extension ID.
            "launchArgs": sys.argv[1:],
        })


if __name__ == "__main__":
    main()
