"""Privacy check before publishing: blocks personal data, credentials and private files.

Runs automatically before every commit (git hook in .githooks/pre-commit) and can be started by hand:
  uv run tools/check_public.py           check the files staged for the next commit
  uv run tools/check_public.py --all     check every file git would publish (tracked + new, not ignored)

What it looks for
- private paths that must never be in git (data/, coach/training_plan.json, settings.json, tokens, FIT files …)
- credentials: private keys, GitHub/AWS/OpenAI-style tokens, JWTs, "password"/"api_key" assignments with a value
- e-mail addresses (except noreply/example addresses) and Windows/macOS home paths with a user name
- words from the file .private-words (one per line, git-ignored): your surname, Garmin user name, street, …

Exit code 0 = clean, 1 = something found (the commit is stopped). A line that is fine on purpose can be
marked with the comment  privacy-check: ok
"""
from __future__ import annotations

import re
import subprocess
import sys
from pathlib import Path

BASE = Path(__file__).resolve().parent.parent

FORBIDDEN_PATHS = [
    (re.compile(r"^data/"), "Garmin data folder"),
    (re.compile(r"^coach/(?!training_plan\.example\.json$|athlete_profile\.example\.md$)"), "personal training plan, athlete profile or workout files"),
    (re.compile(r"(^|/)settings\.json$"), "private settings (home location)"),
    (re.compile(r"(^|/)\.private-words$"), "private word list"),
    (re.compile(r"(^|/)\.garminconnect/"), "Garmin login tokens"),
    (re.compile(r"(^|/)\.env$|\.env$"), "environment file"),
    (re.compile(r"\.(fit|zip|pem|key)$", re.I), "binary/key file"),
    (re.compile(r"(token|api[-_]?key|secret|credential)", re.I), "file name looks like a credential"),
    (re.compile(r"^dashboard/\.(cache|port)"), "dashboard cache"),
    (re.compile(r"^backup_"), "data backup"),
]

CONTENT_RULES = [
    (re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----"), "private key"),
    (re.compile(r"\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}\b|\bgithub_pat_[A-Za-z0-9_]{30,}"), "GitHub token"),
    (re.compile(r"\bAKIA[0-9A-Z]{16}\b"), "AWS key"),
    (re.compile(r"\bsk-[A-Za-z0-9_-]{20,}"), "API secret key"),
    (re.compile(r"\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}"), "JWT / access token"),
    (re.compile(r"""(?i)\b(pass(word)?|pwd|api[_-]?key|secret|access[_-]?token|refresh[_-]?token|client[_-]?secret)\b\s*[:=]\s*["'][^"'\s]{6,}["']"""),
     "credential assignment"),
    (re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}"), "e-mail address"),
    (re.compile(r"(?i)\b[A-Z]:\\+Users\\+(?!Public\\|<|%)[^\\\s\"'<>%]+"), "Windows path with user name"),
    (re.compile(r"/(?:Users|home)/(?!runner/|user/|<)[A-Za-z0-9._-]{2,}/"), "home path with user name"),
]
ALLOWED_MAILS = re.compile(r"(?i)(noreply|no-reply|example\.(com|org)|@users\.noreply\.github\.com)")
MARKER = "privacy-check: ok"


def git(*args: str) -> list[str]:
    out = subprocess.run(["git", *args], cwd=BASE, capture_output=True, text=True, encoding="utf-8", check=True).stdout
    return [z for z in out.split("\0" if "-z" in args else "\n") if z]


def files(include_all: bool) -> list[str]:
    if include_all:
        return sorted(set(git("ls-files", "-z")) | set(git("ls-files", "-z", "--others", "--exclude-standard")))
    return git("diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z")


def private_words() -> list[str]:
    p = BASE / ".private-words"
    if not p.is_file():
        return []
    return [w.strip() for w in p.read_text(encoding="utf-8").splitlines() if w.strip() and not w.lstrip().startswith("#")]


def content(path: str, include_all: bool) -> str | None:
    try:
        if include_all:
            data = (BASE / path).read_bytes()
        else:  # exactly what is staged
            data = subprocess.run(["git", "show", f":{path}"], cwd=BASE, capture_output=True, check=True).stdout
    except (OSError, subprocess.CalledProcessError):
        return None
    if b"\0" in data[:8000]:
        return None  # binary
    return data.decode("utf-8", errors="replace")


def main() -> int:
    include_all = "--all" in sys.argv
    try:
        file_list = files(include_all)
    except (OSError, subprocess.CalledProcessError) as e:
        print(f"privacy check: git not available ({e})")
        return 1
    words = private_words()
    word_re = re.compile(r"(?<!\w)(?:" + "|".join(re.escape(w) for w in words) + r")(?!\w)", re.I) if words else None
    findings: list[str] = []
    for path in file_list:
        p = path.replace("\\", "/")
        for rule, reason in FORBIDDEN_PATHS:
            if rule.search(p):
                findings.append(f"{p}: {reason} – must not be published")
                break
        text = content(path, include_all)
        if text is None or p.endswith(("LICENSE", "chart.umd.min.js", "LICENSE-chartjs.txt")):
            continue
        for num, row in enumerate(text.splitlines(), 1):
            if MARKER in row:
                continue
            for rule, reason in CONTENT_RULES:
                m = rule.search(row)
                if m and not (reason == "e-mail address" and ALLOWED_MAILS.search(m.group(0))):
                    findings.append(f"{p}:{num}: {reason}: {m.group(0)[:60]}")
            if word_re:
                m = word_re.search(row)
                if m:
                    findings.append(f"{p}:{num}: private word \"{m.group(0)}\"")
    if findings:
        print("PRIVACY CHECK FAILED – nothing was committed:\n  " + "\n  ".join(findings))
        print("\nRemove the data, add the file to .gitignore, or mark an intended line with '# privacy-check: ok'.")
        return 1
    print(f"Privacy check: {len(file_list)} file(s) clean{'' if words else ' (no .private-words file – add your name etc. for a stronger check)'}.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
