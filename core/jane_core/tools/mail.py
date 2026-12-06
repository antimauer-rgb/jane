"""Poczta (IMAP/SMTP) - działa z Gmailem (hasło aplikacji), Outlookiem, WP, Onetem itd."""
from __future__ import annotations

import email
import email.header
import imaplib
import smtplib
from email.mime.text import MIMEText

from . import N, S, B, tool
from ..config import config


def _dec(s) -> str:
    if not s:
        return ""
    parts = email.header.decode_header(s)
    return "".join(p.decode(c or "utf-8", "replace") if isinstance(p, bytes) else p for p, c in parts)


def _imap():
    c = config.get("email")
    if not c.get("enabled") or not c.get("imap_host"):
        raise RuntimeError("Poczta nie jest skonfigurowana (Ustawienia -> Integracje).")
    m = imaplib.IMAP4_SSL(c["imap_host"], int(c.get("imap_port", 993)))
    m.login(c["user"], config.secrets.get("email_password", ""))
    return m


def _body(msg) -> str:
    if msg.is_multipart():
        for part in msg.walk():
            if part.get_content_type() == "text/plain" and "attachment" not in str(part.get("Content-Disposition")):
                return part.get_payload(decode=True).decode(part.get_content_charset() or "utf-8", "replace")
        for part in msg.walk():
            if part.get_content_type() == "text/html":
                import re
                h = part.get_payload(decode=True).decode(part.get_content_charset() or "utf-8", "replace")
                return re.sub(r"<[^>]+>", " ", h)
        return ""
    return msg.get_payload(decode=True).decode(msg.get_content_charset() or "utf-8", "replace")


@tool("email_list", "Pokaż ostatnie maile (domyślnie nieprzeczytane).", {"unread_only": B("tylko nieprzeczytane"),
      "count": N("ile"), "search": S("szukaj nadawcy/tematu")}, perm="email", required=[])
def email_list(ctx, unread_only: bool = True, count: float = 8, search: str = ""):
    m = _imap()
    m.select("INBOX", readonly=True)
    crit = ["UNSEEN"] if unread_only else ["ALL"]
    if search:
        crit = ["OR", "FROM", f'"{search}"', "SUBJECT", f'"{search}"']
    typ, data = m.search("UTF-8" if search else None, *crit)
    ids = data[0].split()[-int(count):][::-1]
    out = []
    for i in ids:
        _, d = m.fetch(i, "(BODY.PEEK[HEADER.FIELDS (FROM SUBJECT DATE)])")
        h = email.message_from_bytes(d[0][1])
        out.append(f"id={i.decode()} | {_dec(h['From'])} | {_dec(h['Subject'])} | {h['Date']}")
    m.logout()
    return "\n".join(out) or "Brak maili."


@tool("email_read", "Przeczytaj maila po id.", {"id": S("id z email_list")}, perm="email")
def email_read(ctx, id: str):
    m = _imap()
    m.select("INBOX")
    _, d = m.fetch(id.encode(), "(RFC822)")
    msg = email.message_from_bytes(d[0][1])
    m.logout()
    return f"Od: {_dec(msg['From'])}\nTemat: {_dec(msg['Subject'])}\nData: {msg['Date']}\n\n{_body(msg)[:4000]}"


@tool("email_send", "Wyślij maila. ZAWSZE najpierw przeczytaj toNy'emu adresata i treść i poczekaj na 'tak'.",
      {"to": S("adres"), "subject": S("temat"), "body": S("treść"), "confirmed": B("toNy potwierdził wysłanie")},
      perm="email")
def email_send(ctx, to: str, subject: str, body: str, confirmed: bool):
    if not confirmed:
        return "Najpierw potwierdź z toNy'm treść i adresata."
    c = config.get("email")
    msg = MIMEText(body, "plain", "utf-8")
    msg["Subject"] = subject
    msg["From"] = c["user"]
    msg["To"] = to
    with smtplib.SMTP_SSL(c["smtp_host"], int(c.get("smtp_port", 465))) as s:
        s.login(c["user"], config.secrets.get("email_password", ""))
        s.send_message(msg)
    return "Wysłane."
