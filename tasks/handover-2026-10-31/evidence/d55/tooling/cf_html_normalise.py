"""Undo exactly Cloudflare's Email Address Obfuscation on a served page, so it can be byte-compared with git.
Reads HTML on stdin, writes the restored HTML on stdout and a count of each reversal on stderr. Any other difference survives."""
import re, sys
html = sys.stdin.buffer.read().decode("utf-8")
def email(hexs):
    b = bytes.fromhex(hexs); return "".join(chr(c ^ b[0]) for c in b[1:])
def anchor(m):
    if email(m[1]) != email(m[2]): raise SystemExit("cfemail values disagree")
    e = email(m[2]); return f'<a href="mailto:{e}">{e}</a>'
html, a = re.subn(r'<a href="/cdn-cgi/l/email-protection#([0-9a-f]+)"><span class="__cf_email__" data-cfemail="([0-9a-f]+)">\[email&#160;protected\]</span></a>', anchor, html)
html, s = re.subn(r'<script data-cfasync="false" src="/cdn-cgi/scripts/[0-9a-f]+/cloudflare-static/email-decode\.min\.js"></script>', "", html)
sys.stderr.write(f"cloudflare email obfuscation reversed: {a} link(s), {s} script tag(s)\n")
sys.stdout.buffer.write(html.encode("utf-8"))
