from dataclasses import dataclass
from decimal import Decimal
from html import escape
from pathlib import Path
from string import Template
from typing import Annotated, Literal
from urllib.parse import urlencode
from uuid import UUID

from pydantic import BaseModel, ConfigDict, EmailStr, Field
from pydantic.alias_generators import to_camel

TEMPLATES = Path(__file__).parent / "templates"

# Ces textes vont dans le sujet : un retour à la ligne y ajouterait un en-tête.
SingleLine = Annotated[str, Field(min_length=1, pattern=r"^[^\x00-\x1f\x7f]+$")]
ProductName = Annotated[str, Field(min_length=1, max_length=200)]

DORMANT_DAYS = 90
MONTHS = (
    "janvier",
    "février",
    "mars",
    "avril",
    "mai",
    "juin",
    "juillet",
    "août",
    "septembre",
    "octobre",
    "novembre",
    "décembre",
)


@dataclass(frozen=True)
class Content:
    subject: str
    text: str
    html: str


def render(template: str, subject: str, variables: dict[str, str]) -> Content:
    text = Template((TEMPLATES / f"{template}.txt").read_text("utf-8"))
    html = Template((TEMPLATES / f"{template}.html").read_text("utf-8"))
    escaped = {name: escape(value) for name, value in variables.items()}
    return Content(
        subject=subject,
        text=text.substitute(variables),
        html=html.substitute(escaped),
    )


class MailRequest(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, extra="forbid")

    to: EmailStr


class AccountConfirmation(MailRequest):
    template: Literal["account-confirmation"]
    username: Annotated[SingleLine, Field(max_length=30)]
    token: str = Field(pattern=r"^[A-Za-z0-9_-]+$", max_length=128)

    def content(self, app_url: str) -> Content:
        query = urlencode({"token": self.token})
        return render(
            self.template,
            "Confirmez votre adresse e-mail",
            {"username": self.username, "link": f"{app_url}/confirm-email?{query}"},
        )


class WorkspaceInvitation(MailRequest):
    template: Literal["workspace-invitation"]
    organization_name: Annotated[SingleLine, Field(max_length=100)]
    inviter_username: Annotated[SingleLine, Field(max_length=30)]
    # Sans compte, l'invité s'inscrit d'abord avec l'adresse invitée.
    has_account: bool

    def content(self, app_url: str) -> Content:
        link = (
            f"{app_url}/app"
            if self.has_account
            else f"{app_url}/signup?{urlencode({'email': self.to})}"
        )
        return render(
            self.template,
            f"{self.inviter_username} vous invite sur {self.organization_name}",
            {
                "organization": self.organization_name,
                "inviter": self.inviter_username,
                "link": link,
            },
        )


def plural(count: int, word: str) -> str:
    return f"{count} {word}{'s' if count > 1 else ''}"


# Comme l'app (fr-CH) : « 2'112.50 CHF », espace insécable.
def francs(amount: Decimal | float) -> str:
    return f"{amount:,.2f}".replace(",", "'") + "\u00a0CHF"


# Les notifications de l'app, avec le même texte que la cloche.
class Notification(MailRequest):
    username: Annotated[SingleLine, Field(max_length=30)]
    organization_name: Annotated[SingleLine, Field(max_length=100)]

    def notification(self, title: str, summary: str, link: str) -> Content:
        return render(
            "notification",
            f"{title} sur {self.organization_name}",
            {
                "title": title,
                "username": self.username,
                "organization": self.organization_name,
                "summary": summary,
                "link": link,
            },
        )


# `count` exemplaires (stock inactif) ou produits (hausse), dont 3 au plus sont
# nommés.
class Alert(Notification):
    count: int = Field(ge=1)

    def summary(self, detail: str, names: list[str]) -> str:
        listed = ", ".join(names) + ("…" if self.count > len(names) else "")
        return f"{plural(self.count, 'produit')} {detail} : {listed}"


class StockDormant(Alert):
    template: Literal["stock-dormant"]
    products: list[ProductName] = Field(min_length=1, max_length=3)

    def content(self, app_url: str) -> Content:
        # Le widget « Stock dormant » du tableau de bord les liste.
        return self.notification(
            "Stock inactif",
            self.summary(
                f"en stock depuis plus de {DORMANT_DAYS} jours", self.products
            ),
            f"{app_url}/app",
        )


class RisingPrice(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: ProductName
    trend: float = Field(gt=0)
    avg30: float = Field(gt=0)

    def __str__(self) -> str:
        rise = round((self.trend / self.avg30 - 1) * 100)
        return f"{self.name} {francs(self.trend)} (+{rise} %)"


class PriceRising(Alert):
    template: Literal["price-rising"]
    products: list[RisingPrice] = Field(min_length=1, max_length=3)

    def content(self, app_url: str) -> Content:
        return self.notification(
            "Hausse de prix",
            self.summary(
                "au-dessus de leur moyenne sur 30 jours",
                [str(product) for product in self.products],
            ),
            f"{app_url}/app/inventory",
        )


# Le mois `month` qui vient de finir, et la valeur du stock à sa fin.
class MonthlyReport(Notification):
    template: Literal["monthly-report"]
    month: str = Field(pattern=r"^\d{4}-(0[1-9]|1[0-2])$")
    sale_count: int = Field(ge=0)
    revenue: Decimal
    margin: Decimal
    purchase_count: int = Field(ge=0)
    purchase_total: Decimal
    stock_count: int = Field(ge=0)
    stock_value: Decimal

    def content(self, app_url: str) -> Content:
        year, month = self.month.split("-")
        summary = (
            f"En {MONTHS[int(month) - 1]} {year} : "
            f"{plural(self.sale_count, 'vente')}, {francs(self.revenue)} de chiffre "
            f"d'affaires et {francs(self.margin)} de marge ; "
            f"{plural(self.purchase_count, 'achat')} pour "
            f"{francs(self.purchase_total)}. Valeur du stock : "
            f"{francs(self.stock_value)} pour {plural(self.stock_count, 'produit')}."
        )
        return self.notification("Résumé du mois", summary, f"{app_url}/app")


Mail = Annotated[
    AccountConfirmation
    | WorkspaceInvitation
    | StockDormant
    | PriceRising
    | MonthlyReport,
    Field(discriminator="template"),
]


class SendMail(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, extra="forbid")

    event_id: UUID
    mail: Mail


# Enveloppe des événements émis par un ClientRMQ NestJS.
class Event(BaseModel):
    pattern: Literal["mail.send"]
    data: SendMail
