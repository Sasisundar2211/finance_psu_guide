"""Established Cloudflare email-only reversal. Unknown HTML/script changes deliberately survive."""
import re


def normalize_email_only(data):
    html = data.decode('utf-8')

    def email(hexs):
        value = bytes.fromhex(hexs)
        return ''.join(chr(c ^ value[0]) for c in value[1:])

    def anchor(match):
        if email(match[1]) != email(match[2]):
            raise ValueError('Cloudflare email values disagree')
        decoded = email(match[2])
        return f'<a href="mailto:{decoded}">{decoded}</a>'

    html = re.sub(r'<a href="/cdn-cgi/l/email-protection#([0-9a-f]+)"><span class="__cf_email__" data-cfemail="([0-9a-f]+)">\[email&#160;protected\]</span></a>', anchor, html)
    html = re.sub(r'<script data-cfasync="false" src="/cdn-cgi/scripts/[0-9a-f]+/cloudflare-static/email-decode\.min\.js"></script>', '', html)
    return html.encode('utf-8')
