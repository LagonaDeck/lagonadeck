import json
import smtplib
from email.message import EmailMessage
from uuid import uuid4

import pytest

from app import mails
from app.consumer import Outcome, SentEvents, process
from app.settings import Settings

SETTINGS = Settings(
    app_url="https://lagonadeck.test",
    mail_from="LagonaDeck <no-reply@lagonadeck.test>",
    rabbitmq_url="amqp://rabbitmq.test",
    smtp_host="smtp.test",
    smtp_port=25,
    smtp_starttls=False,
    smtp_username=None,
    smtp_password=None,
)

CONFIRMATION = {
    "template": "account-confirmation",
    "to": "jane@example.com",
    "username": "JaneDoe",
    "token": "abc-DEF_123",
}

INVITATION = {
    "template": "workspace-invitation",
    "to": "jane@example.com",
    "organizationName": "Boutique de Jane",
    "inviterUsername": "JohnDoe",
    "hasAccount": True,
}

DORMANT = {
    "template": "stock-dormant",
    "to": "jane@example.com",
    "username": "JaneDoe",
    "organizationName": "Boutique de Jane",
    "count": 7,
    "products": ["Lugia-ex", "Pingoléon FB", "Ronflex"],
}

RISING = {
    "template": "price-rising",
    "to": "jane@example.com",
    "username": "JaneDoe",
    "organizationName": "Boutique de Jane",
    "count": 1,
    "products": [{"name": "Lugia-ex", "trend": 9.82, "avg30": 6.55}],
}

REPORT = {
    "template": "monthly-report",
    "to": "jane@example.com",
    "username": "JaneDoe",
    "organizationName": "Boutique de Jane",
    "month": "2026-11",
    "saleCount": 3,
    "revenue": "245.00",
    "margin": "80.50",
    "purchaseCount": 1,
    "purchaseTotal": "300.00",
    "stockCount": 45,
    "stockValue": "1234.00",
}


def event(mail: dict, event_id: str | None = None) -> bytes:
    data = {"eventId": event_id or str(uuid4()), "mail": mail}
    return json.dumps({"pattern": "mail.send", "data": data}).encode()


@pytest.fixture
def sent() -> list[EmailMessage]:
    return []


@pytest.fixture
def deliver(sent):
    events = SentEvents()
    return lambda body: process(
        body, SETTINGS, lambda _, message: sent.append(message), events
    )


def html(message: EmailMessage) -> str:
    return message.get_body(("html",)).get_content()


def text(message: EmailMessage) -> str:
    return message.get_body(("plain",)).get_content()


def test_confirmation_links_to_the_app_with_the_token(sent, deliver):
    assert deliver(event(CONFIRMATION)) is Outcome.ACK

    [message] = sent
    assert message["To"] == "jane@example.com"
    assert message["From"] == "LagonaDeck <no-reply@lagonadeck.test>"
    assert message["Subject"] == "Confirmez votre adresse e-mail"
    link = "https://lagonadeck.test/confirm-email?token=abc-DEF_123"
    assert link in text(message)
    assert f'href="{link}"' in html(message)
    assert "JaneDoe" in html(message)


def test_invitation_of_an_account_links_to_the_app(sent, deliver):
    deliver(event(INVITATION))

    [message] = sent
    assert message["Subject"] == "JohnDoe vous invite sur Boutique de Jane"
    assert 'href="https://lagonadeck.test/app"' in html(message)


def test_invitation_without_account_links_to_signup_with_the_address(sent, deliver):
    deliver(event({**INVITATION, "hasAccount": False}))

    [message] = sent
    link = "https://lagonadeck.test/signup?email=jane%40example.com"
    assert link in text(message)


def test_user_input_cannot_inject_html(sent, deliver):
    organization = '<a href="https://evil.test">Gagnez</a>'
    deliver(event({**INVITATION, "organizationName": organization}))

    [message] = sent
    assert organization not in html(message)
    assert "&lt;a href=&quot;https://evil.test&quot;&gt;" in html(message)


def test_dormant_stock_alert_names_the_products_and_links_to_the_dashboard(
    sent, deliver
):
    assert deliver(event(DORMANT)) is Outcome.ACK

    [message] = sent
    assert message["Subject"] == "Stock inactif sur Boutique de Jane"
    summary = (
        "7 produits en stock depuis plus de 90 jours : Lugia-ex, Pingoléon FB, Ronflex…"
    )
    assert summary in text(message)
    assert summary in html(message)
    assert 'href="https://lagonadeck.test/app"' in html(message)


def test_price_alert_shows_the_rise_and_links_to_the_stock(sent, deliver):
    assert deliver(event(RISING)) is Outcome.ACK

    [message] = sent
    assert message["Subject"] == "Hausse de prix sur Boutique de Jane"
    summary = (
        "1 produit au-dessus de leur moyenne sur 30 jours : "
        "Lugia-ex 9.82\u00a0CHF (+50 %)"
    )
    assert summary in text(message)
    assert 'href="https://lagonadeck.test/app/inventory"' in html(message)


def test_monthly_report_sums_up_sales_purchases_and_stock(sent, deliver):
    assert deliver(event(REPORT)) is Outcome.ACK

    [message] = sent
    assert message["Subject"] == "Résumé du mois sur Boutique de Jane"
    summary = (
        "En novembre 2026 : 3 ventes, 245.00\u00a0CHF de chiffre d'affaires et "
        "80.50\u00a0CHF de marge ; 1 achat pour 300.00\u00a0CHF. "
        "Valeur du stock : 1'234.00\u00a0CHF pour 45 produits."
    )
    assert summary in text(message)
    assert 'href="https://lagonadeck.test/app"' in html(message)


def test_a_message_delivered_twice_is_sent_once(sent, deliver):
    body = event(CONFIRMATION)

    assert deliver(body) is Outcome.ACK
    assert deliver(body) is Outcome.ACK
    assert len(sent) == 1


@pytest.mark.parametrize(
    "body",
    [
        b"not json",
        json.dumps({"pattern": "other", "data": {}}).encode(),
        json.dumps({"pattern": "mail.send", "data": {"mail": CONFIRMATION}}).encode(),
        event({**CONFIRMATION, "template": "unknown"}),
        event({**CONFIRMATION, "to": "not-an-email"}),
        event({**CONFIRMATION, "token": "../evil"}),
        event({**CONFIRMATION, "link": "https://evil.test"}),
        event({**INVITATION, "organizationName": "Boutique\nBcc: victim@example.com"}),
        event({**INVITATION, "organizationName": ""}),
        event({**DORMANT, "products": []}),
        event({**DORMANT, "count": 0}),
        event({**RISING, "products": [{"name": "Lugia-ex", "trend": 9.82}]}),
        event({**REPORT, "month": "2026-13"}),
        event({**REPORT, "revenue": "beaucoup"}),
    ],
)
def test_invalid_message_is_rejected_without_sending(sent, deliver, body):
    assert deliver(body) is Outcome.REJECT
    assert sent == []


@pytest.mark.parametrize(
    ("error", "outcome"),
    [
        (ConnectionRefusedError("SMTP injoignable"), Outcome.RETRY),
        (smtplib.SMTPServerDisconnected("Connexion perdue"), Outcome.RETRY),
        (smtplib.SMTPDataError(451, b"Try again later"), Outcome.RETRY),
        (smtplib.SMTPDataError(554, b"Message rejected"), Outcome.REJECT),
        (
            smtplib.SMTPRecipientsRefused({"jane@example.com": (550, b"Unknown user")}),
            Outcome.REJECT,
        ),
    ],
)
def test_smtp_failure_is_retried_unless_refused_for_good(error, outcome):
    def fail(*_):
        raise error

    assert process(event(CONFIRMATION), SETTINGS, fail, SentEvents()) is outcome


def test_a_retried_message_is_sent_once_the_smtp_is_back(sent):
    events = SentEvents()
    body = event(CONFIRMATION)

    def fail(*_):
        raise ConnectionRefusedError("SMTP injoignable")

    process(body, SETTINGS, fail, events)
    outcome = process(body, SETTINGS, lambda _, message: sent.append(message), events)

    assert outcome is Outcome.ACK
    assert len(sent) == 1


def test_a_missing_template_is_rejected_instead_of_retried(sent, deliver, monkeypatch):
    monkeypatch.setattr(mails, "TEMPLATES", mails.TEMPLATES / "missing")

    assert deliver(event(CONFIRMATION)) is Outcome.REJECT
    assert sent == []


def test_an_unexpected_sending_error_is_rejected():
    def fail(*_):
        raise UnicodeEncodeError("ascii", "é", 0, 1, "ordinal not in range")

    assert process(event(CONFIRMATION), SETTINGS, fail, SentEvents()) is Outcome.REJECT
